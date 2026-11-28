import type { ApiErrorCode } from "../../shared/api-errors.ts";
import { isApiErrorCode } from "../../shared/api-errors.ts";

export interface Wish {
  id: string;
  author: string;
  name: string;
  link: string;
  createdAt: string;
  /** Null until the wish is first edited. */
  updatedAt: string | null;
}

export interface WishDraft {
  name: string;
  link: string;
}

export interface CreateWishInput extends WishDraft {
  author: string;
  turnstileToken: string;
}

interface WishResponse {
  wish: Wish;
}

/** A failed API call. Keeps the stable code and the HTTP status. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: ApiErrorCode;

  constructor(message: string, status: number, code: ApiErrorCode) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function createWishlistApi(baseUrl: string) {
  const apiUrl = baseUrl.replace(/\/$/, "");

  async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10_000);
    const headers = new Headers(init.headers);
    headers.set("Accept", "application/json");
    try {
      const response = await fetch(`${apiUrl}${path}`, {
        ...init,
        headers,
        signal: controller.signal,
      });
      const payload = (await response.json().catch(() => ({}))) as T & {
        error?: { code?: unknown; message?: unknown };
      };
      if (!response.ok) {
        const failure = payload.error;
        throw new ApiError(
          typeof failure?.message === "string"
            ? failure.message
            : "Something went wrong. Please try again.",
          response.status,
          isApiErrorCode(failure?.code) ? failure.code : "internal",
        );
      }
      return payload;
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        throw new Error(
          "The server took too long to respond. Please try again.",
        );
      }
      throw error;
    } finally {
      clearTimeout(timeout);
    }
  }

  const json = (method: string, body: unknown): RequestInit => ({
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  return {
    list: (limit = 500) =>
      request<{ wishes: Wish[] }>(
        `/api/wishes?limit=${encodeURIComponent(String(limit))}`,
      ),
    create: (input: CreateWishInput) =>
      request<WishResponse>("/api/wishes", json("POST", input)),
    update: (wishId: string, draft: WishDraft) =>
      request<WishResponse>(
        `/api/wishes/${encodeURIComponent(wishId)}`,
        json("PATCH", draft),
      ),
    remove: (wishId: string) =>
      request<{ ok: true }>(
        `/api/wishes/${encodeURIComponent(wishId)}`,
        json("DELETE", {}),
      ),
  };
}

export type WishlistApi = ReturnType<typeof createWishlistApi>;
