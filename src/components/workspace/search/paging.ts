/**
 * Paging for the search view. /api/search answers at most 100 hits per request, so a refresh that
 * must keep several "Load more" pages on screen asks for them 100 at a time.
 */

import type { SearchHit, SearchOptions, SearchResult, SearchSort } from "../api";

export const PAGE = 50;
export const MAX_LIMIT = 100;
/** Requests one collect() may make, so a folder filter that drops everything cannot loop for long. */
const MAX_ROUNDS = 10;

export type SearchFn = (q: string, opts: SearchOptions) => Promise<SearchResult>;

export type Collected = {
  /** The first answer, for suggestion, fuzzy and terms. */
  first: SearchResult;
  /** New hits, deduplicated against `seen` and each other, that pass `keep`. */
  hits: SearchHit[];
  hasMore: boolean;
  /** The engine offset after the last answer: where the next page starts. */
  next: number;
};

/**
 * Hits from `offset` until at least `count` engine hits are fetched, in requests of at most
 * MAX_LIMIT. When `keep` drops every hit so far it goes on (a few more requests at most) while the
 * engine has more, so a folder-scoped search does not show an empty page with "Load more".
 */
export async function collect(
  search: SearchFn,
  query: string,
  opts: { sort: SearchSort; offset?: number; count: number; keep?: (h: SearchHit) => boolean; seen?: ReadonlySet<string> },
): Promise<Collected> {
  const start = opts.offset ?? 0;
  const target = start + Math.max(1, opts.count);
  const seen = new Set(opts.seen);
  const hits: SearchHit[] = [];
  let first: SearchResult | null = null;
  let next = start;
  let hasMore = true;
  for (let round = 0; round < MAX_ROUNDS && hasMore; round++) {
    if (next >= target && hits.length > 0) break;
    const limit = Math.min(MAX_LIMIT, next < target ? target - next : MAX_LIMIT);
    const r = await search(query, { sort: opts.sort, offset: next, limit });
    first ??= r;
    for (const h of r.hits) {
      if (seen.has(h.id) || (opts.keep && !opts.keep(h))) continue;
      seen.add(h.id);
      hits.push(h);
    }
    next += r.hits.length;
    hasMore = r.hasMore && r.hits.length > 0;
  }
  return { first: first!, hits, hasMore, next };
}
