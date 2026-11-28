import { Gift } from "lucide-solid";
import { Show } from "solid-js";
import type { CreateWishInput } from "../../lib/wishlist-api";
import type { Notice } from "./notice";
import StatusAlert from "./StatusAlert";
import WishlistForm from "./WishlistForm";

export default function AddWishPanel(props: {
  notice: Notice | null;
  clearNotice: () => void;
  createWish: (input: CreateWishInput) => Promise<boolean>;
  turnstileSiteKey?: string | undefined;
  onCreated?: (() => void) | undefined;
}) {
  return (
    <>
      <div
        class="absolute top-0 left-1/2 hidden size-[67px] -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border-[6px] border-[#faf8f2] bg-primary text-[#e6c783] lg:grid"
        aria-hidden="true"
      >
        <Gift size={38} strokeWidth={1.6} />
      </div>

      <div class="text-center">
        <p class="m-0 mb-[7px] text-[10px] font-bold uppercase tracking-[2px] text-secondary">
          Make it merry
        </p>
        <h2
          id="form-title"
          class="font-display m-0 text-[30px] leading-[36px] tracking-[-0.5px] text-primary"
        >
          Add to the wishlist
        </h2>
        <p class="mt-2.5 mb-6 text-[13px] leading-5 text-[#7a817a]">
          What would make your Christmas a little brighter?
        </p>
      </div>

      <WishlistForm
        turnstileSiteKey={props.turnstileSiteKey}
        onCreate={props.createWish}
        onInput={props.clearNotice}
        onCreated={props.onCreated}
      />
      <Show when={props.notice}>
        {(notice) => <StatusAlert notice={notice()} class="mt-4" />}
      </Show>
      <p class="mt-5 -mr-2 -mb-1 -ml-2 flex items-center justify-center gap-1.5 border-t border-[#eeecd5] pt-4 text-center text-[9px] text-[#a0a29b]">
        Wishes are shared publicly. Anyone can edit or remove a wish, so be
        kind.
      </p>
    </>
  );
}
