import { Schema } from "effect";
import { WISH_LIMITS } from "../shared/wish.ts";

const trimmedString = (maximum: number) =>
  Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(maximum));

export const wishInputSchema = Schema.Struct({
  author: trimmedString(WISH_LIMITS.author),
  name: trimmedString(WISH_LIMITS.name),
  link: trimmedString(WISH_LIMITS.link),
  turnstileToken: Schema.String.check(Schema.isMaxLength(4096)),
});

/** The editable fields of an existing wish. */
export const wishUpdateSchema = Schema.Struct({
  name: trimmedString(WISH_LIMITS.name),
  link: trimmedString(WISH_LIMITS.link),
});

export function normalizeWebUrl(value: string) {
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
