import { ArrowRight } from "lucide-solid";
import { createSignal, Show } from "solid-js";
import type { CreateWishInput } from "../../../shared/wish.ts";
import { WISH_LIMITS } from "../../../shared/wish.ts";
import TurnstileField, { type TurnstileFieldHandle } from "./TurnstileField";
import WishFields, { wishLabelClass } from "./WishFields";
import { readWishSubmission } from "./submission";

export default function WishlistForm(props: {
  turnstileSiteKey?: string | undefined;
  onCreate: (input: CreateWishInput) => Promise<boolean>;
  onInput: () => void;
  onCreated?: (() => void) | undefined;
}) {
  const [submitting, setSubmitting] = createSignal(false);
  const [validationMessage, setValidationMessage] = createSignal("");
  let form: HTMLFormElement | undefined;
  let turnstile: TurnstileFieldHandle | undefined;

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (!form) return;
    const result = readWishSubmission(form, {
      siteKey: props.turnstileSiteKey,
      turnstileToken: () => turnstile?.token() ?? "",
    });
    if (!result.ok) {
      if (result.reason === "turnstile_missing") {
        setValidationMessage("Please complete the verification first.");
      }
      return;
    }
    setValidationMessage("");

    setSubmitting(true);
    const created = await props.onCreate(result.input);
    setSubmitting(false);
    turnstile?.reset();
    if (created) {
      form.reset();
      form.querySelector<HTMLInputElement>('[name="name"]')?.focus();
      props.onCreated?.();
    }
  }

  return (
    <form
      id="wish-form"
      aria-busy={submitting()}
      ref={form}
      onSubmit={submit}
      onInput={(event) => {
        if (event.target instanceof HTMLInputElement)
          event.target.setCustomValidity("");
        setValidationMessage("");
        props.onInput();
      }}
    >
      <label class={wishLabelClass} for="author">
        Your name
      </label>
      <input
        id="author"
        name="author"
        type="text"
        class="input h-[43px] w-full bg-white text-[13px] text-[#35483e] placeholder:text-[#9aa39b] focus:outline-none focus:border-[#779083] focus:shadow-[0_0_0_3px_#355a4a17]"
        placeholder="e.g. Charlie"
        autocomplete="name"
        maxlength={WISH_LIMITS.author}
        required
      />

      <WishFields idPrefix="create-wish" />

      <TurnstileField
        handleRef={(handle) => (turnstile = handle)}
        siteKey={props.turnstileSiteKey}
      />
      <button
        type="submit"
        class="btn btn-secondary mt-1 h-[46px] w-full gap-[13px] text-[13px] font-[650]"
        disabled={submitting()}
      >
        <span>{submitting() ? "Adding…" : "Add my wish"}</span>
        <ArrowRight size={17} aria-hidden="true" />
      </button>
      <Show when={validationMessage()}>
        <div class="alert alert-error alert-soft mt-2 text-sm" role="status">
          {validationMessage()}
        </div>
      </Show>
    </form>
  );
}
