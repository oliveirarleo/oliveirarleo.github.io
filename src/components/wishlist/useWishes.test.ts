import { cleanup, renderHook, waitFor } from "@solidjs/testing-library";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import type { Wish, WishlistApi } from "../../lib/wishlist-api";
import type { UseWishesDeps } from "./useWishes";
import { useWishes } from "./useWishes";

function wish(overrides: Partial<Wish> = {}): Wish {
  return {
    id: "wish-1",
    author: "Leo",
    name: "Book",
    link: "https://example.com",
    createdAt: "2026-11-21T10:00:00.000Z",
    updatedAt: null,
    ...overrides,
  };
}

function depsWith(api: Partial<WishlistApi>): UseWishesDeps {
  return {
    api: {
      list: async () => ({ wishes: [wish()] }),
      ...api,
    } as WishlistApi,
    report: vi.fn(),
    fail: vi.fn(),
  };
}

afterEach(cleanup);

describe("useWishes", () => {
  it("adds a wish to the list", async () => {
    const created = wish({ id: "wish-2", name: "Socks" });
    const create = vi.fn(async () => ({ wish: created }));
    const deps = depsWith({
      list: async () => ({ wishes: [] }),
      create,
    });
    const { result } = renderHook(() => useWishes(deps));
    await waitFor(() => expect(result.loaded()).toBe(true));

    await expect(
      result.createWish({
        author: "Leo",
        name: "Socks",
        link: "https://example.com",
        turnstileToken: "",
      }),
    ).resolves.toBe(true);
    expect(result.wishes()).toEqual([created]);
    expect(deps.report).toHaveBeenCalledWith(
      "Your wish has been added. Merry Christmas!",
      "success",
    );
  });

  it("edits optimistically and keeps the server's wish", async () => {
    const updated = wish({ name: "Better book", updatedAt: "2026-11-22" });
    const update = vi.fn(async () => ({ wish: updated }));
    const deps = depsWith({ update });
    const { result } = renderHook(() => useWishes(deps));
    await waitFor(() => expect(result.wishes().length).toBe(1));

    await expect(
      result.edit(wish(), { name: "Better book", link: "https://example.com" }),
    ).resolves.toBe(true);
    expect(update).toHaveBeenCalledWith("wish-1", {
      name: "Better book",
      link: "https://example.com",
    });
    expect(result.wishes()).toEqual([updated]);
  });

  it("rolls an edit back when the call fails", async () => {
    const deps = depsWith({
      update: async () => {
        throw new Error("offline");
      },
    });
    const { result } = renderHook(() => useWishes(deps));
    await waitFor(() => expect(result.wishes().length).toBe(1));

    await expect(
      result.edit(wish(), { name: "Nope", link: "https://example.com" }),
    ).resolves.toBe(false);
    expect(result.wishes()[0]?.name).toBe("Book");
    expect(deps.fail).toHaveBeenCalledWith(
      expect.any(Error),
      "Could not update this wish.",
    );
  });

  it("lets anyone remove a wish", async () => {
    const remove = vi.fn(async () => ({ ok: true as const }));
    const deps = depsWith({ remove });
    const { result } = renderHook(() => useWishes(deps));
    await waitFor(() => expect(result.wishes().length).toBe(1));

    await expect(result.remove(wish())).resolves.toBe(true);
    expect(remove).toHaveBeenCalledWith("wish-1");
    expect(result.wishes()).toEqual([]);
  });
});
