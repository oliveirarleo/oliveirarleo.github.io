import { isValidWishLink } from "../../../shared/wish.ts";

export { INVALID_LINK_MESSAGE } from "../../../shared/wish.ts";

/** The browser's view of the shared wish link rule. */
export const validWishLink = isValidWishLink;
