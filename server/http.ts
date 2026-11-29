import { Data, Effect, Option } from "effect";
import * as Headers from "effect/http/Headers";
import type * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import type { ApiErrorCode } from "../shared/api-errors.ts";

export class HttpError extends Data.TaggedError("HttpError")<{
  status: number;
  code: ApiErrorCode;
  message: string;
}> {}

export const errorBody = (code: ApiErrorCode, message: string) => ({
  error: { code, message },
});

export const jsonError = (
  status: number,
  code: ApiErrorCode,
  message: string,
) => Effect.fail(new HttpError({ status, code, message }));

/** The one wire shape for failures: `{ error: { code, message } }`. */
export const jsonApiError = (
  status: number,
  code: ApiErrorCode,
  message: string,
) =>
  HttpServerResponse.jsonUnsafe(errorBody(code, message), {
    status,
  });

/** Maps anything that is not already an `HttpError` onto an internal error. */
export const asHttpError = (error: unknown) =>
  error instanceof HttpError
    ? error
    : new HttpError({
        status: 500,
        code: "internal",
        message: "The request could not be completed.",
      });

/** The HTTP status each stable code travels with. */
const STATUS_BY_CODE: Record<ApiErrorCode, number> = {
  internal: 500,
  not_found: 404,
  invalid_json: 400,
  invalid_request: 400,
  invalid_link: 400,
  wishlist_full: 409,
  wish_not_found: 404,
  rate_limited: 429,
  turnstile_failed: 400,
  turnstile_unavailable: 502,
  payload_too_large: 413,
  unsupported_media_type: 415,
  database_unavailable: 503,
};

export const statusFor = (code: ApiErrorCode) => STATUS_BY_CODE[code];

/** Reads a request header by name, case-insensitively. */
export const header = (
  request: HttpServerRequest.HttpServerRequest,
  name: string,
) => Option.getOrUndefined(Headers.get(request.headers, name));
