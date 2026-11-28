import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { ByteSize, Cause, Effect, Layer, Option, Schema, Types } from "effect";
import * as HttpRouter from "effect/http/HttpRouter";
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

/**
 * The routed HTTP application, served by `HttpRouter.serve` in production and
 * by `HttpRouter.toWebHandler` in tests.
 */
export type AppLayer = Layer.Layer<never, never, HttpRouter.HttpRouter>;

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
): AppLayer {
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

  const requestIdOf = (request: HttpServerRequest.HttpServerRequest) => {
    const supplied = header(request, "x-request-id");
    return supplied && /^[A-Za-z0-9._-]{1,128}$/.test(supplied)
      ? supplied
      : randomUUID();
  };

  /** Headers shared by every reply, including CORS and no-store. */
  const decorate = (
    request: HttpServerRequest.HttpServerRequest,
    requestId: string,
    response: HttpServerResponse.HttpServerResponse,
  ) => {
    const origin = header(request, "origin");
    const allowed =
      origin !== undefined &&
      (origin === allowedOrigin ||
        (nodeEnv !== "production" && localOrigins.has(origin)));
    return HttpServerResponse.setHeaders(response, {
      ...(allowed ? { "access-control-allow-origin": origin } : {}),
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
  };

  /**
   * Keeps route failures on the wire contract: typed `HttpError`s become their
   * status and code, anything else becomes a logged 500.
   */
  const respond = <E, R>(
    effect: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>,
  ): Effect.Effect<HttpServerResponse.HttpServerResponse, never, R> =>
    effect.pipe(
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

  const health = respond(
    Effect.tryPromise({
      try: async () => db.run(sql`SELECT 1`),
      catch: () =>
        new HttpError({
          status: 503,
          code: "database_unavailable",
          message: "Database unavailable.",
        }),
    }).pipe(Effect.map(() => HttpServerResponse.jsonUnsafe({ ok: true }))),
  );

  const listWishes = (request: HttpServerRequest.HttpServerRequest) => {
    const url = new URL(request.url, "http://internal");
    const requestedLimit = Number(url.searchParams.get("limit") ?? "500");
    const requestedOffset = Number(url.searchParams.get("offset") ?? "0");
    if (
      !Number.isInteger(requestedLimit) ||
      requestedLimit < 1 ||
      requestedLimit > 1000 ||
      !Number.isInteger(requestedOffset) ||
      requestedOffset < 0
    ) {
      return Effect.succeed(
        jsonApiError(
          400,
          "invalid_request",
          "Limit must be 1–1000 and offset must be a non-negative integer.",
        ),
      );
    }
    return runService(() => service.list(requestedLimit, requestedOffset)).pipe(
      Effect.map((wishes) =>
        HttpServerResponse.jsonUnsafe({
          wishes,
          limit: requestedLimit,
          offset: requestedOffset,
        }),
      ),
    );
  };

  const createWish = (request: HttpServerRequest.HttpServerRequest) => {
    const ip = clientIp(request);
    return take(
      limiters.add,
      `add:${ip}`,
      "Too many wishes. Please try again later.",
    ).pipe(
      Effect.andThen(
        take(
          limiters.globalWrite,
          "write:global",
          "Too many wishes. Please try again later.",
        ),
      ),
      Effect.andThen(readJson(request)),
      Effect.map((raw) =>
        decode(
          wishInputSchema,
          raw,
          "Check the author, wish, link, and verification fields.",
        ),
      ),
      // Turnstile guards wish creation, the only public form.
      Effect.flatMap((body) =>
        requireTurnstile(body.turnstileToken, ip).pipe(
          Effect.andThen(runService(() => service.createWish(body))),
        ),
      ),
      Effect.map((wish) =>
        HttpServerResponse.jsonUnsafe(wish, { status: 201 }),
      ),
    );
  };

  const updateWish = (request: HttpServerRequest.HttpServerRequest) => {
    const ip = clientIp(request);
    return HttpRouter.params.pipe(
      Effect.map((params) => params.id ?? ""),
      Effect.flatMap((id) =>
        take(
          limiters.edit,
          `edit:${ip}`,
          "Too many changes. Please try again later.",
        ).pipe(
          Effect.andThen(readJson(request)),
          Effect.map((raw) =>
            decode(wishUpdateSchema, raw, "Check the wish name and link."),
          ),
          Effect.flatMap((body) =>
            runService(() => service.updateWish(id, body)),
          ),
          Effect.map((wish) => HttpServerResponse.jsonUnsafe({ wish })),
        ),
      ),
    );
  };

  const removeWish = (request: HttpServerRequest.HttpServerRequest) => {
    const ip = clientIp(request);
    return HttpRouter.params.pipe(
      Effect.map((params) => params.id ?? ""),
      Effect.flatMap((id) =>
        take(
          limiters.remove,
          `delete:${ip}`,
          "Too many changes. Please try again later.",
        ).pipe(
          Effect.andThen(
            take(
              limiters.globalWrite,
              "write:global",
              "Too many changes. Please try again later.",
            ),
          ),
          Effect.andThen(runService(() => service.remove(id))),
          Effect.map((result) => HttpServerResponse.jsonUnsafe(result)),
        ),
      ),
    );
  };

  /**
   * Everything that wraps a matched route: the JSON content-type gate, the
   * response headers, and the access log.
   */
  const middleware = (
    effect: Effect.Effect<
      HttpServerResponse.HttpServerResponse,
      Types.unhandled,
      HttpServerRequest.HttpServerRequest
    >,
  ) =>
    HttpServerRequest.HttpServerRequest.pipe(
      Effect.flatMap((request) => {
        const requestId = requestIdOf(request);
        const started = performance.now();
        const rejectsContentType =
          JSON_METHODS.has(request.method.toUpperCase()) &&
          !header(request, "content-type")?.startsWith("application/json");
        const response = rejectsContentType
          ? Effect.succeed(
              jsonApiError(
                415,
                "unsupported_media_type",
                "Send a JSON body with Content-Type: application/json.",
              ),
            )
          : effect;
        return response.pipe(
          Effect.map((value) => decorate(request, requestId, value)),
          Effect.tap((value) =>
            Effect.sync(() => {
              logger.info({
                requestId,
                method: request.method,
                path: new URL(request.url, "http://internal").pathname,
                status: value.status,
                durationMs: Math.round(performance.now() - started),
              });
            }),
          ),
        );
      }),
    );

  /** Answers preflights and every unknown route. */
  const fallback = (request: HttpServerRequest.HttpServerRequest) =>
    Effect.succeed(
      request.method.toUpperCase() === "OPTIONS"
        ? HttpServerResponse.empty({ status: 204 })
        : jsonApiError(404, "not_found", "Not found."),
    );

  return HttpRouter.use((router) =>
    router
      .addGlobalMiddleware(middleware)
      .pipe(
        Effect.andThen(router.add("GET", "/api/health", health)),
        Effect.andThen(
          router.add("GET", "/api/wishes", (request) =>
            respond(listWishes(request)),
          ),
        ),
        Effect.andThen(
          router.add("POST", "/api/wishes", (request) =>
            respond(createWish(request)),
          ),
        ),
        Effect.andThen(
          router.add("PATCH", "/api/wishes/:id", (request) =>
            respond(updateWish(request)),
          ),
        ),
        Effect.andThen(
          router.add("DELETE", "/api/wishes/:id", (request) =>
            respond(removeWish(request)),
          ),
        ),
        Effect.andThen(router.add("*", "/*", fallback)),
      ),
  );
}
