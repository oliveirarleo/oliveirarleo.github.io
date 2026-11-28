import { createEffect, createMemo, createSignal, For } from "solid-js";
import type { Wish, WishDraft } from "../../lib/wishlist-api";
import type { WishGroup } from "./AuthorCard";
import AuthorCard from "./AuthorCard";
import DialogClose from "./DialogClose";
import WishEditor from "./WishEditor";

export default function WishlistList(props: {
  wishes: Wish[];
  onRemove: (wish: Wish) => Promise<boolean>;
  onEdit: (wish: Wish, draft: WishDraft) => Promise<boolean>;
}) {
  const [pending, setPending] = createSignal<Wish | null>(null);
  const [editing, setEditing] = createSignal<Wish | null>(null);
  const [removingId, setRemovingId] = createSignal<string | null>(null);
  let dialog: HTMLDialogElement | undefined;

  // Wishes are grouped by the display name typed on the form. Names are not
  // accounts, so two people who use the same name share a card.
  const groups = createMemo<WishGroup[]>(() => {
    const grouped = new Map<string, WishGroup>();
    for (const wish of props.wishes) {
      const group = grouped.get(wish.author);
      if (group) group.wishes.push(wish);
      else grouped.set(wish.author, { author: wish.author, wishes: [wish] });
    }
    return [...grouped.values()];
  });

  // Key cards by author so the same card (and its open disclosure) stays
  // mounted across polls and edits.
  const groupAuthors = createMemo(() => groups().map(({ author }) => author));
  const groupFor = (author: string) =>
    groups().find((group) => group.author === author) as WishGroup;

  createEffect(() => {
    if (pending() && !dialog?.open) dialog?.showModal();
  });

  async function confirmRemove() {
    const wish = pending();
    if (!wish) return;
    setRemovingId(wish.id);
    await props.onRemove(wish);
    setRemovingId(null);
    dialog?.close();
    setPending(null);
  }

  return (
    <>
      <div class="grid gap-[17px]">
        <For each={groupAuthors()}>
          {(author, index) => (
            <AuthorCard
              group={groupFor(author)}
              removingId={removingId()}
              alternate={index() % 2 === 1}
              onRemove={(wish) => setPending(wish)}
              onEdit={(wish) => setEditing(wish)}
            />
          )}
        </For>
      </div>
      <WishEditor
        wish={editing()}
        onSave={props.onEdit}
        onClose={() => setEditing(null)}
      />
      <dialog
        ref={dialog}
        class="modal"
        aria-labelledby="confirm-title"
        onCancel={(event) => {
          event.preventDefault();
          if (!removingId()) dialog?.close();
        }}
        onClose={() => setPending(null)}
      >
        <div class="modal-box relative max-w-sm">
          <DialogClose
            label="Close remove dialog"
            disabled={Boolean(removingId())}
          />
          <h3 id="confirm-title" class="font-display m-0 pr-10 text-xl">
            Remove this wish?
          </h3>
          <p class="mt-2 text-sm text-base-content/70">
            Remove “{pending()?.name}” from the wishlist?
          </p>
          <div class="modal-action">
            <button
              type="button"
              class="btn btn-ghost"
              disabled={Boolean(removingId())}
              onClick={() => dialog?.close()}
            >
              Keep wish
            </button>
            <button
              type="button"
              class="btn btn-error"
              disabled={Boolean(removingId())}
              onClick={() => void confirmRemove()}
            >
              {removingId() ? "Removing…" : "Remove wish"}
            </button>
          </div>
        </div>
      </dialog>
    </>
  );
}
