import { Effect, Schema } from "effect";
import type { Context } from "hono";
import { Hono } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { asHttpError, HttpError, jsonApiError } from "../http.ts";
import type { RateLimiter } from "../rate-limit.ts";
import { verifyTurnstile } from "../turnstile.ts";
import { wishInputSchema, wishUpdateSchema } from "../validation.ts";
import type { WishlistService } from "./service.ts";

export interface WishlistApiDeps {
  service: WishlistService;
  clientIp: (c: Context) => string;
  limiters: {
    add: RateLimiter;
    edit: RateLimiter;
    remove: RateLimiter;
    globalWrite: RateLimiter;
  };
  turnstile?: { secret: string; hostname: string } | undefined;
}

export function createWishlistApi(deps: WishlistApiDeps) {
  const { service, limiters } = deps;
  const api = new Hono();

  const invalid = (message: string) =>
    new HttpError({ status: 400, code: "invalid_request", message });

  const take = (limiter: RateLimiter, key: string, message: string) => {
    if (!limiter.take(key)) {
      throw new HttpError({ status: 429, code: "rate_limited", message });
    }
  };

  async function readJson(c: Context): Promise<unknown> {
    try {
      return await c.req.json();
    } catch {
      throw new HttpError({
        status: 400,
        code: "invalid_json",
        message: "Send a valid JSON body.",
      });
    }
  }

  function decode<S extends Schema.ConstraintDecoder<unknown>>(
    schema: S,
    value: unknown,
    message: string,
  ): S["Type"] {
    try {
      return Schema.decodeUnknownSync(schema)(value);
    } catch {
      throw invalid(message);
    }
  }

  /** Turnstile guards wish creation, the only unauthenticated public form. */
  async function requireTurnstile(token: string, ip: string) {
    if (!deps.turnstile) return;
    await Effect.runPromise(
      verifyTurnstile(
        token,
        ip,
        deps.turnstile.secret,
        deps.turnstile.hostname,
      ),
    );
  }

  /** Runs a handler and maps both success and failure onto the wire contract. */
  async function handle<A>(
    c: Context,
    run: () => Promise<A>,
    successStatus: ContentfulStatusCode = 200,
  ) {
    try {
      return c.json(await run(), successStatus);
    } catch (error) {
      const http = asHttpError(error);
      return jsonApiError(c, http.status, http.code, http.message);
    }
  }

  api.get("/wishes", (c) => {
    const requestedLimit = Number(c.req.query("limit") ?? "500");
    const requestedOffset = Number(c.req.query("offset") ?? "0");
    if (
      !Number.isInteger(requestedLimit) ||
      requestedLimit < 1 ||
      requestedLimit > 1000 ||
      !Number.isInteger(requestedOffset) ||
      requestedOffset < 0
    ) {
      return jsonApiError(
        c,
        400,
        "invalid_request",
        "Limit must be 1–1000 and offset must be a non-negative integer.",
      );
    }
    return handle(c, async () => ({
      wishes: await service.list(requestedLimit, requestedOffset),
      limit: requestedLimit,
      offset: requestedOffset,
    }));
  });

  api.post("/wishes", (c) =>
    handle(
      c,
      async () => {
        const ip = deps.clientIp(c);
        take(
          limiters.add,
          `add:${ip}`,
          "Too many wishes. Please try again later.",
        );
        take(
          limiters.globalWrite,
          "write:global",
          "Too many wishes. Please try again later.",
        );
        const input = decode(
          wishInputSchema,
          await readJson(c),
          "Check the author, wish, link, and verification fields.",
        );
        await requireTurnstile(input.turnstileToken, ip);
        return service.createWish(input);
      },
      201,
    ),
  );

  api.patch("/wishes/:id", (c) =>
    handle(c, async () => {
      take(
        limiters.edit,
        `edit:${deps.clientIp(c)}`,
        "Too many changes. Please try again later.",
      );
      const input = decode(
        wishUpdateSchema,
        await readJson(c),
        "Check the wish name and link.",
      );
      return { wish: await service.updateWish(c.req.param("id"), input) };
    }),
  );

  api.delete("/wishes/:id", (c) =>
    handle(c, async () => {
      const ip = deps.clientIp(c);
      take(
        limiters.remove,
        `delete:${ip}`,
        "Too many changes. Please try again later.",
      );
      take(
        limiters.globalWrite,
        "write:global",
        "Too many changes. Please try again later.",
      );
      return service.remove(c.req.param("id"));
    }),
  );

  return api;
}
