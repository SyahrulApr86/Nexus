# @nexus/core

Pure TypeScript shared by the web app (`apps/web`), the collab service and the mobile app. It
has no React, Next.js, DOM or Node dependencies (lint enforces it) and ships as source: Next.js
and Metro compile it, there is no build step.

| Import | Contents |
| --- | --- |
| `@nexus/core/markdown` | code masking, frontmatter split/parse, lossless frontmatter editing, headings, note paths, block ids, `%%comments%%` |
| `@nexus/core/links` | wikilink and tag extraction, `linkKey` |
| `@nexus/core/search-query` | the search query parser (operators, phrases, regex, terms) |
| `@nexus/core/diff` | line and word diff, hunks, rows for diff views |
| `@nexus/core/merge3` | three-way line merge used on save conflicts |
| `@nexus/core/api-types` | API limits, request schemas (zod) and response types |

`pnpm --filter @nexus/core test` runs its unit tests.
