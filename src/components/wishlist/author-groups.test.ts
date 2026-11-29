import { expect, it } from "vite-plus/test";

import type { Wish } from "../../../shared/wish.ts";
import { groupByAuthor } from "./author-groups";

function wish(overrides: Partial<Wish> = {}): Wish {
  return {
    id: "wish-1",
    author: "Alice",
    name: "A really good book",
    link: "https://example.com/book",
    createdAt: "2026-11-21T10:00:00.000Z",
    updatedAt: null,
    ...overrides,
  };
}

it("groups by Author in first-appearance order", () => {
  const index = groupByAuthor([
    wish({ id: "a1", author: "Alice" }),
    wish({ id: "b1", author: "Bob" }),
    wish({ id: "a2", author: "Alice" }),
  ]);

  expect(index.authors).toEqual(["Alice", "Bob"]);
  expect(index.groupFor("Alice").wishIds).toEqual(["a1", "a2"]);
  expect(index.groupFor("Bob").wishIds).toEqual(["b1"]);
});

it("shares one card between Wishes under the same name", () => {
  const index = groupByAuthor([
    wish({ id: "a1", author: "Alex" }),
    wish({ id: "a2", author: "Alex" }),
    wish({ id: "a3", author: "Alex" }),
  ]);

  expect(index.authors).toEqual(["Alex"]);
  expect(index.groupFor("Alex").wishIds).toEqual(["a1", "a2", "a3"]);
});

it("returns the same Wish objects it was given", () => {
  const wishes = [wish({ id: "a1" }), wish({ id: "a2" })];
  const index = groupByAuthor(wishes);

  for (const candidate of wishes) {
    expect(index.wishFor(candidate.id)).toBe(candidate);
  }
});
