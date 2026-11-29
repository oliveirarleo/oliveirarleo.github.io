import * as HttpRouter from "effect/http/HttpRouter";
import { expect, it } from "vite-plus/test";
import type { AppOptions } from "./app.ts";
import { createApp } from "./app.ts";
import { createDatabase } from "./database.ts";

/** Runs the app through a Web handler, so tests need no socket. */
function testApp(rateLimit = 20, options: Partial<AppOptions> = {}) {
  const { db, client } = createDatabase(":memory:");
  const app = createApp(db, {
    allowedOrigin: "https://wishlist.example.com",
    rateLimit,
    ...options,
  });
  const handler = HttpRouter.toWebHandler(app, { disableLogger: true });
  return {
    request: (path: string, init?: RequestInit): Promise<Response> =>
      handler.handler(new Request(`http://localhost${path}`, init)),
    close: () => {
      client.close();
      void handler.dispose();
    },
    client,
  };
}

type TestApp = ReturnType<typeof testApp>;

const ip = { "CF-Connecting-IP": "192.0.2.1" };

function postJson(app: TestApp, path: string, value: unknown) {
  return app.request(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...ip },
    body: JSON.stringify(value),
  });
}

function deleteWish(app: TestApp, id: string) {
  return app.request(`/api/wishes/${encodeURIComponent(id)}`, {
    method: "DELETE",
    headers: { "Content-Type": "application/json", ...ip },
    body: JSON.stringify({}),
  });
}

function patchWish(app: TestApp, id: string, value: unknown) {
  return app.request(`/api/wishes/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", ...ip },
    body: JSON.stringify(value),
  });
}

function postWish(app: TestApp, overrides: Record<string, string> = {}) {
  return postJson(app, "/api/wishes", {
    author: "Leo",
    name: "A good book",
    link: "https://example.com",
    turnstileToken: "",
    ...overrides,
  });
}

async function createWish(
  app: TestApp,
  overrides: Record<string, string> = {},
) {
  const response = await postWish(app, overrides);
  expect(response.status).toBe(201);
  return (await response.json()) as {
    wish: {
      id: string;
      author: string;
      name: string;
      link: string;
    };
  };
}

it("adds and lists a wish without an account", async () => {
  const app = testApp();
  const response = await postWish(app, {
    author: "  Leonardo  ",
    link: "HTTPS://Example.COM:443/book",
  });
  expect(response.status).toBe(201);
  const created = await response.json();
  expect(created.wish.author).toBe("Leonardo");
  expect(created.wish.link).toBe("https://example.com/book");
  expect(Object.keys(created)).toEqual(["wish"]);
  expect(JSON.stringify(created)).not.toMatch(/secret|password|token/i);

  const body = await (await app.request("/api/wishes")).json();
  expect(body.wishes.length).toBe(1);
  expect(body.wishes[0].author).toBe("Leonardo");
  app.close();
});

it("anyone can edit any wish", async () => {
  const app = testApp();
  const created = await createWish(app);
  const updated = await patchWish(app, created.wish.id, {
    name: "A better book",
    link: "https://example.com/better",
  });
  expect(updated.status).toBe(200);
  const body = await updated.json();
  expect(body.wish.name).toBe("A better book");
  expect(body.wish.link).toBe("https://example.com/better");
  expect(typeof body.wish.updatedAt).toBe("string");

  expect(
    (await patchWish(app, "missing", { name: "x", link: "https://x.test" }))
      .status,
  ).toBe(404);
  app.close();
});

it("anyone can remove any wish", async () => {
  const app = testApp();
  const created = await createWish(app);
  expect((await deleteWish(app, created.wish.id)).status).toBe(200);
  expect((await deleteWish(app, created.wish.id)).status).toBe(404);
  expect((await app.request("/api/wishes")).status).toBe(200);
  const body = await (await app.request("/api/wishes")).json();
  expect(body.wishes).toEqual([]);
  app.close();
});

it("wish listing supports bounded pagination", async () => {
  const app = testApp();
  for (const name of ["One", "Two"]) {
    await createWish(app, { name });
  }
  const first = await (await app.request("/api/wishes?limit=1")).json();
  const response = await app.request("/api/wishes?limit=1&offset=1");
  const body = await response.json();
  expect(body.wishes.length).toBe(1);
  // Both wishes can share a millisecond, so the order within it is stable
  // but arbitrary. The pages must still not overlap.
  expect(body.wishes[0].id).not.toBe(first.wishes[0].id);
  expect((await app.request("/api/wishes?limit=1001")).status).toBe(400);
  app.close();
});

it("API responses are uncached and carry request IDs", async () => {
  const app = testApp();
  const response = await app.request("/api/wishes", {
    headers: { "X-Request-Id": "test-request-1" },
  });
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(response.headers.get("X-Request-Id")).toBe("test-request-1");
  app.close();
});

it("health reports database failures", async () => {
  const app = testApp();
  expect((await app.request("/api/health")).status).toBe(200);
  app.close();
  const response = await app.request("/api/health");
  expect(response.status).toBe(503);
});

it("localhost CORS is development-only", async () => {
  for (const [nodeEnv, expected] of [
    ["development", "http://localhost:4321"],
    ["production", null],
  ] as const) {
    const app = testApp(20, { nodeEnv });
    const response = await app.request("/api/wishes", {
      headers: { Origin: "http://localhost:4321" },
    });
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe(expected);
    app.close();
  }
});

it("JSON write routes reject other content types", async () => {
  const app = testApp();
  const response = await app.request("/api/wishes", {
    method: "POST",
    body: "author=Leo",
  });
  expect(response.status).toBe(415);
  app.close();
});

it("a body that does not match the wish shape is a 400", async () => {
  const app = testApp();
  for (const body of [
    {},
    { author: "", name: "Wish", link: "https://example.com" },
  ]) {
    const response = await postJson(app, "/api/wishes", body);
    expect(response.status).toBe(400);
    expect((await response.json()).error.code).toBe("invalid_request");
  }
  app.close();
});

it("answers CORS preflights for any path", async () => {
  const app = testApp();
  const response = await app.request("/api/wishes/anything", {
    method: "OPTIONS",
    headers: { Origin: "https://wishlist.example.com" },
  });
  expect(response.status).toBe(204);
  expect(response.headers.get("Access-Control-Allow-Origin")).toBe(
    "https://wishlist.example.com",
  );
  expect(response.headers.get("Access-Control-Allow-Methods")).toContain(
    "PATCH",
  );
  app.close();
});

it("API failures use the shared error envelope", async () => {
  const app = testApp();
  const notFound = await app.request("/api/nope");
  expect(notFound.status).toBe(404);
  expect(await notFound.json()).toMatchObject({
    error: { code: "not_found" },
  });
  app.close();
});

it("unknown routes still carry the shared headers", async () => {
  const app = testApp();
  const response = await app.request("/api/nope", {
    headers: { "X-Request-Id": "fallback-request-1" },
  });
  expect(response.status).toBe(404);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(response.headers.get("X-Request-Id")).toBe("fallback-request-1");
  expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
  app.close();
});

it("the router normalizes trailing and duplicate slashes", async () => {
  const app = testApp();
  expect((await app.request("/api/wishes/")).status).toBe(200);
  expect((await app.request("//api//wishes")).status).toBe(200);
  app.close();
});

it("the router matches paths case-insensitively", async () => {
  const app = testApp();
  expect((await app.request("/API/Wishes")).status).toBe(200);
  app.close();
});

it("HEAD is answered by the fallback, not the GET route", async () => {
  const app = testApp();
  const response = await app.request("/api/wishes", { method: "HEAD" });
  expect(response.status).toBe(404);
  expect(await response.text()).toBe("");
  app.close();
});

it("unsupported methods on known paths get the 404 envelope", async () => {
  const app = testApp();
  const requests: Array<[string, string]> = [
    ["PUT", "/api/wishes"],
    ["POST", "/api/wishes/anything"],
    ["DELETE", "/api/health"],
  ];
  for (const [method, path] of requests) {
    const response = await app.request(path, {
      method,
      headers: { "Content-Type": "application/json", ...ip },
      body: "{}",
    });
    expect(response.status, `${method} ${path}`).toBe(404);
    expect((await response.json()).error.code).toBe("not_found");
  }
  app.close();
});

it("path parameters are percent-decoded exactly once", async () => {
  const app = testApp();
  const created = await createWish(app);
  const patch = (id: string) =>
    app.request(`/api/wishes/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", ...ip },
      body: JSON.stringify({ name: "Renamed", link: "https://example.com" }),
    });

  // One decode turns %2D back into the dashes of the stored id.
  const found = await patch(created.wish.id.replaceAll("-", "%2D"));
  expect(found.status).toBe(200);
  const body = await found.json();
  expect(body.wish.id).toBe(created.wish.id);
  expect(body.wish.name).toBe("Renamed");

  // A second decode would turn %252D into a dash and match; it must not.
  const doubleEncoded = await patch(created.wish.id.replaceAll("-", "%252D"));
  expect(doubleEncoded.status).toBe(404);
  expect((await doubleEncoded.json()).error.code).toBe("wish_not_found");
  app.close();
});

it("client IPs are only read from proxy headers when trusted", async () => {
  // Untrusted: every request shares one bucket, so forged headers cannot reset it.
  const untrusted = testApp(1, { globalWriteRateLimit: 100 });
  const request = (address: string) =>
    untrusted.request("/api/wishes", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "CF-Connecting-IP": address,
      },
      body: JSON.stringify({
        author: "Leo",
        name: "Book",
        link: "https://example.com",
        turnstileToken: "",
      }),
    });
  expect((await request("10.0.0.1")).status).toBe(201);
  expect((await request("10.0.0.2")).status).toBe(429);
  untrusted.close();
});
