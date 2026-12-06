-- Hand-written (drizzle-kit does not model triggers): tells every app process what changed in a
-- vault, so open workspaces refresh without a reload (src/lib/live/hub.ts, GET /api/vault/events).
-- Changes from any source count: the web app, MCP, imports, another device, the collab service.
--
-- Payload (JSON, never note content; NOTIFY payloads are capped at 8000 bytes, a path at 500
-- characters): {"v": vault id, "e": entity, "o": op, "id": row id, "p": path, "f": old path}.
--   e: note | folder | attachment | bookmark
--   o: insert | update (note content or properties) | move (path or name changed) | delete
--   u: notes only, updated_at in epoch milliseconds (UTC), so a tab can tell its own save's echo
-- NOTIFY is delivered at commit and dropped on rollback, and identical payloads in one
-- transaction are sent once.
CREATE OR REPLACE FUNCTION "nexus_notify_vault_change"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  rec record;
  op text := lower(TG_OP);
  rid uuid;
  rpath text;
  from_path text;
  updated bigint;
BEGIN
  IF TG_OP = 'DELETE' THEN rec := OLD; ELSE rec := NEW; END IF;
  IF TG_TABLE_NAME = 'bookmark' THEN
    rid := rec.note_id;
    rpath := NULL;
  ELSE
    rid := rec.id;
    rpath := rec.path;
  END IF;
  IF TG_TABLE_NAME = 'note' THEN
    updated := round(extract(epoch from rec.updated_at) * 1000);
  END IF;
  -- Nested IFs: a field reference is only evaluated on the tables that have that column.
  IF TG_OP = 'UPDATE' THEN
    IF OLD.path IS DISTINCT FROM NEW.path THEN
      op := 'move';
      from_path := OLD.path;
    ELSIF TG_TABLE_NAME = 'note' THEN
      IF OLD.name IS DISTINCT FROM NEW.name THEN
        op := 'move';
        from_path := OLD.path;
      END IF;
    END IF;
  END IF;
  PERFORM pg_notify('nexus_vault_change', json_strip_nulls(json_build_object(
    'v', rec.vault_id, 'e', TG_TABLE_NAME, 'o', op, 'id', rid, 'p', rpath, 'f', from_path, 'u', updated
  ))::text);
  RETURN NULL;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "note_vault_change_ins_del" AFTER INSERT OR DELETE ON "note"
  FOR EACH ROW EXECUTE FUNCTION "nexus_notify_vault_change"();--> statement-breakpoint
CREATE TRIGGER "note_vault_change_upd" AFTER UPDATE ON "note"
  FOR EACH ROW WHEN (
    OLD."path" IS DISTINCT FROM NEW."path" OR OLD."name" IS DISTINCT FROM NEW."name"
    OR OLD."content" IS DISTINCT FROM NEW."content" OR OLD."frontmatter" IS DISTINCT FROM NEW."frontmatter"
  )
  EXECUTE FUNCTION "nexus_notify_vault_change"();--> statement-breakpoint
CREATE TRIGGER "folder_vault_change" AFTER INSERT OR DELETE OR UPDATE OF "path" ON "folder"
  FOR EACH ROW EXECUTE FUNCTION "nexus_notify_vault_change"();--> statement-breakpoint
CREATE TRIGGER "attachment_vault_change" AFTER INSERT OR DELETE OR UPDATE OF "path" ON "attachment"
  FOR EACH ROW EXECUTE FUNCTION "nexus_notify_vault_change"();--> statement-breakpoint
CREATE TRIGGER "bookmark_vault_change" AFTER INSERT OR DELETE ON "bookmark"
  FOR EACH ROW EXECUTE FUNCTION "nexus_notify_vault_change"();
