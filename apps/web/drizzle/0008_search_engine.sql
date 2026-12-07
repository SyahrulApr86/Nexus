-- Robust search (src/lib/search.ts). Safe to re-run: every object is created only when missing.
-- pg_trgm and unaccent are trusted contrib extensions (PostgreSQL 13+), shipped with the official images.
CREATE EXTENSION IF NOT EXISTS pg_trgm;--> statement-breakpoint
CREATE EXTENSION IF NOT EXISTS unaccent;--> statement-breakpoint
-- unaccent() is STABLE (it reads a dictionary); these wrappers pin the dictionary so they can be
-- IMMUTABLE and used in generated columns and index expressions.
CREATE OR REPLACE FUNCTION public.nexus_unaccent(text) RETURNS text
  LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT
  AS $$ SELECT public.unaccent('public.unaccent'::regdictionary, $1) $$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.nexus_fold(text) RETURNS text
  LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT
  AS $$ SELECT lower(public.unaccent('public.unaccent'::regdictionary, $1)) $$;--> statement-breakpoint
-- Text search: nexus_simple folds accents only; nexus_english / nexus_indonesian also stem.
-- The stem dictionaries have no stop words, so a query word is never dropped.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_ts_dict WHERE dictname = 'nexus_english_stem') THEN
    CREATE TEXT SEARCH DICTIONARY public.nexus_english_stem (TEMPLATE = snowball, Language = english);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_ts_dict WHERE dictname = 'nexus_indonesian_stem') THEN
    CREATE TEXT SEARCH DICTIONARY public.nexus_indonesian_stem (TEMPLATE = snowball, Language = indonesian);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_ts_config WHERE cfgname = 'nexus_simple') THEN
    CREATE TEXT SEARCH CONFIGURATION public.nexus_simple (COPY = pg_catalog.simple);
    ALTER TEXT SEARCH CONFIGURATION public.nexus_simple
      ALTER MAPPING FOR asciiword, asciihword, hword_asciipart, word, hword, hword_part WITH public.unaccent, pg_catalog.simple;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_ts_config WHERE cfgname = 'nexus_english') THEN
    CREATE TEXT SEARCH CONFIGURATION public.nexus_english (COPY = pg_catalog.simple);
    ALTER TEXT SEARCH CONFIGURATION public.nexus_english
      ALTER MAPPING FOR asciiword, asciihword, hword_asciipart, word, hword, hword_part WITH public.unaccent, public.nexus_english_stem;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_ts_config WHERE cfgname = 'nexus_indonesian') THEN
    CREATE TEXT SEARCH CONFIGURATION public.nexus_indonesian (COPY = pg_catalog.simple);
    ALTER TEXT SEARCH CONFIGURATION public.nexus_indonesian
      ALTER MAPPING FOR asciiword, asciihword, hword_asciipart, word, hword, hword_part WITH public.unaccent, public.nexus_indonesian_stem;
  END IF;
END $$;--> statement-breakpoint
-- Replace the old unweighted vector (dropping it drops note_search_idx too). Existing rows are
-- recomputed by the table rewrite.
DROP INDEX IF EXISTS "note_search_idx";--> statement-breakpoint
ALTER TABLE "note" DROP COLUMN IF EXISTS "search";--> statement-breakpoint
ALTER TABLE "note" ADD COLUMN IF NOT EXISTS "search" "tsvector" GENERATED ALWAYS AS (setweight(to_tsvector('public.nexus_simple'::regconfig, coalesce("name", '')), 'A')
 || setweight(to_tsvector('public.nexus_simple'::regconfig, regexp_replace(coalesce("content", ''), '^(?!#{1,6}[ \t]).*$', '', 'gn')), 'B')
 || setweight(to_tsvector('public.nexus_simple'::regconfig, replace(regexp_replace(coalesce("content", ''), '#([[:alnum:]_/-]+)|[^#]+|#', ' \1 ', 'g'), '/', ' ')), 'C')
 || setweight(jsonb_to_tsvector('public.nexus_simple'::regconfig, coalesce("frontmatter", '{}'::jsonb), '["string", "numeric", "boolean"]'::jsonb), 'C')
 || setweight(to_tsvector('public.nexus_simple'::regconfig, coalesce("content", '')), 'D')) STORED;--> statement-breakpoint
ALTER TABLE "note" ADD COLUMN IF NOT EXISTS "search_stem" "tsvector" GENERATED ALWAYS AS (setweight(to_tsvector('public.nexus_english'::regconfig, coalesce("name", '')), 'A')
 || setweight(to_tsvector('public.nexus_english'::regconfig, left(coalesce("content", ''), 262144)), 'D')
 || setweight(to_tsvector('public.nexus_indonesian'::regconfig, coalesce("name", '')), 'A')
 || setweight(to_tsvector('public.nexus_indonesian'::regconfig, left(coalesce("content", ''), 262144)), 'D')) STORED;--> statement-breakpoint
ALTER TABLE "note" ADD COLUMN IF NOT EXISTS "search_fold" text GENERATED ALWAYS AS (public.nexus_fold(coalesce("name", '') || chr(10) || coalesce("content", ''))) STORED;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "note_search_idx" ON "note" USING gin ("search");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "note_search_stem_idx" ON "note" USING gin ("search_stem");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "note_search_fold_trgm_idx" ON "note" USING gin ("search_fold" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "note_name_fold_trgm_idx" ON "note" USING gin (public.nexus_fold("name") gin_trgm_ops);
