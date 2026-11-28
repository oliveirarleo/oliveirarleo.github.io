import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { ByteSize, Cause, Effect, Option, Schema } from "effect";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import type { WishlistDatabase } from "./database.ts";
import {
  asHttpError,
  header,
  HttpError,
  jsonApiError,
  jsonError,
} from "./http.ts";
import { logger } from "./logger.ts";
import { createRateLimiter } from "./rate-limit.ts";
import { verifyTurnstile } from "./turnstile.ts";
import { wishInputSchema, wishUpdateSchema } from "./validation.ts";
import { createWishlistRepository } from "./wishes/repository.ts";
import { createWishlistService } from "./wishes/service.ts";

export interface AppOptions {
  allowedOrigin: string;
  nodeEnv?: "development" | "production" | "test";
  turnstileSecret?: string | undefined;
  turnstileHostname?: string;
  rateLimit?: number;
  editRateLimit?: number;
  globalWriteRateLimit?: number;
  rateWindowMs?: number;
  trustProxy?: boolean;
}

/** The request-level HTTP application, served by `effect/http/HttpServer`. */
export type HttpApp = Effect.Effect<
  HttpServerResponse.HttpServerResponse,
  never,
  HttpServerRequest.HttpServerRequest
>;

const JSON_METHODS = new Set(["POST", "PATCH", "PUT", "DELETE"]);
const BODY_LIMIT = ByteSize.bytes(8 * 1024);

const invalid = (message: string) =>
  new HttpError({ status: 400, code: "invalid_request", message });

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

export function createApp(
  db: WishlistDatabase,
  {
    allowedOrigin,
    nodeEnv = "development",
    turnstileSecret,
    turnstileHostname = new URL(allowedOrigin).hostname,
    rateLimit = 5,
    editRateLimit = 30,
    globalWriteRateLimit = 30,
    rateWindowMs = 10 * 60 * 1000,
    trustProxy = false,
  }: AppOptions,
): HttpApp {
  const limiter = (limit: number) =>
    createRateLimiter({ limit, windowMs: rateWindowMs });
  const limiters = {
    add: limiter(rateLimit),
    edit: limiter(editRateLimit),
    remove: limiter(rateLimit),
    globalWrite: limiter(globalWriteRateLimit),
  };
  const service = createWishlistService(createWishlistRepository(db));
  const localOrigins = new Set([
    "http://localhost:4321",
    "http://127.0.0.1:4321",
  ]);

  // Client IP is only read from proxy headers when the API sits behind the
  // trusted tunnel (TRUST_PROXY=true). Otherwise every request shares "direct".
  const clientIp = (request: HttpServerRequest.HttpServerRequest) => {
    if (!trustProxy) return "direct";
    return (
      header(request, "CF-Connecting-IP") ??
      header(request, "X-Forwarded-For")?.split(",")[0]?.trim() ??
      "direct"
    );
  };

  const take = (
    limiter: { take: (key: string) => boolean },
    key: string,
    message: string,
  ) =>
    limiter.take(key) ? Effect.void : jsonError(429, "rate_limited", message);

  /** Runs an async service call and keeps its `HttpError` on the typed channel. */
  const runService = <A>(call: () => Promise<A>): Effect.Effect<A, HttpError> =>
    Effect.tryPromise({ try: call, catch: (error) => asHttpError(error) });

  const requireTurnstile = (token: string, ip: string) =>
    turnstileSecret === undefined
      ? Effect.void
      : verifyTurnstile(token, ip, turnstileSecret, turnstileHostname);

  /** Reads and decodes the JSON body, enforcing the shared 8 KiB limit. */
  const readJson = (
    request: HttpServerRequest.HttpServerRequest,
  ): Effect.Effect<unknown, HttpError> =>
    request.json.pipe(
      Effect.provideService(HttpServerRequest.MaxBodySize, BODY_LIMIT),
      Effect.mapError((error) =>
        (error as unknown as { reason?: unknown }).reason === "BodyTooLarge"
          ? new HttpError({
              status: 413,
              code: "payload_too_large",
              message: "Request body is too large.",
            })
          : new HttpError({
              status: 400,
              code: "invalid_json",
              message: "Send a valid JSON body.",
            }),
      ),
    );

  const handle = (
    request: HttpServerRequest.HttpServerRequest,
  ): Effect.Effect<HttpServerResponse.HttpServerResponse, HttpError> =>
    Effect.gen(function* () {
      const method = request.method.toUpperCase();
      const url = new URL(request.url, "http://internal");
      const path = url.pathname.replace(/\/+$/, "") || "/";
      const ip = clientIp(request);

      if (method === "OPTIONS") {
        return HttpServerResponse.empty({ status: 204 });
      }

      if (
        JSON_METHODS.has(method) &&
        !header(request, "content-type")?.startsWith("application/json")
      ) {
        return jsonApiError(
          415,
          "unsupported_media_type",
          "Send a JSON body with Content-Type: application/json.",
        );
      }

      if (method === "GET" && path === "/api/health") {
        return yield* Effect.tryPromise({
          try: async () => db.run(sql`SELECT 1`),
          catch: () =>
            new HttpError({
              status: 503,
              code: "database_unavailable",
              message: "Database unavailable.",
            }),
        }).pipe(Effect.map(() => HttpServerResponse.jsonUnsafe({ ok: true })));
      }

      if (method === "GET" && path === "/api/wishes") {
        const requestedLimit = Number(url.searchParams.get("limit") ?? "500");
        const requestedOffset = Number(url.searchParams.get("offset") ?? "0");
        if (
          !Number.isInteger(requestedLimit) ||
          requestedLimit < 1 ||
          requestedLimit > 1000 ||
          !Number.isInteger(requestedOffset) ||
          requestedOffset < 0
        ) {
          return jsonApiError(
            400,
            "invalid_request",
            "Limit must be 1–1000 and offset must be a non-negative integer.",
          );
        }
        return HttpServerResponse.jsonUnsafe({
          wishes: yield* runService(() =>
            service.list(requestedLimit, requestedOffset),
          ),
          limit: requestedLimit,
          offset: requestedOffset,
        });
      }

      if (method === "POST" && path === "/api/wishes") {
        yield* take(
          limiters.add,
          `add:${ip}`,
          "Too many wishes. Please try again later.",
        );
        yield* take(
          limiters.globalWrite,
          "write:global",
          "Too many wishes. Please try again later.",
        );
        const body = decode(
          wishInputSchema,
          yield* readJson(request),
          "Check the author, wish, link, and verification fields.",
        );
        // Turnstile guards wish creation, the only public form.
        yield* requireTurnstile(body.turnstileToken, ip);
        return HttpServerResponse.jsonUnsafe(
          yield* runService(() => service.createWish(body)),
          { status: 201 },
        );
      }

      const wishId = /^\/api\/wishes\/([^/]+)$/.exec(path)?.[1];
      if (wishId !== undefined) {
        const id = decodeURIComponent(wishId);
        if (method === "PATCH") {
          yield* take(
            limiters.edit,
            `edit:${ip}`,
            "Too many changes. Please try again later.",
          );
          const body = decode(
            wishUpdateSchema,
            yield* readJson(request),
            "Check the wish name and link.",
          );
          return HttpServerResponse.jsonUnsafe({
            wish: yield* runService(() => service.updateWish(id, body)),
          });
        }
        if (method === "DELETE") {
          yield* take(
            limiters.remove,
            `delete:${ip}`,
            "Too many changes. Please try again later.",
          );
          yield* take(
            limiters.globalWrite,
            "write:global",
            "Too many changes. Please try again later.",
          );
          return HttpServerResponse.jsonUnsafe(
            yield* runService(() => service.remove(id)),
          );
        }
      }

      return jsonApiError(404, "not_found", "Not found.");
    });

  return Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const supplied = header(request, "x-request-id");
    const requestId =
      supplied && /^[A-Za-z0-9._-]{1,128}$/.test(supplied)
        ? supplied
        : randomUUID();
    const started = performance.now();
    const origin = header(request, "origin");
    const allowed =
      origin !== undefined &&
      (origin === allowedOrigin ||
        (nodeEnv !== "production" && localOrigins.has(origin)));

    const response = yield* handle(request).pipe(
      Effect.catchCause((cause) =>
        Effect.sync(() => {
          const failure = Cause.findErrorOption(cause);
          if (Option.isSome(failure)) {
            const error = asHttpError(failure.value);
            return jsonApiError(error.status, error.code, error.message);
          }
          logger.error(
            { err: Cause.pretty(cause) },
            "Unhandled request failure",
          );
          return jsonApiError(500, "internal", "Internal server error.");
        }),
      ),
    );

    const corsHeaders: Record<string, string> = allowed
      ? {
          "access-control-allow-origin": origin,
        }
      : {};
    const finalResponse = HttpServerResponse.setHeaders(response, {
      ...corsHeaders,
      ...(request.method.toUpperCase() === "OPTIONS"
        ? {
            "access-control-allow-methods":
              "GET, POST, PATCH, PUT, DELETE, OPTIONS",
            "access-control-allow-headers": "Content-Type, X-Request-Id",
            "access-control-max-age": "86400",
          }
        : {}),
      "cache-control": "no-store",
      "x-request-id": requestId,
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
    });

    logger.info({
      requestId,
      method: request.method,
      path: new URL(request.url, "http://internal").pathname,
      status: finalResponse.status,
      durationMs: Math.round(performance.now() - started),
    });

    return finalResponse;
  });
}
