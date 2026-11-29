import { Schema } from "effect";
import { expect, it } from "vite-plus/test";

import { WISH_LIMITS } from "../shared/wish.ts";
import { wishInputSchema, wishUpdateSchema } from "./validation.ts";

const valid = {
  author: "Leo",
  name: "A good book",
  link: "https://example.com",
  turnstileToken: "",
};

it("trims the text fields", () => {
  expect(
    Schema.decodeUnknownSync(wishInputSchema)({
      ...valid,
      author: "  Leo  ",
      name: "  A good book  ",
    }),
  ).toEqual(valid);
});

it("rejects empty and overlong fields", () => {
  const decode = Schema.decodeUnknownSync(wishInputSchema);
  for (const field of ["author", "name", "link"] as const) {
    expect(() => decode({ ...valid, [field]: "   " })).toThrow();
    expect(() =>
      decode({ ...valid, [field]: "x".repeat(WISH_LIMITS[field] + 1) }),
    ).toThrow();
  }
  expect(() =>
    decode({ ...valid, name: "x".repeat(WISH_LIMITS.name) }),
  ).not.toThrow();
});

it("edits accept only the two content fields", () => {
  const decode = Schema.decodeUnknownSync(wishUpdateSchema);
  expect(decode({ name: "Book", link: "https://example.com" })).toEqual({
    name: "Book",
    link: "https://example.com",
  });
  expect(() => decode({ name: "Book" })).toThrow();
});
