# oliveirarleo's homepage

This is a blog based on Astro's blog template. You can access it at
[oliveirarleo.com](https://oliveirarleo.com). If you want to see how I built
this, take a look at
[oliveirarleo.com/tech/a-blog-in-a-day](https://oliveirarleo.com/tech/a-blog-in-a-day/).

The repository also contains the shared Christmas wishlist at
`https://oliveirarleo.com/wishlist/`.

## Running locally

```sh
pnpm i # install dependencies
pnpm dev # run the Astro site on http://localhost:4321
```

For the wishlist API, use a second terminal:

```sh
pnpm dev:api # run the API on http://localhost:8788
```

Or run both together with `just dev`, which starts Astro at
`http://localhost:4321/wishlist/` and the API at `http://localhost:8788`.

Development uses port 8788 for the API while production listens on 8787, so the
two can run on one machine without clashing.

Create a local `.env` based on `.env.example`, and set the frontend's API
address there so it points at the local API.

Turnstile is enforced by the API whenever `TURNSTILE_SECRET` is set, in any
`NODE_ENV`, on wish creation. When it is unset, as in a default development
setup, the API skips the check, so local work needs no Cloudflare keys or
network access. Production requires the secret. The site shows the widget only
when `PUBLIC_TURNSTILE_SITE_KEY` is set, so production must set both values:
with the secret set and no site key, the widget is hidden and every wish is
rejected.

### Build and checks

The whole toolchain is [Vite+](https://viteplus.dev): `vp check` formats with
Oxfmt, lints with Oxlint (type-aware), and type-checks with tsrs; `vp test` runs
Vitest; `vp pack` builds the API.

```sh
just check  # vp check + astro check + vp test
just build  # static site into dist/ plus the API artifact into dist/api/
just fmt    # format the repository
just lint   # lint only
```

`pnpm install` runs `vp config`, which installs the Vite+ hook dispatcher.
The committed pre-commit hook (`.vite-hooks/pre-commit`) runs `vp staged`,
which formats and fixes staged files.

Other useful recipes:

```sh
just install     # install dependencies (also installs the Vite+ hook dispatcher)
just migrations  # generate Drizzle migrations after editing the schema
just seed        # fill the dev database with demo wishes
just clean       # remove every wish from the dev database
```

## Wishlist architecture

- **Frontend:** Astro + Solid island at `/wishlist/`, built statically and
  deployed to GitHub Pages.
- **UI:** Tailwind CSS v4 + DaisyUI with a custom Christmas theme in
  `src/styles/ui.css`. `ui.css` holds only the theme, the paper-grain
  background class, and the reduced-motion rule.
- **Public page:** `https://oliveirarleo.com/wishlist/`, deployed to GitHub
  Pages. No Worker or separate subdomain is required.
- **Shared API:** the Effect HTTP server (`effect/http`) + Drizzle on
  `node:sqlite`, running on the NixOS server. There is no web framework.
  Drizzle is pinned to the 1.0 release candidate because the stable release
  does not yet ship the `node:sqlite` driver.
- **API artifact:** `vp pack` bundles `server/index.ts` and every runtime
  dependency into `dist/api/index.mjs`, copying `server/migrations/` beside it.
  The NixOS package ships only that folder, not `node_modules`.
- **Public API host:** `wishlist-api.oliveirarleo.com` through Cloudflare
  Tunnel.
- **Storage:** a single SQLite database on the server (see Backups).
- **Migrations:** versioned SQL files in `server/migrations/`, generated with
  Drizzle Kit and applied automatically when the API starts.
- **No accounts:** a wish stores the display name typed on the form. Names are
  not unique and not authenticated. Anyone can add a wish, and anyone can edit
  or remove any wish. There is no sign-in, session, secret, or user table. See
  `docs/adr/0002-remove-authentication.md`.
- **No reactions:** the emoji reaction feature was removed together with
  accounts; the API and the list only expose wishes.
- **Spam protection:** Cloudflare Turnstile on wish creation plus strict
  in-memory rate limits per IP and globally on every write.

The API reads its configuration once at startup and fails fast with a clear
error when a value is missing or invalid.

`GET /api/wishes` lists wishes in pages. `POST /api/wishes` adds one and
requires Turnstile when configured. `PATCH /api/wishes/:id` edits the name and
link, and `DELETE /api/wishes/:id` removes a wish; both are open and rate
limited per IP. The author never changes on edit. A health check reports
whether the database is reachable.

The wishlist holds at most 100 wishes, enforced in one transaction so
concurrent posts cannot exceed the cap.

**Rate limits.** Adds and removes are limited per IP and by a global write
budget; edits have their own per-IP limit. All windows are ten minutes by
default and live in memory, so a restart clears them.

### Migration policy

Back up the database before deploying a migration. The
`20261128210655_remove_auth` migration drops the Better Auth user, session,
account and verification tables, the legacy secret tables, and the reaction
table. It keeps every wish and copies each owner's display name into the new
wish `author` column. Reactions are intentionally discarded.

### Database migrations

Edit `server/schema.ts`, then generate a migration:

```sh
just migrations
```

Commit the generated files in `server/migrations/`. The API applies pending
migrations before it accepts requests.

Drizzle tracks applied migrations by folder name. If a development database
still records an earlier name for a migration that was since renamed, the API
fails on restart with a duplicate-column error. Rename that recorded entry to
the current folder name, or delete the development database, before restarting.

### Environment files

| File           | Purpose                           | Loaded by               |
| -------------- | --------------------------------- | ----------------------- |
| `.env`         | Base local defaults               | Node and Astro          |
| `.dev.env`     | Development overrides, no secrets | Node via `pnpm dev:api` |
| `.env.example` | Documented base template          | Committed, not loaded   |

The API loads `.env` first and then `.dev.env`, so later files override earlier
ones. Existing shell or systemd variables win over both. Production uses its own
service environment and an environment file, so production secrets never sit in
an env file in the repository. `.dev.env` contains only public development
values.

Production secrets come from sops-nix. The Turnstile secret is copied from the
Turnstile widget in the Cloudflare dashboard, and the widget must allow the
`oliveirarleo.com` hostname. The Turnstile site key is public and goes into the
frontend configuration.

### Environment variables

`.env.example` documents every variable. In short:

- **Frontend** variables are read by Astro at build time and are public: the
  API address and the Turnstile site key (empty only when Turnstile is
  disabled).
- **Backend** variables set the bind address and port, the database location,
  the one browser origin allowed to call the API, the Turnstile secret, and
  whether client IPs are read from proxy headers (enabled behind the Cloudflare
  Tunnel).
- **`NODE_ENV`** is `development` by default; set `production` for the deployed
  API. In production the API refuses to start without `TURNSTILE_SECRET`, and it
  allows only the configured origin for CORS (no localhost). Seed and clean
  scripts refuse to run in production.

For GitHub Pages, the public site key is a repository variable named
`TURNSTILE_SITE_KEY`. The build workflow passes it to Astro.

## Deploying

Run the wizard on the NixOS server that runs the API:

```sh
just deploy # or: ./scripts/deploy-wizard.sh
```

It stops on the first failure, and everything before the switch is read-only:

1. preflight (clean `main`, commits to ship, current generation, row counts)
2. `vp check` (format, lint, type-check), `astro check`, and `vp test`
3. a verified online SQLite snapshot in `/var/lib/wishlist/backups`
4. `nix flake update wishlist`, then `nixos-rebuild build` (no restart)
5. `nixos-rebuild switch`, then health, row counts, and the backup timer
6. `git push origin main` and the GitHub Pages workflow

The wizard checks that the wish count never drops. Anything that fails after
the switch restores the snapshot and the previous system generation
(`nixos-rebuild switch --rollback`). It asks before the switch and again before
the push, so the API can be verified while the old site is still live.

## Deploying the API on NixOS

Add the repository as a flake input in `/etc/nixos/flake.nix` and import its
NixOS module. The module builds the API from a locked copy of the repository,
so a checkout or a separate source option is not needed. Do not copy
`nixos/wishlist` into `/etc/nixos`.

In `configuration.nix`, keep the Turnstile secret out of the Nix store with
sops-nix: store it in sops, render it into an environment file owned by the
service user, and point the module's environment file option at it. Then set
the Cloudflare Tunnel ID and credentials file. The module documents every
option in `nixos/wishlist/default.nix`.

The module configures the Cloudflare Tunnel ingress for the API hostname
automatically. Create the public DNS route once with
`cloudflared tunnel route dns`, and do not open the API port in the firewall:
the API is only reachable through the tunnel.

### Backups

The database uses SQLite in WAL mode. Losing it loses every wish. The NixOS
module runs a daily `wishlist-backup` systemd timer that writes a consistent
snapshot to `/var/lib/wishlist/backups` and keeps the newest 14.

For a manual snapshot, for example before a deploy:

```sh
sqlite3 /var/lib/wishlist/wishes.db \
  ".backup '/var/lib/wishlist/wishes-$(date +%F).db'"
```
