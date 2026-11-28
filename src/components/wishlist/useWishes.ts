import { createSignal, onCleanup, onMount } from "solid-js";
import type {
  CreateWishInput,
  Wish,
  WishDraft,
  WishlistApi,
} from "../../lib/wishlist-api";
import type { Notice, NoticeTone } from "./notice";

const POLL_INTERVAL_MS = 30_000;

type ListState = "loading" | "ready" | "error";

export interface UseWishesDeps {
  api: WishlistApi;
  report: (message: string, tone?: NoticeTone) => void;
  fail: (error: unknown, fallback: string) => void;
}

function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

/** Replaces one wish with the server's authoritative version. */
function replaceWish(wishes: Wish[], wish: Wish): Wish[] {
  return wishes.map((candidate) =>
    candidate.id === wish.id ? wish : candidate,
  );
}

/**
 * The wishlist read model and its mutations. It owns the polling policy and
 * the list's loading/error state; notices are injected.
 */
export function useWishes(deps: UseWishesDeps) {
  const [wishes, setWishes] = createSignal<Wish[]>([]);
  const [state, setState] = createSignal<ListState>("loading");
  const [listError, setListError] = createSignal<string | null>(null);
  let loading = false;

  const loaded = () => state() === "ready";

  /** One derived message channel for the list: loading, error, or nothing. */
  const listNotice = (): Notice | null => {
    const error = listError();
    if (error) return { text: error, tone: "error" };
    if (state() === "loading")
      return { text: "Gathering Christmas wishes…", tone: "info" };
    return null;
  };

  /** Single refresh path for mount, manual, visibility and polling. */
  async function loadWishes(quiet = false) {
    if (loading) return;
    loading = true;
    if (!quiet) {
      setState("loading");
      setListError(null);
    }
    try {
      const data = await deps.api.list();
      setWishes(data.wishes);
      setState("ready");
      setListError(null);
    } catch (error) {
      setListError(errorMessage(error, "Could not load wishes."));
      if (!quiet) setState("error");
    } finally {
      loading = false;
    }
  }

  async function createWish(input: CreateWishInput) {
    try {
      const result = await deps.api.create(input);
      setWishes((current) => [...current, result.wish]);
      setState("ready");
      deps.report("Your wish has been added. Merry Christmas!", "success");
      return true;
    } catch (error) {
      deps.fail(error, "Could not add your wish.");
      return false;
    }
  }

  async function remove(wish: Wish) {
    try {
      await deps.api.remove(wish.id);
      setWishes((current) => current.filter((item) => item.id !== wish.id));
      deps.report("Wish removed.", "success");
      return true;
    } catch (error) {
      deps.fail(error, "Could not remove this wish.");
      return false;
    }
  }

  /** Open edit, optimistic and rolled back from the previous value. */
  async function edit(wish: Wish, draft: WishDraft) {
    const previous = wishes().find((item) => item.id === wish.id);
    setWishes((current) =>
      current.map((item) =>
        item.id === wish.id
          ? { ...item, ...draft, updatedAt: new Date().toISOString() }
          : item,
      ),
    );
    try {
      const result = await deps.api.update(wish.id, draft);
      setWishes((current) => replaceWish(current, result.wish));
      deps.report("Wish updated.", "success");
      return true;
    } catch (error) {
      if (previous) {
        setWishes((current) => replaceWish(current, previous));
      }
      deps.fail(error, "Could not update this wish.");
      return false;
    }
  }

  onMount(() => {
    void loadWishes();
    const onVisibility = () => {
      if (!document.hidden) void loadWishes(true);
    };
    const polling = window.setInterval(() => {
      if (!document.hidden) void loadWishes(true);
    }, POLL_INTERVAL_MS);
    document.addEventListener("visibilitychange", onVisibility);
    onCleanup(() => {
      window.clearInterval(polling);
      document.removeEventListener("visibilitychange", onVisibility);
    });
  });

  return {
    wishes,
    loaded,
    listNotice,
    refresh: () => loadWishes(),
    createWish,
    remove,
    edit,
  };
}

export type WishlistWishes = ReturnType<typeof useWishes>;
