import { expect, it } from "vite-plus/test";
import {
  INVALID_LINK_MESSAGE,
  WISH_LIST_CAP,
  WISH_LIMITS,
  isValidWishLink,
  normalizeWishLink,
} from "./wish.ts";

it("normalizes safe HTTP links", () => {
  expect(normalizeWishLink("  HTTPS://Example.COM:443/a/../b?x=1#top  ")).toBe(
    "https://example.com/b?x=1#top",
  );
});

it("rejects non-web links and credentials", () => {
  expect(normalizeWishLink("javascript:alert(1)")).toBe(null);
  expect(normalizeWishLink("https://user:pass@example.com")).toBe(null);
  expect(normalizeWishLink("not a URL")).toBe(null);
});

it("answers validity with the same rule that canonicalizes", () => {
  for (const link of ["https://example.com", "http://example.com/a b"]) {
    expect(isValidWishLink(link)).toBe(normalizeWishLink(link) !== null);
  }
  for (const link of ["javascript:alert(1)", "https://u:p@example.com", ""]) {
    expect(isValidWishLink(link)).toBe(false);
  }
});

it("keeps the field limits and the cap in one place", () => {
  expect(WISH_LIMITS).toEqual({ author: 60, name: 120, link: 2000 });
  expect(WISH_LIST_CAP).toBe(100);
  expect(INVALID_LINK_MESSAGE).toContain("http or https");
});
