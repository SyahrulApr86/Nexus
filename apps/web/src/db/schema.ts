import { relations, sql } from "drizzle-orm";
import {
  boolean,
  check,
  customType,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

/* ------------------------------------------------------------------ */
/* Better Auth core tables                                             */
/* ------------------------------------------------------------------ */

export const user = pgTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").default(false).notNull(),
  image: text("image"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at")
    .defaultNow()
    .$onUpdate(() => new Date())
    .notNull(),
});

export const session = pgTable(
  "session",
  {
    id: text("id").primaryKey(),
    expiresAt: timestamp("expires_at").notNull(),
    token: text("token").notNull().unique(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .$onUpdate(() => new Date())
      .notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (t) => [index("session_user_id_idx").on(t.userId)],
);

export const account = pgTable(
  "account",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at"),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at"),
    scope: text("scope"),
    password: text("password"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (t) => [index("account_user_id_idx").on(t.userId)],
);

export const verification = pgTable(
  "verification",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: timestamp("expires_at").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (t) => [index("verification_identifier_idx").on(t.identifier)],
);

/* ------------------------------------------------------------------ */
/* Vault domain                                                        */
/* ------------------------------------------------------------------ */

const tsvector = customType<{ data: string }>({
  dataType() {
    return "tsvector";
  },
});

/*
 * Generated search columns. They depend on the pg_trgm/unaccent extensions, the nexus_fold()
 * function and the nexus_simple / nexus_english / nexus_indonesian text search configurations,
 * all created by migration 0008.
 */
const SEARCH_VECTOR_SQL = `setweight(to_tsvector('public.nexus_simple'::regconfig, coalesce("name", '')), 'A')
 || setweight(to_tsvector('public.nexus_simple'::regconfig, regexp_replace(coalesce("content", ''), '^(?!#{1,6}[ \\t]).*$', '', 'gn')), 'B')
 || setweight(to_tsvector('public.nexus_simple'::regconfig, replace(regexp_replace(coalesce("content", ''), '#([[:alnum:]_/-]+)|[^#]+|#', ' \\1 ', 'g'), '/', ' ')), 'C')
 || setweight(jsonb_to_tsvector('public.nexus_simple'::regconfig, coalesce("frontmatter", '{}'::jsonb), '["string", "numeric", "boolean"]'::jsonb), 'C')
 || setweight(to_tsvector('public.nexus_simple'::regconfig, coalesce("content", '')), 'D')`;
const SEARCH_STEM_SQL = `setweight(to_tsvector('public.nexus_english'::regconfig, coalesce("name", '')), 'A')
 || setweight(to_tsvector('public.nexus_english'::regconfig, left(coalesce("content", ''), 262144)), 'D')
 || setweight(to_tsvector('public.nexus_indonesian'::regconfig, coalesce("name", '')), 'A')
 || setweight(to_tsvector('public.nexus_indonesian'::regconfig, left(coalesce("content", ''), 262144)), 'D')`;
const SEARCH_FOLD_SQL = `public.nexus_fold(coalesce("name", '') || chr(10) || coalesce("content", ''))`;

/** A vault = one Obsidian-style folder of notes. A user may own many. */
export const vault = pgTable(
  "vault",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: text("owner_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [index("vault_owner_idx").on(t.ownerId)],
);

/** Explicit folders, so empty folders survive (like a real filesystem). */
export const folder = pgTable(
  "folder",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    vaultId: uuid("vault_id")
      .notNull()
      .references(() => vault.id, { onDelete: "cascade" }),
    path: text("path").notNull(), // "Projects/Nexus"
  },
  (t) => [uniqueIndex("folder_vault_path_uq").on(t.vaultId, t.path)],
);

/**
 * A note is a markdown file. `path` is the vault-relative path WITHOUT
 * the .md extension, e.g. "Projects/Nexus/Roadmap". `name` is the last
 * segment and is what [[wikilinks]] resolve against.
 */
export const note = pgTable(
  "note",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    vaultId: uuid("vault_id")
      .notNull()
      .references(() => vault.id, { onDelete: "cascade" }),
    path: text("path").notNull(),
    name: text("name").notNull(),
    content: text("content").notNull().default(""),
    frontmatter: jsonb("frontmatter").$type<Record<string, unknown>>(),
    /*
     * Search columns (migration 0008, see src/lib/search.ts). `search`: accent-folded words with
     * weights: name A, headings B, tags and frontmatter values C, body D. `search_stem`: the same
     * text stemmed in English and Indonesian (body capped so huge notes stay under the tsvector
     * size limit). `search_fold`: lowercased, accent-folded name and body for trigram infix/fuzzy.
     */
    search: tsvector("search").generatedAlwaysAs(sql`${sql.raw(SEARCH_VECTOR_SQL)}`),
    searchStem: tsvector("search_stem").generatedAlwaysAs(sql`${sql.raw(SEARCH_STEM_SQL)}`),
    searchFold: text("search_fold").generatedAlwaysAs(sql`${sql.raw(SEARCH_FOLD_SQL)}`),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (t) => [
    uniqueIndex("note_vault_path_uq").on(t.vaultId, t.path),
    index("note_vault_name_idx").on(t.vaultId, sql`lower(${t.name})`),
    // Search indexes lead with vault_id (btree_gin, migration 0009): a search scans only its vault.
    index("note_vault_search_idx").using("gin", t.vaultId, t.search),
    index("note_vault_search_stem_idx").using("gin", t.vaultId, t.searchStem),
    index("note_vault_search_fold_trgm_idx").using("gin", t.vaultId, sql`${t.searchFold} gin_trgm_ops`),
    index("note_vault_name_fold_trgm_idx").using("gin", t.vaultId, sql`nexus_fold(${t.name}) gin_trgm_ops`),
  ],
);

/** Outgoing [[wikilinks]]. `target` is the normalized link text (lowercased, no alias/heading). */
export const link = pgTable(
  "link",
  {
    sourceId: uuid("source_id")
      .notNull()
      .references(() => note.id, { onDelete: "cascade" }),
    vaultId: uuid("vault_id")
      .notNull()
      .references(() => vault.id, { onDelete: "cascade" }),
    target: text("target").notNull(),
    embed: boolean("embed").notNull().default(false),
  },
  (t) => [
    primaryKey({ columns: [t.sourceId, t.target, t.embed] }),
    index("link_vault_target_idx").on(t.vaultId, t.target),
  ],
);

export const tag = pgTable(
  "tag",
  {
    noteId: uuid("note_id")
      .notNull()
      .references(() => note.id, { onDelete: "cascade" }),
    vaultId: uuid("vault_id")
      .notNull()
      .references(() => vault.id, { onDelete: "cascade" }),
    tag: text("tag").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.noteId, t.tag] }),
    index("tag_vault_tag_idx").on(t.vaultId, t.tag),
  ],
);

/** Why a revision was taken: the write that was about to overwrite the note. */
export const revisionReasons = ["autosave", "rename", "restore", "import"] as const;
export type RevisionReason = (typeof revisionReasons)[number];

/**
 * File recovery: earlier contents of a note, written just before the note
 * was overwritten. Policy and retention live in src/lib/history.ts.
 */
export const noteRevision = pgTable(
  "note_revision",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    noteId: uuid("note_id")
      .notNull()
      .references(() => note.id, { onDelete: "cascade" }),
    vaultId: uuid("vault_id")
      .notNull()
      .references(() => vault.id, { onDelete: "cascade" }),
    content: text("content").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    reason: text("reason", { enum: revisionReasons }).notNull(),
  },
  (t) => [
    // nullsFirst: drizzle defaults to NULLS LAST, which plain `ORDER BY created_at DESC` cannot use.
    index("note_revision_note_created_idx").on(t.noteId, t.createdAt.desc().nullsFirst()),
    // ON DELETE CASCADE from vault (and user, through vault) needs this to avoid a full scan.
    index("note_revision_vault_idx").on(t.vaultId),
    check(
      "note_revision_reason_check",
      sql`${t.reason} in (${sql.raw(revisionReasons.map((r) => `'${r}'`).join(", "))})`,
    ),
  ],
);

/** Bookmarked notes (Obsidian's Bookmarks core plugin, notes only for now), ordered by `position`. */
export const bookmark = pgTable(
  "bookmark",
  {
    vaultId: uuid("vault_id")
      .notNull()
      .references(() => vault.id, { onDelete: "cascade" }),
    noteId: uuid("note_id")
      .notNull()
      .references(() => note.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.vaultId, t.noteId] }),
    // The primary key leads with vault_id; deleting a note cascades by note_id.
    index("bookmark_note_idx").on(t.noteId),
  ],
);

/**
 * A file stored next to the notes (image, PDF, audio, video). `path` is the vault-relative path
 * WITH its extension ("Assets/photo.png"). The bytes live on disk, content-addressed by `sha256`
 * under NEXUS_DATA_DIR (src/lib/attachments/storage.ts), so identical files in one vault share a blob.
 */
export const attachment = pgTable(
  "attachment",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    vaultId: uuid("vault_id")
      .notNull()
      .references(() => vault.id, { onDelete: "cascade" }),
    path: text("path").notNull(),
    mime: text("mime").notNull(),
    size: integer("size").notNull(),
    sha256: text("sha256").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("attachment_vault_path_uq").on(t.vaultId, t.path),
    // Blob reference counting (dedup and garbage collection) looks rows up by content.
    index("attachment_vault_sha_idx").on(t.vaultId, t.sha256),
    check("attachment_size_check", sql`${t.size} >= 0`),
  ],
);

export const vaultRelations = relations(vault, ({ many }) => ({
  notes: many(note),
  folders: many(folder),
  attachments: many(attachment),
}));

export const noteRelations = relations(note, ({ one, many }) => ({
  vault: one(vault, { fields: [note.vaultId], references: [vault.id] }),
  links: many(link),
  tags: many(tag),
}));

export const linkRelations = relations(link, ({ one }) => ({
  source: one(note, { fields: [link.sourceId], references: [note.id] }),
}));

export const tagRelations = relations(tag, ({ one }) => ({
  note: one(note, { fields: [tag.noteId], references: [note.id] }),
}));

/* ------------------------------------------------------------------ */
/* Sharing (vaults-sharing track). Self-contained: only this block.    */
/* ------------------------------------------------------------------ */

/**
 * A public, read-only link to one note. Only sha256(token) is stored, as 64 hex characters: the
 * token itself is shown once, when the link is made. A link stops working when it is revoked, when
 * it expires, or when its note is deleted (cascade). Policy lives in src/lib/shares.ts.
 */
export const share = pgTable(
  "share",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    vaultId: uuid("vault_id")
      .notNull()
      .references(() => vault.id, { onDelete: "cascade" }),
    noteId: uuid("note_id")
      .notNull()
      .references(() => note.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    revokedAt: timestamp("revoked_at"),
    expiresAt: timestamp("expires_at"),
  },
  (t) => [
    uniqueIndex("share_token_hash_uq").on(t.tokenHash),
    index("share_note_idx").on(t.noteId),
    // ON DELETE CASCADE from vault needs this to avoid a full scan.
    index("share_vault_idx").on(t.vaultId),
    check("share_token_hash_check", sql`${t.tokenHash} ~ '^[0-9a-f]{64}$'`),
  ],
);

/* ------------------------------------------------------------------ */
/* Real-time collaboration (collab/ service) — collab-server track     */
/* ------------------------------------------------------------------ */

const bytea = customType<{ data: Uint8Array; driverData: Uint8Array }>({
  dataType() {
    return "bytea";
  },
});

/**
 * The Yjs document of a note (an encoded update holding its whole state), kept so a client that
 * reconnects with its own copy syncs incrementally instead of merging a fresh, unrelated history.
 * `note.content` stays the source of truth: the collab service reconciles the two on load.
 * The migration also adds a trigger that NOTIFYs `nexus_note_content` with the note id whenever
 * note.content changes or a note is deleted, so REST writes reach a live document.
 */
export const noteYdoc = pgTable("note_ydoc", {
  noteId: uuid("note_id")
    .primaryKey()
    .references(() => note.id, { onDelete: "cascade" }),
  state: bytea("state").notNull(),
  updatedAt: timestamp("updated_at")
    .defaultNow()
    .$onUpdate(() => new Date())
    .notNull(),
});

/* ------------------------------------------------------------------ */
/* Personal API tokens (feat/mcp). Self-contained: only this block.    */
/* ------------------------------------------------------------------ */

export const apiTokenScopes = ["read", "write"] as const;
export type ApiTokenScope = (typeof apiTokenScopes)[number];

/**
 * A personal access token for the MCP endpoint (/api/mcp), bound to ONE vault of its owner. Only
 * sha256(token) is stored, as 64 hex characters: the token is shown once, when it is made. `prefix`
 * holds the first characters for recognising a token in the list. A token stops working when it is
 * revoked, when it expires, or when its vault or owner is deleted (cascade). Policy lives in
 * src/lib/api-tokens.ts.
 */
export const apiToken = pgTable(
  "api_token",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    vaultId: uuid("vault_id")
      .notNull()
      .references(() => vault.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    tokenHash: text("token_hash").notNull(),
    prefix: text("prefix").notNull(),
    scope: text("scope", { enum: apiTokenScopes }).notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    lastUsedAt: timestamp("last_used_at"),
    expiresAt: timestamp("expires_at"),
    revokedAt: timestamp("revoked_at"),
  },
  (t) => [
    uniqueIndex("api_token_hash_uq").on(t.tokenHash),
    index("api_token_user_idx").on(t.userId),
    // ON DELETE CASCADE from vault needs this to avoid a full scan.
    index("api_token_vault_idx").on(t.vaultId),
    check("api_token_hash_check", sql`${t.tokenHash} ~ '^[0-9a-f]{64}$'`),
    check(
      "api_token_scope_check",
      sql`${t.scope} in (${sql.raw(apiTokenScopes.map((s) => `'${s}'`).join(", "))})`,
    ),
  ],
);

/* ------------------------------------------------------------------ */
/* In-app assistant (feat/ai-chat). Self-contained: only this block.   */
/* ------------------------------------------------------------------ */

export const aiProviders = ["anthropic", "openai"] as const;
export type AiProvider = (typeof aiProviders)[number];

/**
 * One user's assistant settings, bring-your-own-key: there is no server-wide key. `keyCipher` is
 * the provider API key sealed with AES-256-GCM (src/lib/ai/crypto.ts), bound to the user id; the key
 * itself never leaves the server, only `keyLast4` is shown. Changing the base URL's host clears the
 * key, so a stored key is never sent to a host it was not entered for.
 */
export const aiSetting = pgTable(
  "ai_setting",
  {
    userId: text("user_id")
      .primaryKey()
      .references(() => user.id, { onDelete: "cascade" }),
    provider: text("provider", { enum: aiProviders }).notNull(),
    baseUrl: text("base_url").notNull(),
    model: text("model").notNull().default(""),
    keyCipher: text("key_cipher"),
    keyLast4: text("key_last4"),
    zdr: boolean("zdr").notNull().default(false),
    dailyRequests: integer("daily_requests").notNull().default(200),
    dailyTokens: integer("daily_tokens").notNull().default(2_000_000),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (t) => [
    check("ai_setting_provider_check", sql`${t.provider} in ('anthropic', 'openai')`),
    check("ai_setting_caps_check", sql`${t.dailyRequests} between 1 and 10000 and ${t.dailyTokens} between 1000 and 100000000`),
  ],
);

/** Requests and tokens one user spent on one UTC day, for the daily caps. */
export const aiUsage = pgTable(
  "ai_usage",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    day: text("day").notNull(), // YYYY-MM-DD, UTC
    requests: integer("requests").notNull().default(0),
    tokens: integer("tokens").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.userId, t.day] })],
);

/** A chat with the assistant, owned by one user and about one of their vaults. */
export const aiConversation = pgTable(
  "ai_conversation",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    vaultId: uuid("vault_id")
      .notNull()
      .references(() => vault.id, { onDelete: "cascade" }),
    title: text("title").notNull().default("New chat"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (t) => [
    index("ai_conversation_owner_idx").on(t.userId, t.vaultId, t.updatedAt.desc()),
    // ON DELETE CASCADE from vault needs this to avoid a full scan.
    index("ai_conversation_vault_idx").on(t.vaultId),
  ],
);

export const aiRoles = ["user", "assistant"] as const;

/** One message of a conversation: the user's text, or the assistant's final text for a turn. */
export const aiMessage = pgTable(
  "ai_message",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => aiConversation.id, { onDelete: "cascade" }),
    role: text("role", { enum: aiRoles }).notNull(),
    content: text("content").notNull(),
    /** Tools the assistant used during the turn, for display ({ name, label }[]). */
    tools: jsonb("tools").$type<{ name: string; label: string }[]>(),
    error: text("error"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [
    index("ai_message_conversation_idx").on(t.conversationId, t.createdAt),
    check("ai_message_role_check", sql`${t.role} in ('user', 'assistant')`),
  ],
);

export const aiProposalStatuses = ["pending", "applied", "discarded", "conflict"] as const;
export type AiProposalStatus = (typeof aiProposalStatuses)[number];

/**
 * A change the assistant proposed (create, replace, append or move a note). Nothing is written
 * until the user applies it; applying writes exactly `after` (or the move), and only if the note
 * still has `baseUpdatedAt`, so the change the user reviewed is the change that lands.
 */
export const aiProposal = pgTable(
  "ai_proposal",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => aiConversation.id, { onDelete: "cascade" }),
    messageId: uuid("message_id").references(() => aiMessage.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    vaultId: uuid("vault_id")
      .notNull()
      .references(() => vault.id, { onDelete: "cascade" }),
    tool: text("tool").notNull(),
    noteId: uuid("note_id"),
    path: text("path").notNull(),
    newPath: text("new_path"),
    before: text("before").notNull().default(""),
    after: text("after").notNull().default(""),
    baseUpdatedAt: timestamp("base_updated_at"),
    status: text("status", { enum: aiProposalStatuses }).notNull().default("pending"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [
    index("ai_proposal_conversation_idx").on(t.conversationId),
    index("ai_proposal_message_idx").on(t.messageId),
    index("ai_proposal_vault_idx").on(t.vaultId),
    index("ai_proposal_user_idx").on(t.userId),
    check("ai_proposal_status_check", sql`${t.status} in ('pending', 'applied', 'discarded', 'conflict')`),
  ],
);

/* ------------------------------------------------------------------ */
/* Synced preferences (feat/mobile-screens)                            */
/* ------------------------------------------------------------------ */

/**
 * Preferences that follow a person across devices and apps: daily notes, templates and properties,
 * attachments and the link format. One JSON document per user, shaped and cleaned by
 * @nexus/core/preferences; device-only choices (theme, layout, focus mode) stay on the device.
 */
export const userPreference = pgTable("user_preference", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  data: jsonb("data").notNull().default({}),
  updatedAt: timestamp("updated_at")
    .defaultNow()
    .$onUpdate(() => new Date())
    .notNull(),
});

/* ------------------------------------------------------------------ */
/* OAuth for the MCP endpoint (feat/mcp-oauth)                         */
/* ------------------------------------------------------------------ */

/*
 * Tables of Better Auth's JWT plugin and of @better-auth/mcp (the OAuth 2.1 provider), with the
 * column names and types its schema generator writes for Postgres. Better Auth owns these rows:
 * nothing in the app writes them except revokeOAuthGrant (src/lib/oauth/grants.ts). Field names
 * are the plugin's; do not rename them. src/lib/auth.ts hands them to the Drizzle adapter.
 */

/** Signing keys for OAuth access and ID tokens. `privateKey` is encrypted with BETTER_AUTH_SECRET. */
export const jwks = pgTable("jwks", {
  id: text("id").primaryKey(),
  publicKey: text("public_key").notNull(),
  privateKey: text("private_key").notNull(),
  createdAt: timestamp("created_at").notNull(),
  expiresAt: timestamp("expires_at"),
  alg: text("alg"),
  crv: text("crv"),
});

/** An OAuth client: most are MCP clients that registered themselves (dynamic registration). */
export const oauthClient = pgTable(
  "oauth_client",
  {
    id: text("id").primaryKey(),
    clientId: text("client_id").notNull().unique(),
    clientSecret: text("client_secret"),
    clientDiscoveryId: text("client_discovery_id"),
    disabled: boolean("disabled").default(false),
    skipConsent: boolean("skip_consent"),
    enableEndSession: boolean("enable_end_session"),
    subjectType: text("subject_type"),
    scopes: text("scopes").array(),
    clientCredentialsScopes: text("client_credentials_scopes").array().default([]),
    userId: text("user_id").references(() => user.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at"),
    name: text("name"),
    uri: text("uri"),
    icon: text("icon"),
    contacts: text("contacts").array(),
    tos: text("tos"),
    policy: text("policy"),
    softwareId: text("software_id"),
    softwareVersion: text("software_version"),
    softwareStatement: text("software_statement"),
    redirectUris: text("redirect_uris").array().notNull(),
    postLogoutRedirectUris: text("post_logout_redirect_uris").array(),
    backchannelLogoutUri: text("backchannel_logout_uri"),
    backchannelLogoutSessionRequired: boolean("backchannel_logout_session_required"),
    tokenEndpointAuthMethod: text("token_endpoint_auth_method"),
    applicationType: text("application_type"),
    jwks: text("jwks"),
    jwksUri: text("jwks_uri"),
    grantTypes: text("grant_types").array(),
    responseTypes: text("response_types").array(),
    requirePKCE: boolean("require_pkce"),
    dpopBoundAccessTokens: boolean("dpop_bound_access_tokens").default(false),
    referenceId: text("reference_id"),
    metadata: jsonb("metadata"),
  },
  (t) => [index("oauth_client_user_id_idx").on(t.userId), index("oauth_client_created_at_idx").on(t.createdAt)],
);

/** A protected resource tokens are issued for: here only /api/mcp, seeded at startup. */
export const oauthResource = pgTable("oauth_resource", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull().unique(),
  name: text("name").notNull(),
  accessTokenTtl: integer("access_token_ttl"),
  refreshTokenTtl: integer("refresh_token_ttl"),
  signingAlgorithm: text("signing_algorithm"),
  signingKeyId: text("signing_key_id"),
  allowedScopes: text("allowed_scopes").array(),
  customClaims: jsonb("custom_claims"),
  dpopBoundAccessTokensRequired: boolean("dpop_bound_access_tokens_required").default(false),
  disabled: boolean("disabled").default(false),
  createdAt: timestamp("created_at"),
  updatedAt: timestamp("updated_at"),
  policyVersion: integer("policy_version").default(1),
  metadata: jsonb("metadata"),
});

/** Which clients may ask for which resources. */
export const oauthClientResource = pgTable(
  "oauth_client_resource",
  {
    id: text("id").primaryKey(),
    clientId: text("client_id")
      .notNull()
      .references(() => oauthClient.clientId, { onDelete: "cascade" }),
    resourceId: text("resource_id")
      .notNull()
      .references(() => oauthResource.identifier, { onDelete: "cascade" }),
    metadata: jsonb("metadata"),
    createdAt: timestamp("created_at"),
  },
  (t) => [
    uniqueIndex("oauth_client_resource_client_resource_uq").on(t.clientId, t.resourceId),
    index("oauth_client_resource_resource_idx").on(t.resourceId),
  ],
);

/** Refresh tokens (hashed). Each refresh rotates them. */
export const oauthRefreshToken = pgTable(
  "oauth_refresh_token",
  {
    id: text("id").primaryKey(),
    token: text("token").notNull().unique(),
    clientId: text("client_id")
      .notNull()
      .references(() => oauthClient.clientId, { onDelete: "cascade" }),
    sessionId: text("session_id").references(() => session.id, { onDelete: "set null" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    referenceId: text("reference_id"),
    authorizationCodeId: text("authorization_code_id"),
    resources: text("resources").array(),
    requestedUserInfoClaims: text("requested_user_info_claims").array(),
    expiresAt: timestamp("expires_at"),
    createdAt: timestamp("created_at"),
    revoked: timestamp("revoked"),
    rotatedAt: timestamp("rotated_at"),
    rotationReplayResponse: text("rotation_replay_response"),
    rotationReplayExpiresAt: timestamp("rotation_replay_expires_at"),
    authTime: timestamp("auth_time"),
    confirmation: jsonb("confirmation"),
    scopes: text("scopes").array().notNull(),
  },
  (t) => [
    index("oauth_refresh_token_client_idx").on(t.clientId),
    index("oauth_refresh_token_session_idx").on(t.sessionId),
    index("oauth_refresh_token_user_idx").on(t.userId),
    index("oauth_refresh_token_code_idx").on(t.authorizationCodeId),
  ],
);

/** Opaque access tokens (hashed), issued only when a request names no resource. /api/mcp refuses them. */
export const oauthAccessToken = pgTable(
  "oauth_access_token",
  {
    id: text("id").primaryKey(),
    token: text("token").unique(),
    clientId: text("client_id")
      .notNull()
      .references(() => oauthClient.clientId, { onDelete: "cascade" }),
    sessionId: text("session_id").references(() => session.id, { onDelete: "set null" }),
    userId: text("user_id").references(() => user.id, { onDelete: "cascade" }),
    referenceId: text("reference_id"),
    authorizationCodeId: text("authorization_code_id"),
    resources: text("resources").array(),
    requestedUserInfoClaims: text("requested_user_info_claims").array(),
    refreshId: text("refresh_id").references(() => oauthRefreshToken.id, { onDelete: "cascade" }),
    expiresAt: timestamp("expires_at"),
    createdAt: timestamp("created_at"),
    revoked: timestamp("revoked"),
    confirmation: jsonb("confirmation"),
    scopes: text("scopes").array().notNull(),
  },
  (t) => [
    index("oauth_access_token_client_idx").on(t.clientId),
    index("oauth_access_token_session_idx").on(t.sessionId),
    index("oauth_access_token_user_idx").on(t.userId),
    index("oauth_access_token_code_idx").on(t.authorizationCodeId),
    index("oauth_access_token_refresh_idx").on(t.refreshId),
  ],
);

/** What a user approved for a client (scopes and resources). The vault choice is in oauthVaultGrant. */
export const oauthConsent = pgTable(
  "oauth_consent",
  {
    id: text("id").primaryKey(),
    clientId: text("client_id")
      .notNull()
      .references(() => oauthClient.clientId, { onDelete: "cascade" }),
    userId: text("user_id").references(() => user.id, { onDelete: "cascade" }),
    referenceId: text("reference_id"),
    resources: text("resources").array(),
    requestedUserInfoClaims: text("requested_user_info_claims").array(),
    scopes: text("scopes").array().notNull(),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at"),
  },
  (t) => [index("oauth_consent_client_idx").on(t.clientId), index("oauth_consent_user_idx").on(t.userId)],
);

/** Single-use `private_key_jwt` assertion ids. Unused here (registration refuses that method). */
export const oauthClientAssertion = pgTable("oauth_client_assertion", {
  id: text("id").primaryKey(),
  expiresAt: timestamp("expires_at").notNull(),
});

/**
 * Nexus's half of an OAuth grant: the ONE vault and the access level (`read` or `write`, the same
 * scopes as api_token) a user chose for a client on the consent page. /api/mcp acts on this row,
 * not on the token's scopes: no row, no access, so deleting it (Settings, Connected apps) cuts the
 * client off at once. `grantedAt` moves on every consent; access tokens issued before it are
 * refused, so a token from an earlier grant never reaches a newly chosen vault. Policy lives in
 * src/lib/oauth/grants.ts.
 */
export const oauthVaultGrant = pgTable(
  "oauth_vault_grant",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    clientId: text("client_id")
      .notNull()
      .references(() => oauthClient.clientId, { onDelete: "cascade" }),
    vaultId: uuid("vault_id")
      .notNull()
      .references(() => vault.id, { onDelete: "cascade" }),
    scope: text("scope", { enum: apiTokenScopes }).notNull(),
    /** Host of the redirect URI the consent answered to: a client may register several. */
    redirectHost: text("redirect_host"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    grantedAt: timestamp("granted_at").defaultNow().notNull(),
    lastUsedAt: timestamp("last_used_at"),
  },
  (t) => [
    uniqueIndex("oauth_vault_grant_user_client_uq").on(t.userId, t.clientId),
    index("oauth_vault_grant_client_idx").on(t.clientId),
    index("oauth_vault_grant_vault_idx").on(t.vaultId),
    check(
      "oauth_vault_grant_scope_check",
      sql`${t.scope} in (${sql.raw(apiTokenScopes.map((s) => `'${s}'`).join(", "))})`,
    ),
  ],
);
