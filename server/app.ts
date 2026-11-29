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
  statusFor,
} from "./http.ts";
import { logger } from "./logger.ts";
import { verifyTurnstile } from "./turnstile.ts";
import { wishInputSchema, wishUpdateSchema } from "./validation.ts";
import {
  createWishlist,
  type VerifyToken,
  type WishResult,
} from "./wishes/wishlist.ts";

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
  const verifyToken: VerifyToken | undefined =
    turnstileSecret === undefined
      ? undefined
      : (token, clientKey) =>
          verifyTurnstile(token, clientKey, turnstileSecret, turnstileHostname);

  const wishlist = createWishlist({
    db,
    verifyToken,
    limits: {
      add: rateLimit,
      edit: editRateLimit,
      remove: rateLimit,
      globalWrite: globalWriteRateLimit,
      windowMs: rateWindowMs,
    },
  });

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

  /** Runs a promise and keeps its `HttpError` on the typed channel. */
  const runService = <A>(call: () => Promise<A>): Effect.Effect<A, HttpError> =>
    Effect.tryPromise({ try: call, catch: (error) => asHttpError(error) });

  /** Decodes a JSON body on the typed channel, so a bad shape is a 400. */
  const decodeBody = <S extends Schema.ConstraintDecoder<unknown>>(
    schema: S,
    value: unknown,
    message: string,
  ): Effect.Effect<S["Type"], HttpError> =>
    Effect.try({
      try: () => decode(schema, value, message),
      catch: (error) => asHttpError(error),
    });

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

  /** Turns a wishlist result into its wire reply: body or error envelope. */
  const reply = <A>(
    result: WishResult<A>,
    body: (value: A) => unknown,
    status = 200,
  ) =>
    result.ok
      ? HttpServerResponse.jsonUnsafe(body(result.value), { status })
      : jsonApiError(statusFor(result.code), result.code, result.message);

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
    const limit = Number(url.searchParams.get("limit") ?? "500");
    const offset = Number(url.searchParams.get("offset") ?? "0");
    return runService(() => wishlist.list({ limit, offset })).pipe(
      Effect.map((result) =>
        reply(result, (wishes) => ({ wishes, limit, offset })),
      ),
    );
  };

  const createWish = (request: HttpServerRequest.HttpServerRequest) => {
    const clientKey = clientIp(request);
    return readJson(request).pipe(
      Effect.flatMap((raw) =>
        decodeBody(
          wishInputSchema,
          raw,
          "Check the author, wish, link, and verification fields.",
        ),
      ),
      // Turnstile guards wish creation, the only public form.
      Effect.flatMap((input) =>
        runService(() => wishlist.add(input, { clientKey })),
      ),
      Effect.map((result) => reply(result, (wish) => ({ wish }), 201)),
    );
  };

  const updateWish = (request: HttpServerRequest.HttpServerRequest) => {
    const clientKey = clientIp(request);
    return HttpRouter.params.pipe(
      Effect.map((params) => params.id ?? ""),
      Effect.flatMap((id) =>
        readJson(request).pipe(
          Effect.flatMap((raw) =>
            decodeBody(wishUpdateSchema, raw, "Check the wish name and link."),
          ),
          Effect.flatMap((draft) =>
            runService(() => wishlist.change(id, draft, { clientKey })),
          ),
          Effect.map((result) => reply(result, (wish) => ({ wish }))),
        ),
      ),
    );
  };

  const removeWish = (request: HttpServerRequest.HttpServerRequest) => {
    const clientKey = clientIp(request);
    return HttpRouter.params.pipe(
      Effect.map((params) => params.id ?? ""),
      Effect.flatMap((id) =>
        runService(() => wishlist.remove(id, { clientKey })).pipe(
          Effect.map((result) => reply(result, (value) => value)),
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
