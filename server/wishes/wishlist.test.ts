import { expect, it } from "vite-plus/test";

import { WISH_LIST_CAP } from "../../shared/wish.ts";
import { createDatabase } from "../database.ts";
import {
  createWishlist,
  type WishFailure,
  type WishlistOptions,
  type WishResult,
} from "./wishlist.ts";

function testWishlist(options: Partial<Omit<WishlistOptions, "db">> = {}) {
  const { db, client } = createDatabase(":memory:");
  const wishlist = createWishlist({ db, ...options });
  return { wishlist, close: () => client.close() };
}

function expectOk<T>(result: WishResult<T>): T {
  if (!result.ok) throw new Error(`expected ok, got ${result.code}`);
  return result.value;
}

function expectFail<T>(result: WishResult<T>): WishFailure {
  if (result.ok) throw new Error("expected a failure");
  return result;
}

const ctx = { clientKey: "192.0.2.1" };
const draft = { name: "A good book", link: "https://example.com" };
const input = { author: "Leo", ...draft, turnstileToken: "" };

it("adds a wish and canonicalizes its link", async () => {
  const { wishlist, close } = testWishlist();
  const wish = expectOk(
    await wishlist.add(
      { ...input, link: "  HTTPS://Example.COM:443/a/../book  " },
      ctx,
    ),
  );

  expect(wish).toMatchObject({
    author: "Leo",
    name: "A good book",
    link: "https://example.com/book",
    updatedAt: null,
  });
  expect(wish.id).toBeTruthy();
  expect(expectOk(await wishlist.list({ limit: 10, offset: 0 }))).toEqual([
    wish,
  ]);
  close();
});

it("refuses a link that is not a safe web link", async () => {
  const { wishlist, close } = testWishlist();
  for (const link of ["javascript:alert(1)", "https://u:p@example.com"]) {
    expect(expectFail(await wishlist.add({ ...input, link }, ctx)).code).toBe(
      "invalid_link",
    );
  }
  expect(expectOk(await wishlist.list({ limit: 10, offset: 0 }))).toEqual([]);
  close();
});

it("returns the edited wish in one call", async () => {
  const { wishlist, close } = testWishlist();
  const created = expectOk(await wishlist.add(input, ctx));
  const updated = expectOk(
    await wishlist.change(
      created.id,
      { name: "A better book", link: "https://example.com/better" },
      ctx,
    ),
  );

  expect(updated).toMatchObject({
    id: created.id,
    author: "Leo",
    name: "A better book",
    link: "https://example.com/better",
  });
  expect(updated.updatedAt).toEqual(expect.any(String));
  close();
});

it("reports a wish that does not exist", async () => {
  const { wishlist, close } = testWishlist();
  expect(expectFail(await wishlist.change("missing", draft, ctx)).code).toBe(
    "wish_not_found",
  );
  expect(expectFail(await wishlist.remove("missing", ctx)).code).toBe(
    "wish_not_found",
  );
  close();
});

it("refuses wishes past the cap", async () => {
  const { wishlist, close } = testWishlist({
    limits: { add: WISH_LIST_CAP + 10, globalWrite: WISH_LIST_CAP + 10 },
  });
  for (let index = 0; index < WISH_LIST_CAP; index += 1) {
    expectOk(await wishlist.add({ ...input, author: `Person ${index}` }, ctx));
  }

  const overflow = expectFail(
    await wishlist.add({ ...input, author: "Late Person" }, ctx),
  );
  expect(overflow.code).toBe("wishlist_full");
  expect(overflow.message).toContain(String(WISH_LIST_CAP));
  close();
});

it("bounds the list query", async () => {
  const { wishlist, close } = testWishlist();
  for (const query of [
    { limit: 0, offset: 0 },
    { limit: 1001, offset: 0 },
    { limit: 10, offset: -1 },
    { limit: 10, offset: 1.5 },
  ]) {
    expect(expectFail(await wishlist.list(query)).code).toBe("invalid_request");
  }

  expectOk(await wishlist.add(input, ctx));
  expectOk(await wishlist.add({ ...input, name: "Warm socks" }, ctx));
  const first = expectOk(await wishlist.list({ limit: 1, offset: 0 }));
  const second = expectOk(await wishlist.list({ limit: 1, offset: 1 }));
  expect(second).toHaveLength(1);
  expect(second[0]?.id).not.toBe(first[0]?.id);
  close();
});

it("limits adds per client", async () => {
  const { wishlist, close } = testWishlist({
    limits: { add: 1, globalWrite: 100 },
  });
  expectOk(await wishlist.add(input, ctx));
  expect(expectFail(await wishlist.add(input, ctx)).code).toBe("rate_limited");
  // Another client has its own bucket.
  expectOk(await wishlist.add(input, { clientKey: "198.51.100.7" }));
  close();
});

it("limits writes globally", async () => {
  const { wishlist, close } = testWishlist({
    limits: { add: 10, globalWrite: 1 },
  });
  expectOk(await wishlist.add(input, ctx));
  expect(
    expectFail(await wishlist.add(input, { clientKey: "198.51.100.7" })).code,
  ).toBe("rate_limited");
  close();
});

it("limits edits and removes", async () => {
  const { wishlist, close } = testWishlist({
    limits: { add: 10, edit: 1, remove: 1, globalWrite: 100 },
  });
  const created = expectOk(await wishlist.add(input, ctx));
  expectOk(await wishlist.change(created.id, draft, ctx));
  expect(expectFail(await wishlist.change(created.id, draft, ctx)).code).toBe(
    "rate_limited",
  );
  expectOk(await wishlist.remove(created.id, ctx));
  expect(expectFail(await wishlist.remove(created.id, ctx)).code).toBe(
    "rate_limited",
  );
  close();
});

it("verifies the Turnstile token when configured", async () => {
  const calls: Array<[string, string]> = [];
  const { wishlist, close } = testWishlist({
    verifyToken: async (token, clientKey) => {
      calls.push([token, clientKey]);
      return token === "good"
        ? { ok: true }
        : { ok: false, code: "turnstile_failed" };
    },
  });

  const failed = expectFail(
    await wishlist.add({ ...input, turnstileToken: "bad" }, ctx),
  );
  expect(failed.code).toBe("turnstile_failed");
  expect(calls).toEqual([["bad", ctx.clientKey]]);
  expect(
    expectOk(await wishlist.add({ ...input, turnstileToken: "good" }, ctx))
      .author,
  ).toBe("Leo");
  close();
});

it("distinguishes an unreachable verifier", async () => {
  const { wishlist, close } = testWishlist({
    verifyToken: async () => ({ ok: false, code: "turnstile_unavailable" }),
  });
  expect(
    expectFail(await wishlist.add({ ...input, turnstileToken: "t" }, ctx)).code,
  ).toBe("turnstile_unavailable");
  close();
});

it("skips verification when no verifier is configured", async () => {
  const { wishlist, close } = testWishlist();
  expect(expectOk(await wishlist.add(input, ctx)).author).toBe("Leo");
  close();
});
