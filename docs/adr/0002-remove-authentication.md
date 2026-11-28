# 0002. Remove authentication and reactions

Status: accepted

Supersedes [0001](0001-user-secret-as-password.md).

## Context

The wishlist is a low-stakes public gift list. ADR 0001 gave every author a
Better Auth account, a six-character secret, and a bearer session so they could
edit and remove their own wishes and react to anyone's. That bought ownership
enforcement at the cost of sign-in, secret storage in the browser, secret
rotation, admin recovery, a legacy secret migration path, and a large amount of
custom security code.

In practice the account model was heavier than the problem. The desired
behaviour is a shared list that anyone can curate.

## Decision

- **No accounts.** Wishes store the display name typed on the form in an
  `author` column. Names are not unique and are not authenticated.
- **Open writes.** Anyone can add a wish, and anyone can edit or remove any
  wish. The author never changes on edit.
- **No sessions or secrets.** Better Auth, the user, session, account and
  verification tables, the six-character secret, rotation, and the admin reset
  tool are removed. The Better Auth dependency is gone.
- **No reactions.** The emoji reaction feature and its table are removed. The
  API exposes wishes only.
- **Turnstile stays.** Wish creation still verifies Cloudflare Turnstile
  whenever `TURNSTILE_SECRET` is set. The add form keeps the widget.
- **Rate limits stay.** Adds and removes have per-IP and global write limits;
  edits have a per-IP limit. They are in-memory and reset on restart.
- **Data migration.** `20261128210655_remove_auth` copies each wish owner's
  display name into `wishes.author`, keeps every wish, and drops the auth and
  reaction tables. Existing reactions are intentionally discarded.

## Consequences

Good:

- No sign-in, no secret to lose, no recovery path, no credential store.
- The server is a small CRUD API over one table.
- Fewer dependencies and far less security-sensitive code.

Trade-offs we are accepting:

- **Anyone can edit or delete any wish.** That is the point, but one malicious
  visitor can damage the list. The database snapshot and the deploy rollback
  are the recovery path.
- **Impersonation is trivial.** A name is a label, not an identity.
- **Spam protection rests on Turnstile and rate limits.** Both are weaker than
  an account, and the limits are per-process.
- **Reactions are gone**, including existing ones.
