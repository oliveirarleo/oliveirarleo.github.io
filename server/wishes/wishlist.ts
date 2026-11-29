import { randomUUID } from "node:crypto";
import { asc, count, eq } from "drizzle-orm";

import type { ApiErrorCode } from "../../shared/api-errors.ts";
import {
  INVALID_LINK_MESSAGE,
  WISH_LIST_CAP,
  normalizeWishLink,
  type CreateWishInput,
  type Wish,
  type WishDraft,
} from "../../shared/wish.ts";
import type { WishlistDatabase } from "../database.ts";
import { createRateLimiter } from "../rate-limit.ts";
import { wishes } from "../schema.ts";

/** A wishlist failure: a stable code and the message shown to the browser. */
export interface WishFailure {
  ok: false;
  code: ApiErrorCode;
  message: string;
}

export type WishResult<T> = { ok: true; value: T } | WishFailure;

export interface WishlistLimits {
  add: number;
  edit: number;
  remove: number;
  globalWrite: number;
  windowMs: number;
}

export const DEFAULT_LIMITS: WishlistLimits = {
  add: 5,
  edit: 30,
  remove: 5,
  globalWrite: 30,
  windowMs: 10 * 60 * 1000,
};

/**
 * The answer of a token check. `turnstile_unavailable` means the verifier
 * could not be reached, which is not the visitor's fault.
 */
export type TokenVerdict =
  | { ok: true }
  | { ok: false; code: "turnstile_failed" | "turnstile_unavailable" };

/** Verifies a Turnstile token for the given client. Omitted when disabled. */
export type VerifyToken = (
  token: string,
  clientKey: string,
) => Promise<TokenVerdict>;

export interface WishlistOptions {
  db: WishlistDatabase;
  verifyToken?: VerifyToken | undefined;
  limits?: Partial<WishlistLimits> | undefined;
  now?: (() => number) | undefined;
}

/** The context every write carries. The key is opaque to this module. */
export interface WriteContext {
  clientKey: string;
}

const fail = (code: ApiErrorCode, message: string): WishFailure => ({
  ok: false,
  code,
  message,
});

const wishlistFull = () =>
  fail("wishlist_full", `The wishlist is full (${WISH_LIST_CAP} links).`);

const wishNotFound = () => fail("wish_not_found", "Wish not found.");

const invalidLink = () => fail("invalid_link", INVALID_LINK_MESSAGE);

const tooManyWishes = () =>
  fail("rate_limited", "Too many wishes. Please try again later.");

const tooManyChanges = () =>
  fail("rate_limited", "Too many changes. Please try again later.");

const invalidPagination = () =>
  fail(
    "invalid_request",
    "Limit must be 1–1000 and offset must be a non-negative integer.",
  );

/**
 * The wishlist: what a Wish may be, who may write one right now, and how it is
 * stored. Callers hand over plain values and a client key; the module answers
 * with the Wish or a stable failure code. It never throws for expected
 * outcomes and knows nothing about HTTP.
 */
export function createWishlist({
  db,
  verifyToken,
  limits: overrides,
  now,
}: WishlistOptions) {
  const limits = { ...DEFAULT_LIMITS, ...overrides };
  const limiter = (limit: number) =>
    createRateLimiter({ limit, windowMs: limits.windowMs, now });
  const limiters = {
    add: limiter(limits.add),
    edit: limiter(limits.edit),
    remove: limiter(limits.remove),
    globalWrite: limiter(limits.globalWrite),
  };

  /**
   * Inserts a wish only while the list is under the cap. The count and insert
   * run in one synchronous transaction, so concurrent posts cannot exceed it.
   * Capacity is a normal outcome, not an exception.
   */
  function insertWithinCap(input: {
    author: string;
    name: string;
    link: string;
  }): Wish | null {
    const id = randomUUID();
    const createdAt = new Date().toISOString();
    let inserted: Wish | null = null;
    db.transaction((tx) => {
      const total =
        tx.select({ total: count() }).from(wishes).get()?.total ?? 0;
      if (total >= WISH_LIST_CAP) return;
      tx.insert(wishes)
        .values({ id, ...input, createdAt })
        .run();
      inserted = { id, ...input, createdAt, updatedAt: null };
    });
    return inserted;
  }

  async function add(
    input: CreateWishInput,
    { clientKey }: WriteContext,
  ): Promise<WishResult<Wish>> {
    if (!limiters.add.take(`add:${clientKey}`)) return tooManyWishes();
    if (!limiters.globalWrite.take("write:global")) return tooManyWishes();

    const link = normalizeWishLink(input.link);
    if (!link) return invalidLink();

    if (verifyToken) {
      const verdict = await verifyToken(input.turnstileToken, clientKey);
      if (!verdict.ok) {
        return verdict.code === "turnstile_failed"
          ? fail("turnstile_failed", "Verification failed. Please try again.")
          : fail(
              "turnstile_unavailable",
              "Verification is temporarily unavailable.",
            );
      }
    }

    const wish = insertWithinCap({
      author: input.author,
      name: input.name,
      link,
    });
    return wish ? { ok: true, value: wish } : wishlistFull();
  }

  /** Edits are open: any wish can be changed by anyone. */
  async function change(
    id: string,
    draft: WishDraft,
    { clientKey }: WriteContext,
  ): Promise<WishResult<Wish>> {
    if (!limiters.edit.take(`edit:${clientKey}`)) return tooManyChanges();

    const link = normalizeWishLink(draft.link);
    if (!link) return invalidLink();

    const [wish] = await db
      .update(wishes)
      .set({ name: draft.name, link, updatedAt: new Date().toISOString() })
      .where(eq(wishes.id, id))
      .returning();
    return wish ? { ok: true, value: wish } : wishNotFound();
  }

  async function remove(
    id: string,
    { clientKey }: WriteContext,
  ): Promise<WishResult<{ ok: true }>> {
    if (!limiters.remove.take(`delete:${clientKey}`)) return tooManyChanges();
    if (!limiters.globalWrite.take("write:global")) return tooManyChanges();

    const removed = await db
      .delete(wishes)
      .where(eq(wishes.id, id))
      .returning({ id: wishes.id });
    return removed.length > 0
      ? { ok: true, value: { ok: true } }
      : wishNotFound();
  }

  async function list({
    limit,
    offset,
  }: {
    limit: number;
    offset: number;
  }): Promise<WishResult<Wish[]>> {
    if (
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 1000 ||
      !Number.isInteger(offset) ||
      offset < 0
    ) {
      return invalidPagination();
    }

    const rows = await db
      .select()
      .from(wishes)
      .orderBy(asc(wishes.createdAt), asc(wishes.id))
      .limit(limit)
      .offset(offset);
    return { ok: true, value: rows };
  }

  return { add, change, remove, list };
}

export type Wishlist = ReturnType<typeof createWishlist>;
