import { createSignal } from "solid-js";
import { createWishlistApi } from "../../lib/wishlist-api";
import type { Notice, NoticeTone } from "./notice";
import { useWishes } from "./useWishes";

/** Composition only: the API client, notices, and the wishes module. */
export function useWishlist(apiUrl: string) {
  const api = createWishlistApi(apiUrl);
  const [notice, setNotice] = createSignal<Notice | null>(null);

  function report(message: string, tone: NoticeTone = "info") {
    setNotice(message ? { text: message, tone } : null);
  }

  function fail(error: unknown, fallback: string) {
    report(error instanceof Error ? error.message : fallback, "error");
  }

  const wishes = useWishes({ api, report, fail });

  return {
    wishes: wishes.wishes,
    loaded: wishes.loaded,
    listNotice: wishes.listNotice,
    notice,
    clearNotice: () => setNotice(null),
    refresh: wishes.refresh,
    createWish: wishes.createWish,
    remove: wishes.remove,
    edit: wishes.edit,
  };
}

export type Wishlist = ReturnType<typeof useWishlist>;
