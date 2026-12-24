# Build and deployment

## Test a build locally

After [installing dependencies](../../README.md#run-the-preview), stop the dev server on the port you want to use. Run both commands in `app/` with the same mode.

| Catalogue | Build | Serve locally | Output |
| --- | --- | --- | --- |
| Public | `bun run build` | `bun run preview` | `dist/live` |
| Sample | `bun run build --mode seeded` | `bun run preview --mode seeded` | `dist/seeded` |

Open Home, search for a guide, open its map and go Back. Check an image as well as the text. For account changes, [check a session](../../api/README.md#check-a-session) and reopen a saved draft after a reload.

## Before a hosted beta

The repository's deployment workflows build the original app and API, not the preview under `next/`. The Astro build produces static pages. It does **not** package Vite's [service routes](infrastructure.md). A working preview is not a deployment.

Before switching traffic:

1. Provide the catalogue and asset routes. Keep account cookies out of anonymous requests and account replies out of shared caches.
2. Provide a same-origin account route with origin checks, secure cookies and a hosted identity and mail integration. The local test inbox cannot serve this purpose.
3. Rehearse the [database change](database.md#before-changing-stored-data) on an isolated copy. Verify sign-in, recovery, public links, credits and private drafts with separate accounts.
4. Record the release revision, previous build and rollback owner. Confirm the served revision before announcing the release.

## Rollback

Keep the previous build and routing configuration available. Test that they work with the migrated schema. If they don't, plan how to pause writes, restore the database and reconcile later writes before switching traffic. Reverting a web build alone cannot undo a migration.
