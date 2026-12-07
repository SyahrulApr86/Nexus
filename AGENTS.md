## Repository layout

pnpm workspace. Run `pnpm …` from the repo root; root scripts forward to the web app.

- `apps/web`: the Next.js app, API, collab service (`apps/web/collab`), migrations, tests. Its own
  `AGENTS.md` carries the Next.js rules: read `apps/web/node_modules/next/dist/docs/` before writing
  Next.js code.
- `packages/core` (`@nexus/core`): pure TypeScript shared by web, collab and the mobile app. No React,
  Next.js, DOM or Node APIs (lint enforces it). Put logic both clients need here, not in `apps/web`.
- `deploy/`: production deploy. The Dockerfile at the root builds from the whole workspace.
