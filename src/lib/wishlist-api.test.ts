import { expect, it } from "vite-plus/test";
import { ApiError, createWishlistApi } from "./wishlist-api.ts";

it("API failures keep the code, status and message", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    Response.json(
      {
        error: {
          code: "wish_not_found",
          message: "Wish not found.",
        },
      },
      { status: 404 },
    );
  try {
    const api = createWishlistApi("https://api.example.com");
    await expect(api.remove("wish-1")).rejects.toSatisfy((error) => {
      expect(error instanceof ApiError).toBeTruthy();
      expect(error.status).toBe(404);
      expect(error.code).toBe("wish_not_found");
      expect(error.message).toBe("Wish not found.");
      return true;
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

it("writes use JSON and send no authorization header", async () => {
  const originalFetch = globalThis.fetch;
  const calls: {
    method: string;
    url: string;
    body: string | null;
    headers: Record<string, string>;
  }[] = [];
  globalThis.fetch = async (input, init) => {
    calls.push({
      method: init?.method ?? "GET",
      url:
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url,
      body: typeof init?.body === "string" ? init.body : null,
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
    });
    return Response.json({ wish: { id: "wish-1" }, ok: true });
  };
  try {
    const api = createWishlistApi("https://api.example.com/");
    await api.update("wish-1", { name: "Book", link: "https://example.com" });
    await api.remove("wish-1");
    expect(calls).toEqual([
      {
        method: "PATCH",
        url: "https://api.example.com/api/wishes/wish-1",
        body: JSON.stringify({
          name: "Book",
          link: "https://example.com",
        }),
        headers: {
          accept: "application/json",
          "content-type": "application/json",
        },
      },
      {
        method: "DELETE",
        url: "https://api.example.com/api/wishes/wish-1",
        body: "{}",
        headers: {
          accept: "application/json",
          "content-type": "application/json",
        },
      },
    ]);
    expect(calls.some(({ headers }) => "authorization" in headers)).toBe(false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
