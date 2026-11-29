/**
 * The rules a Wish obeys, shared by the API and the browser.
 *
 * A wish is a publicly visible gift idea. These values are the single source
 * of truth for its shape, its link rule and its limits, so the server and the
 * browser cannot drift apart.
 */

export const WISH_LIMITS = {
  author: 60,
  name: 120,
  link: 2000,
} as const;

/** The wishlist holds at most this many Wishes. */
export const WISH_LIST_CAP = 100;

/** The one wire shape of a Wish. */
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

export const INVALID_LINK_MESSAGE =
  "Enter a valid http or https link without credentials.";

/**
 * Canonicalizes a gift link, or returns null when it is not a safe web link.
 * Credentials in the URL are refused so the list never shows a link that
 * carries a password.
 */
export function normalizeWishLink(value: string): string | null {
  try {
    const url = new URL(value.trim());
    if (
      (url.protocol !== "https:" && url.protocol !== "http:") ||
      url.username !== "" ||
      url.password !== ""
    ) {
      return null;
    }
    return url.href;
  } catch {
    return null;
  }
}

/** True when the link would pass the rule above. */
export function isValidWishLink(value: string): boolean {
  return normalizeWishLink(value) !== null;
}
