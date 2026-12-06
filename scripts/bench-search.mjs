// Search benchmark: seeds a vault of realistic notes into a disposable database, times the real
// search engine (src/lib/search.ts, bundled with esbuild) on representative queries and prints
// p50/p95 per query. With --explain it also prints EXPLAIN ANALYZE for the main query shapes, to
// confirm the vault-leading GIN (tsvector) and trigram indexes are used.
//
//   BENCH_DATABASE_URL=postgres://…/nexus_test_x node scripts/bench-search.mjs [--notes 10000] [--other-notes 20000] [--runs 20] [--explain] [--reseed]
//
// --other-notes also seeds another user's vault of that size (default 20000; 0 for none): a search
// must cost what the searched vault holds, not what every tenant on the server holds.
//
// The database must already be migrated (scripts/migrate.mjs). A database named exactly "nexus"
// (the dev database) is refused. The URL is never printed: it contains the password.
import { build } from "esbuild";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import postgres from "postgres";

const root = fileURLToPath(new URL("..", import.meta.url));
const { values: args } = parseArgs({
  options: {
    notes: { type: "string", default: "10000" },
    "other-notes": { type: "string", default: "20000" },
    runs: { type: "string", default: "20" },
    explain: { type: "boolean", default: false },
    reseed: { type: "boolean", default: false },
  },
});
const NOTES = Math.max(1, Number(args.notes) || 10_000);
const OTHER_NOTES = Math.max(0, Number(args["other-notes"]) || 0);
const RUNS = Math.max(3, Number(args.runs) || 20);

const url = process.env.BENCH_DATABASE_URL ?? process.env.TEST_DATABASE_URL;
if (!url) {
  console.error("Set BENCH_DATABASE_URL (or TEST_DATABASE_URL) to a disposable, migrated database.");
  process.exit(1);
}
let dbName;
try {
  dbName = decodeURIComponent(new URL(url).pathname.slice(1));
} catch {
  console.error("BENCH_DATABASE_URL is not a valid postgres:// URL.");
  process.exit(1);
}
if (!dbName || dbName === "nexus") {
  console.error(`Refusing to seed database "${dbName}": use a disposable test database, not the dev database.`);
  process.exit(1);
}

/* ----------------------------- seed data ----------------------------- */

// Deterministic PRNG (mulberry32) so every run seeds the same vault.
let seed = 0x5eed;
const rand = () => {
  seed |= 0;
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = (a) => a[Math.floor(rand() * a.length)];
const between = (lo, hi) => lo + Math.floor(rand() * (hi - lo + 1));

// Word frequencies follow Zipf's law (s = 1.07) over a 25k-word vocabulary: function words first,
// then real English/Indonesian words, then generated pseudo-words. The words the benchmark queries
// sit at fixed ranks, so "common", "mid" and "rare" mean what they say (rank 30 is in ~40% of notes,
// rank 120 in ~12%, rank 3000 in under 1%).
const FUNCTION_WORDS = `the of and to a in is that for it as with was on be by this are from at or have an they which you were
all we her she there would their will when who him been has more if no out so what up its about into than them can only
yang dan di ini itu dengan untuk dari ke tidak ada akan pada juga saya kami kita mereka atau sudah bisa`.split(/\s+/);
const REAL_WORDS = `time people year way day man thing woman life child world school state family student group country
problem hand part place case week company system program question work government number night point home water room
mother area money story fact month lot right study book eye job word business issue side kind head house service friend
father power hour game line end member law car city community name president team minute idea kid body information back
parent face others level office door health person art war history party result change morning reason research girl guy
moment air teacher force education foot boy age policy process music market sense nation plan college interest death
experience effect use class control care field development role effort rate heart drug show leader light voice wife police
mind price report decision son view relationship town road arm difference value building action model season society tax
director position player record paper space ground form event official matter center couple site project activity star
table need court oil situation cost industry figure street image phone data picture practice piece land product doctor wall
patient worker news test movie north love support technology step baby computer type attention film tree source organization
hair window evidence population site meeting budget review design launch customer feedback release planning notebook bookshelf
booking reading reader running runner runs ran studies studying analysis quarterly weekly daily journal garden recipe travel
invoice kitchen database migration performance latency throughput deployment kubernetes postgres search index trigram
stemming ranking snippet highlight engineer manager strategy marketing finance hiring onboarding draft milk
makan makanan minum minuman jalan perjalanan kerja pekerjaan rapat proyek rencana anggaran laporan penelitian belajar
pelajaran membaca bacaan menulis tulisan rumah keluarga teman kantor pasar harga belanja masak masakan resep sehat
kesehatan olahraga tidur pagi siang sore malam hari minggu bulan tahun penting segera selesai mulai catatan pertemuan
keputusan tugas tujuan hasil masalah solusi pelanggan produk layanan aplikasi sistem jaringan keamanan`.split(/\s+/);
/** Query words pinned to a rank (1-based, counted after the function words). */
const PINNED = { project: 90, meeting: 200, budget: 260, review: 300, customer: 350, launch: 500, release: 520, reading: 700,
  makan: 800, study: 900, notebook: 1200, postgres: 1500, index: 1600, café: 3000, refrigerator: 5000, quarterly: 2500,
  smörgåsbord: 15000, milk: 1000 };
const ACCENT = ["café", "crème", "résumé", "naïve", "façade", "jalapeño", "über", "smörgåsbord", "piñata", "coöperate", "são", "zürich"];
const TAGS = ["work", "work/meetings", "personal", "idea", "todo", "reading", "project/nexus", "project/atlas", "health", "finance", "travel", "recipe"];
const FOLDERS = ["Inbox", "Projects/Nexus", "Projects/Atlas", "Journal/2025", "Journal/2026", "Areas/Health", "Areas/Finance", "Resources/Reading", "Archive", "Meetings"];
const STATUS = ["todo", "in progress", "done", "blocked", "draft"];
const VOCAB_SIZE = 25_000;

function buildVocabulary() {
  const syll = ["ka", "lo", "mi", "ten", "ra", "su", "bel", "dor", "fi", "gan", "hu", "jo", "ver", "pa", "ti", "nus", "re", "sol", "a", "o", "e", "an", "ex", "tra", "qui", "zen"];
  const content = [...new Set(REAL_WORDS.concat(ACCENT))].filter((w) => !(w in PINNED));
  const seen = new Set([...content, ...FUNCTION_WORDS, ...Object.keys(PINNED)]);
  while (content.length < VOCAB_SIZE) {
    let w = "";
    for (let n = between(2, 4); n > 0; n--) w += pick(syll);
    if (!seen.has(w)) {
      seen.add(w);
      content.push(w);
    }
  }
  // Shuffle the real words into the first few thousand ranks, pseudo-words after them.
  const real = content.slice(0, REAL_WORDS.length + ACCENT.length);
  for (let i = real.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [real[i], real[j]] = [real[j], real[i]];
  }
  const ranked = [];
  const pseudo = content.slice(real.length);
  for (let i = 0, r = 0, p = 0; ranked.length < VOCAB_SIZE; i++) {
    // Mostly real words up front, thinning out.
    if (r < real.length && (i < 400 || rand() < 0.15)) ranked.push(real[r++]);
    else ranked.push(pseudo[p++]);
  }
  for (const [w, rank] of Object.entries(PINNED)) ranked.splice(rank - 1, 0, w);
  return [...FUNCTION_WORDS, ...ranked];
}

const VOCAB = buildVocabulary();
const CUMULATIVE = (() => {
  let sum = 0;
  return VOCAB.map((_, i) => (sum += 1 / Math.pow(i + 1, 1.07)));
})();
function zipfWord() {
  const x = rand() * CUMULATIVE[CUMULATIVE.length - 1];
  let lo = 0;
  let hi = CUMULATIVE.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (CUMULATIVE[mid] < x) lo = mid + 1;
    else hi = mid;
  }
  return VOCAB[lo];
}
/** A content word (no function words), for titles and headings. */
function topicWord() {
  let w;
  do w = zipfWord();
  while (FUNCTION_WORDS.includes(w));
  return w;
}

function sentence() {
  const n = between(6, 18);
  const words = [];
  for (let i = 0; i < n; i++) words.push(zipfWord());
  if (rand() < 0.05) words.push(`JIRA-${between(100, 9999)}`);
  const s = words.join(" ");
  return s[0].toUpperCase() + s.slice(1) + ".";
}

function noteContent(i) {
  const fm = { status: pick(STATUS), tags: [pick(TAGS), pick(TAGS)], priority: between(1, 5) };
  if (rand() < 0.3) fm.aliases = [`${topicWord()} ${topicWord()}`];
  const lines = ["---", `status: ${fm.status}`, `tags: [${fm.tags.join(", ")}]`, `priority: ${fm.priority}`];
  if (fm.aliases) lines.push(`aliases:\n  - ${fm.aliases[0]}`);
  lines.push("---", `# ${topicWord()} ${topicWord()} ${i}`, "");
  const sections = between(1, rand() < 0.1 ? 12 : 4);
  for (let s = 0; s < sections; s++) {
    if (s > 0) lines.push("", `## ${topicWord()} ${topicWord()}`, "");
    const paras = between(1, 3);
    for (let p = 0; p < paras; p++) {
      lines.push(Array.from({ length: between(1, 4) }, sentence).join(" "));
      if (rand() < 0.3) lines.push(`#${pick(TAGS)}`);
    }
    if (rand() < 0.4) {
      for (let t = between(1, 4); t > 0; t--) lines.push(`- [${rand() < 0.4 ? "x" : " "}] ${sentence()}`);
    }
    if (rand() < 0.15) lines.push(`See [[${topicWord()} ${topicWord()}]].`);
  }
  return { content: lines.join("\n"), frontmatter: fm };
}

/* ------------------------------- main -------------------------------- */

const client = postgres(url, { max: 4, onnotice: () => {} });
const USER = "bench-search-user";
const OTHER_USER = "bench-search-other";

/** The vault `name` of `user`, filled up to `count` notes (emptied first with --reseed). */
async function seedVault(user, name, count) {
  await client`insert into "user" (id, name, email) values (${user}, ${name}, ${`${user}@example.test`}) on conflict (id) do nothing`;
  let [v] = await client`select id from vault where owner_id = ${user} and name = ${name} limit 1`;
  if (v && args.reseed) {
    await client`delete from vault where id = ${v.id}`;
    v = undefined;
  }
  if (!v) [v] = await client`insert into vault (owner_id, name) values (${user}, ${name}) returning id`;
  const [{ n }] = await client`select count(*)::int as n from note where vault_id = ${v.id}`;
  if (n >= count) {
    console.log(`Vault ${name} already has ${n} notes (pass --reseed to rebuild).`);
    return v.id;
  }
  const started = performance.now();
  const BATCH = 500;
  for (let i = n; i < count; i += BATCH) {
    const rows = [];
    const tagRows = [];
    for (let j = i; j < Math.min(count, i + BATCH); j++) {
      const { content, frontmatter } = noteContent(j);
      const name = `${topicWord()} ${topicWord()} ${j}`;
      const path = `${pick(FOLDERS)}/${name}`;
      const age = between(0, 900) * 86_400_000;
      rows.push({ vault_id: v.id, path, name, content, frontmatter, created_at: new Date(Date.now() - age - 86_400_000), updated_at: new Date(Date.now() - age) });
      for (const t of new Set(frontmatter.tags)) tagRows.push({ path, tag: t });
    }
    const inserted = await client`insert into note ${client(rows, "vault_id", "path", "name", "content", "frontmatter", "created_at", "updated_at")} returning id, path`;
    const ids = new Map(inserted.map((r) => [r.path, r.id]));
    const tags = tagRows.map((t) => ({ note_id: ids.get(t.path), vault_id: v.id, tag: t.tag }));
    if (tags.length) await client`insert into tag ${client(tags, "note_id", "vault_id", "tag")} on conflict do nothing`;
    process.stdout.write(`\rSeeded ${Math.min(count, i + BATCH)}/${count} notes in vault ${name}`);
  }
  await client`analyze note`;
  await client`analyze tag`;
  console.log(`\nSeeded in ${((performance.now() - started) / 1000).toFixed(1)} s.`);
  return v.id;
}

/** Bundles src/lib/search.ts (with src/db and its dependencies) for plain Node, Next-only modules stubbed. */
async function loadEngine() {
  const dir = mkdtempSync(join(tmpdir(), "nexus-bench-"));
  const outfile = join(dir, "search.mjs");
  try {
    await build({
      absWorkingDir: root,
      entryPoints: ["src/lib/search.ts"],
      outfile,
      bundle: true,
      platform: "node",
      format: "esm",
      target: "node24",
      tsconfig: "tsconfig.json",
      plugins: [
        {
          name: "nexus-stubs",
          setup(b) {
            b.onResolve({ filter: /^(server-only|next\/headers|@\/lib\/auth)$/ }, (a) => ({ path: a.path, namespace: "stub" }));
            b.onLoad({ filter: /.*/, namespace: "stub" }, (a) => ({
              contents:
                a.path === "@/lib/auth"
                  ? "export function getAuth() { throw new Error('no auth in the benchmark'); }"
                  : a.path === "next/headers"
                    ? "export async function headers() { throw new Error('no headers in the benchmark'); }"
                    : "",
              loader: "js",
            }));
          },
        },
      ],
      banner: {
        js: "import { createRequire as __nexusCreateRequire } from 'node:module';\nconst require = __nexusCreateRequire(import.meta.url);",
      },
      logLevel: "warning",
    });
    process.env.DATABASE_URL = url; // read lazily by src/db on the first query
    return await import(pathToFileURL(outfile).href);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const ONLY = process.env.BENCH_ONLY;
const QUERIES_ALL = [
  ["common word", "project"],
  ["rare word", "smörgåsbord"],
  ["prefix", "rea"],
  ["two words", "meeting budget"],
  ["phrase", '"quarterly review"'],
  ["accent-folded", "cafe"],
  ["stem en", "studying"],
  ["stem id", "makanan"],
  ["infix", "book"],
  ["typo (fuzzy)", "refrigrator"],
  ["OR + exclude", "launch OR release -draft"],
  ["tag", "tag:work"],
  ["path + word", "path:Projects/Nexus roadmap"],
  ["property", "[status:done]"],
  ["task-todo", "task-todo:milk"],
  ["section", "section:(budget review)"],
  ["content:", "content:customer"],
  ["line:", "line:(postgres index)"],
  ["match-case", "match-case:JIRA"],
  ["regex", "/jira-[0-9]{4}/"],
  ["sort modified", "project", { sort: "modified" }],
  ["page 2", "project", { offset: 50 }],
];
const QUERIES = ONLY ? QUERIES_ALL.filter(([label]) => label === ONLY) : QUERIES_ALL;

function pct(sorted, p) {
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
}

async function bench(engine, vaultId) {
  console.log(`\nQuery timings over ${RUNS} runs (ms):`);
  console.log(`${"query".padEnd(16)} ${"q".padEnd(30)} ${"hits".padStart(5)} ${"p50".padStart(8)} ${"p95".padStart(8)}`);
  const p95s = [];
  for (const [label, q, opts] of QUERIES) {
    let r;
    for (let i = 0; i < 2; i++) r = await engine.search(vaultId, q, opts); // warm-up
    const times = [];
    for (let i = 0; i < RUNS; i++) {
      const t = performance.now();
      r = await engine.search(vaultId, q, opts);
      times.push(performance.now() - t);
    }
    times.sort((a, b) => a - b);
    p95s.push(pct(times, 95));
    const hits = `${r.hits.length}${r.hasMore ? "+" : ""}${r.fuzzy ? "~" : ""}`;
    console.log(`${label.padEnd(16)} ${q.slice(0, 30).padEnd(30)} ${hits.padStart(5)} ${pct(times, 50).toFixed(1).padStart(8)} ${pct(times, 95).toFixed(1).padStart(8)}`);
  }
  p95s.sort((a, b) => a - b);
  console.log(`\nWorst p95: ${p95s[p95s.length - 1].toFixed(1)} ms (target < 300 ms for common queries). "+" more pages, "~" typo fallback.`);
}

/**
 * EXPLAIN ANALYZE of the shapes the engine builds (same predicates, constants inlined), with the
 * same session setting the engine uses (enable_seqscan = off, see src/lib/search.ts).
 */
async function explain(vaultId) {
  const v = vaultId;
  const shapes = [
    ["strict word (GIN note_vault_search_idx)", (tx) => tx`explain (analyze, costs off) select id from note where vault_id = ${v} and search @@ to_tsquery('public.nexus_simple', 'project:*')`],
    ["stem (GIN note_vault_search_stem_idx)", (tx) => tx`explain (analyze, costs off) select id from note where vault_id = ${v} and search_stem @@ (to_tsquery('public.nexus_english', 'studying') || to_tsquery('public.nexus_indonesian', 'studying'))`],
    ["infix (trigram note_vault_search_fold_trgm_idx)", (tx) => tx`explain (analyze, costs off) select id from note where vault_id = ${v} and search_fold like '%' || public.nexus_fold('ookshel') || '%'`],
    ["word candidates as the engine builds them (UNION of the three index arms)", (tx) => tx`explain (analyze, costs off) select id from note where vault_id = ${v} and id in (
        select id from note where search @@ to_tsquery('public.nexus_simple', 'notebook:*')
        union select id from note where search_stem @@ (to_tsquery('public.nexus_english', 'notebook') || to_tsquery('public.nexus_indonesian', 'notebook'))
        union select id from note where vault_id = ${v} and search_fold like '%' || public.nexus_fold('notebook') || '%')`],
    ["file: (trigram note_vault_name_fold_trgm_idx)", (tx) => tx`explain (analyze, costs off) select id from note where vault_id = ${v} and public.nexus_fold(name) like '%' || public.nexus_fold('roadmap') || '%'`],
    ["typo candidates (LIKE on word pieces, trigram index)", (tx) => tx`explain (analyze, costs off) select n.search from note n where n.vault_id = ${v} and n.id in (
        select id from note where vault_id = ${v} and (search_fold like '%' || public.nexus_fold('refri') || '%' or search_fold like '%' || public.nexus_fold('grator') || '%')) limit 40`],
  ];
  for (const [label, q] of shapes) {
    const rows = await client.begin(async (tx) => {
      await tx`set local enable_seqscan = off`;
      return q(tx);
    });
    console.log(`\n-- ${label}`);
    for (const r of rows) console.log(r["QUERY PLAN"]);
  }
}

try {
  const vaultId = await seedVault(USER, "Bench", NOTES);
  if (OTHER_NOTES) await seedVault(OTHER_USER, "Other", OTHER_NOTES);
  const engine = await loadEngine();
  await bench(engine, vaultId);
  if (args.explain) await explain(vaultId);
} finally {
  await client.end();
  // The engine's own pool (src/db) keeps the process alive otherwise.
  setTimeout(() => process.exit(0), 100).unref();
}
