-- Search indexes that lead with vault_id (src/lib/search.ts, candidates()). With the plain GIN
-- indexes of 0008 an infix, phrase or typo lookup re-checked (detoasted) the matching notes of every
-- vault on the server; with vault_id inside the GIN index those lookups skip other vaults' notes.
-- A plain word's lookup, which needs no re-check, can still use these indexes by its word alone.
-- btree_gin (GIN operator classes for uuid and other scalars) is a trusted contrib extension
-- (PostgreSQL 13+), shipped with the official images. Safe to re-run.
CREATE EXTENSION IF NOT EXISTS btree_gin;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "note_vault_search_idx" ON "note" USING gin ("vault_id","search");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "note_vault_search_stem_idx" ON "note" USING gin ("vault_id","search_stem");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "note_vault_search_fold_trgm_idx" ON "note" USING gin ("vault_id","search_fold" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "note_vault_name_fold_trgm_idx" ON "note" USING gin ("vault_id",public.nexus_fold("name") gin_trgm_ops);--> statement-breakpoint
DROP INDEX IF EXISTS "note_search_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "note_search_stem_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "note_search_fold_trgm_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "note_name_fold_trgm_idx";
