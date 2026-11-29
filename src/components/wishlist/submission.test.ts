import { afterEach, expect, it } from "vite-plus/test";

import { INVALID_LINK_MESSAGE } from "../../../shared/wish.ts";
import { readWishDraft, readWishSubmission } from "./submission";

function buildForm(
  values: { author?: string; name?: string; link?: string } = {},
): HTMLFormElement {
  const form = document.createElement("form");
  const fields: Array<["author" | "name" | "link", string, string]> = [
    ["author", "text", values.author ?? "  Leo  "],
    ["name", "text", values.name ?? "  A good book  "],
    ["link", "url", values.link ?? "  https://example.com/book  "],
  ];
  for (const [name, type, value] of fields) {
    const input = document.createElement("input");
    input.name = name;
    input.type = type;
    input.required = true;
    input.value = value;
    form.append(input);
  }
  document.body.append(form);
  return form;
}

afterEach(() => {
  document.body.innerHTML = "";
});

it("returns the create payload with trimmed fields", () => {
  const form = buildForm();
  expect(
    readWishSubmission(form, { siteKey: "key", turnstileToken: () => "tok" }),
  ).toEqual({
    ok: true,
    input: {
      author: "Leo",
      name: "A good book",
      link: "https://example.com/book",
      turnstileToken: "tok",
    },
  });
});

it("reads no token when Turnstile is not configured", () => {
  const form = buildForm();
  const result = readWishSubmission(form, {
    siteKey: undefined,
    turnstileToken: () => {
      throw new Error("must not read a token");
    },
  });
  expect(result.ok && result.input.turnstileToken).toBe("");
});

it("asks for verification when the token is missing", () => {
  const form = buildForm();
  expect(
    readWishSubmission(form, { siteKey: "key", turnstileToken: () => "" }),
  ).toEqual({ ok: false, reason: "turnstile_missing" });
});

it("rejects an unsafe link and marks the field", () => {
  const form = buildForm({ link: "javascript:alert(1)" });
  const result = readWishSubmission(form, {
    siteKey: undefined,
    turnstileToken: () => "",
  });

  expect(result).toEqual({ ok: false, reason: "invalid_link" });
  const link = form.querySelector<HTMLInputElement>('[name="link"]');
  expect(link?.validationMessage).toBe(INVALID_LINK_MESSAGE);
});

it("clears the previous link error on the next attempt", () => {
  const form = buildForm({ link: "javascript:alert(1)" });
  const options = { siteKey: undefined, turnstileToken: () => "" };
  expect(readWishSubmission(form, options).ok).toBe(false);

  const link = form.querySelector<HTMLInputElement>('[name="link"]');
  if (!link) throw new Error("link field missing");
  link.value = "https://example.com";

  expect(readWishSubmission(form, options).ok).toBe(true);
  expect(link.validationMessage).toBe("");
});

it("stops when the browser says the form is invalid", () => {
  const form = buildForm();
  form.reportValidity = () => false;
  expect(
    readWishSubmission(form, { siteKey: undefined, turnstileToken: () => "" }),
  ).toEqual({ ok: false, reason: "invalid_form" });
});

it("returns an edit draft without a token", () => {
  const form = buildForm();
  expect(readWishDraft(form)).toEqual({
    ok: true,
    input: { name: "A good book", link: "https://example.com/book" },
  });
});
