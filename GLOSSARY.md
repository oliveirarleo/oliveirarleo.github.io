# Wishlist glossary

- **Author**: The display name typed on the wish form. It is not an account and
  is not unique; two people can share a name, and their wishes share a card.
- **Author group**: One Author's Wishes on one card. Groups keep the order in
  which each Author first appeared. A group is a view of the list, not a
  stored thing.
- **Wish**: A publicly visible gift idea with a name and a normalized web link.
  Anyone can add, edit, or remove a wish. The wishlist holds at most 100
  Wishes. The server and the browser share one `Wish` shape.
- **Wish rules**: The single definition of a valid Wish: the link rule, the
  field maxima, the 100-Wish cap, and the messages shown when they are broken.
  Both the API and the browser import it from `shared/wish.ts`.
- **Edit a wish**: Change a Wish’s name or link. The Author stays as first
  written.
- **Reaction**: Removed. The emoji reactions were deleted together with
  accounts in ADR 0002.
