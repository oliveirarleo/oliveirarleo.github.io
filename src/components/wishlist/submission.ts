import {
  INVALID_LINK_MESSAGE,
  isValidWishLink,
  type CreateWishInput,
  type WishDraft,
} from "../../../shared/wish.ts";

export type SubmitFailure =
  | { ok: false; reason: "invalid_form" }
  | { ok: false; reason: "invalid_link" }
  | { ok: false; reason: "turnstile_missing" };

export type SubmitResult<T> = { ok: true; input: T } | SubmitFailure;

/** Reads a text field, ignoring File values that `FormData.get` can return. */
function field(data: FormData, name: string): string {
  const value = data.get(name);
  return typeof value === "string" ? value : "";
}

/**
 * Runs browser validity and the shared link rule, marking the link field so
 * the browser shows the same message the server would return.
 */
function readDraft(form: HTMLFormElement): SubmitResult<WishDraft> {
  // Clear the previous attempt's custom error first: otherwise a corrected
  // link still fails `reportValidity` and the form can never recover.
  const linkInput = form.querySelector<HTMLInputElement>('[name="link"]');
  linkInput?.setCustomValidity("");
  if (!form.reportValidity()) return { ok: false, reason: "invalid_form" };

  const data = new FormData(form);
  const link = field(data, "link").trim();
  if (!isValidWishLink(link)) {
    linkInput?.setCustomValidity(INVALID_LINK_MESSAGE);
    form.reportValidity();
    return { ok: false, reason: "invalid_link" };
  }
  linkInput?.setCustomValidity("");

  return { ok: true, input: { name: field(data, "name").trim(), link } };
}

/** The edit dialog's payload: only the two content fields. */
export function readWishDraft(form: HTMLFormElement): SubmitResult<WishDraft> {
  return readDraft(form);
}

export interface CreateSubmissionOptions {
  /** The Turnstile site key, when this build verifies visitors. */
  siteKey?: string | undefined;
  /** Reads the widget's current token. */
  turnstileToken: () => string;
}

/** The create form's payload: the draft, its author, and a fresh token. */
export function readWishSubmission(
  form: HTMLFormElement,
  { siteKey, turnstileToken }: CreateSubmissionOptions,
): SubmitResult<CreateWishInput> {
  const draft = readDraft(form);
  if (!draft.ok) return draft;

  const author = field(new FormData(form), "author").trim();
  const token = siteKey ? turnstileToken() : "";
  if (siteKey && !token) return { ok: false, reason: "turnstile_missing" };

  return { ok: true, input: { author, ...draft.input, turnstileToken: token } };
}
