set shell := ["bash", "-euo", "pipefail", "-c"]

default:
    @just --list

# Install dependencies
install:
    pnpm install

# Run the Astro site and Hono API together
dev:
    #!/usr/bin/env bash
    set -euo pipefail
    set -m

    pids=()
    cleanup() {
      trap - EXIT INT TERM
      for pid in "${pids[@]}"; do
        kill -- -"$pid" 2>/dev/null || true
      done
      wait 2>/dev/null || true
    }
    trap cleanup EXIT INT TERM

    ASTRO_DEV_BACKGROUND=1 \
      PUBLIC_WISHLIST_API_URL="${PUBLIC_WISHLIST_API_URL:-http://localhost:8788}" \
      pnpm dev &
    pids+=("$!")

    pnpm dev:api &
    pids+=("$!")

    wait -n "${pids[@]}"

# Run only the Astro site
web:
    pnpm dev

# Run only the Hono API from source
api:
    pnpm dev:api

# Format, lint, and type-check with Vite+, then type-check Astro and test
check:
    pnpm exec astro sync
    pnpm exec vp check
    pnpm exec astro check
    pnpm exec vp test

# Format the repository with Vite+
fmt:
    pnpm exec vp fmt --write

# Lint with Vite+
lint:
    pnpm exec vp lint

# Deploy to production: checks, tests, snapshot, build, switch, verify, push
deploy:
    ./scripts/deploy-wizard.sh

# Alias for check
test: check

# Generate a new Drizzle migration after changing server/schema.ts
migrations:
    pnpm exec drizzle-kit generate

# Fill the local development database with demo wishes
seed:
    node --env-file-if-exists=.env --env-file-if-exists=.dev.env scripts/seed-dev.ts

# Remove every wish from the local development database
clean:
    node --env-file-if-exists=.env --env-file-if-exists=.dev.env scripts/clean-dev.ts

# Build the static site and the bundled API artifact
build:
    pnpm build
    pnpm build:api

# Build only the static site
build-web:
    pnpm build

# Build only the API artifact into dist/api
build-api:
    pnpm build:api
