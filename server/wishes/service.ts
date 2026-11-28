import { HttpError } from "../http.ts";
import { normalizeWebUrl } from "../validation.ts";
import {
  WISH_LIMIT,
  WishLimitReached,
  type WishlistRepository,
  type WishRecord,
} from "./repository.ts";

const wishlistFull = () =>
  new HttpError({
    status: 409,
    code: "wishlist_full",
    message: `The wishlist is full (${WISH_LIMIT} links).`,
  });

const wishNotFound = () =>
  new HttpError({
    status: 404,
    code: "wish_not_found",
    message: "Wish not found.",
  });

const invalidLink = () =>
  new HttpError({
    status: 400,
    code: "invalid_link",
    message:
      "The gift link must be a valid HTTP or HTTPS URL without credentials.",
  });

/**
 * The wishlist has no accounts or sessions: wishes belong to a typed display
 * name and any browser may edit or remove them.
 */
export function createWishlistService(repository: WishlistRepository) {
  async function requireWish(id: string): Promise<WishRecord> {
    const wish = await repository.findWish(id);
    if (!wish) throw wishNotFound();
    return wish;
  }

  return {
    async list(limit: number, offset: number) {
      return repository.listWishes(limit, offset);
    },

    async createWish(input: {
      author: string;
      name: string;
      link: string;
      turnstileToken: string;
    }) {
      const link = normalizeWebUrl(input.link);
      if (!link) throw invalidLink();
      const { author, name } = input;
      try {
        return {
          wish: await repository.addWishWithinLimit({ author, name, link }),
        };
      } catch (error) {
        if (error instanceof WishLimitReached) throw wishlistFull();
        throw error;
      }
    },

    /** Edits the two content fields. The author stays as first written. */
    async updateWish(wishId: string, input: { name: string; link: string }) {
      const link = normalizeWebUrl(input.link);
      if (!link) throw invalidLink();
      if (!(await repository.updateWish(wishId, { ...input, link })))
        throw wishNotFound();
      return requireWish(wishId);
    },

    async remove(id: string) {
      if (!(await repository.deleteWish(id))) throw wishNotFound();
      return { ok: true as const };
    },
  };
}

export type WishlistService = ReturnType<typeof createWishlistService>;
