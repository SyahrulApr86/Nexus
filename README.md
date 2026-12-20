> Klasifikasi: **INTERNAL**

# Nexus

Aplikasi catatan markdown di web, mirip Obsidian: `[[wikilink]]`, backlink, tag, graph view, dan daily note. Bisa dipakai dari laptop maupun HP. Setiap catatan tetap berupa markdown murni, dan seluruh vault bisa diekspor ke `.zip` yang langsung terbaca oleh Obsidian.

## Fitur

Antarmuka berbahasa Inggris dengan tata letak Obsidian: ribbon, file explorer dan search di kiri, tab dan split pane di tengah, backlink, outgoing links, tags, dan outline di kanan, serta status bar.

| Area | Fitur |
|---|---|
| Editor | CodeMirror 6, Literata untuk isi catatan, autocomplete `[[` dan `#tag`, autosave, mode baca |
| Link | `[[Note]]`, `[[Note\|alias]]`, `[[Note#heading]]`, `![[embed]]`, Ctrl/Cmd+klik untuk membuka, link yang belum ada dibuat saat diklik |
| Canvas | Buat file `.canvas` sendiri atau pilih **Insert diagram** di catatan. Tab **Cards** menyediakan kartu, koneksi dan bentuk; tab **Drawing** menyediakan alat gambar Excalidraw. Preview `![[Nama.canvas]]` tampil di note; pilih judulnya untuk membuka editor. |
| Rename | Ganti nama atau pindah catatan otomatis memperbarui semua link yang mengarah ke catatan itu |
| Navigasi | File explorer (keyboard: panah, Enter, F2, Delete, Shift+F10), tab dengan riwayat ←/→ per tab, split ke kanan, quick switcher, command palette |
| Panel kanan | Linked mentions (dengan konteks baris), unlinked mentions dengan tombol Link, outgoing links, tags, outline |
| Cari | Full-text search Postgres dengan operator ala Obsidian (lihat [Sintaks pencarian](#sintaks-pencarian)); `#tag` saja di kotak cari menampilkan catatan bertag |
| Graph | Tab graph view (force-directed, zoom, pan, pinch, filter nama atau `#tag`), mode daftar untuk keyboard dan screen reader |
| Lainnya | Daily note, checklist yang bisa diklik di mode baca, `==highlight==`, tema ikut sistem/terang/navy |
| Data | Impor vault Obsidian (`.zip` atau `.md`, termasuk lampiran) dan ekspor `.zip` dari Settings |
| Lampiran | Gambar, PDF, audio, dan video disimpan di disk server (lihat [Lampiran](#lampiran)); API sudah ada, UI tempel/seret menyusul |
| Asisten AI | Chat di panel kanan dengan API key milik sendiri (Anthropic, OpenAI, Command Code, atau API yang kompatibel); bisa mencari dan membaca catatan, perubahan selalu diusulkan dulu sebagai diff (lihat [Chat AI di aplikasi](#chat-ai-di-aplikasi-bring-your-own-key)) |
| Akun | Email + password (Better Auth), skema sudah multi-user dan multi-vault |

### Markdown ala Obsidian di mode baca

- Callout `> [!note]`, `> [!warning]+ Judul`, `> [!faq]- Judul` (bisa dilipat), semua tipe dan alias Obsidian
- Matematika `$inline$` dan `$$blok$$` (KaTeX, `trust` mati); "$5 dan $10" tetap teks
- Diagram Mermaid di blok ```` ```mermaid ```` (dimuat hanya bila dipakai, `securityLevel: strict`, warna ikut tema)
- Diagram PlantUML di blok ```` ```plantuml ```` atau ```` ```puml ```` dirender di perangkat dengan engine resmi PlantUML dan Graphviz/Viz.js, tanpa mengirim isi diagram ke server luar. File dan library eksternal tidak dibaca.
- Tabel Markdown, rumus inline dan blok, serta blok Mermaid dan PlantUML tampil juga di Live Preview; masuk ke blok atau baris rumus untuk mengedit sumber Markdown.
- Embed catatan `![[Catatan]]` dan `![[Catatan#Heading]]` saat berdiri sendiri di satu baris (maksimal 2 tingkat, siklus dicegah)
- Embed canvas `![[Diagram.canvas]]` menampilkan ringkasan kartu dan koneksi; canvas tetap tersimpan sebagai file JSON Canvas tersendiri.
- Gambar di tab Drawing disimpan sebagai data tambahan di file canvas yang sama; kartu dan gambar merupakan dua bidang terpisah. Aplikasi lain yang hanya mendukung JSON Canvas dapat membuka kartunya, tetapi tidak menampilkan gambar tambahan ini. Mobile menampilkan kartu dan bentuk, sementara gambar bebas dibuka di web. Preview gambar merupakan ringkasan dan tidak menampilkan seluruh gaya atau gambar tersemat.
- Komentar `%%…%%` disembunyikan; footnote `[^1]` menggulir di dalam catatan
- Lampiran: `![[foto.png]]`, `![[foto.png|300]]`, `![[foto.png|300x200]]`, `![alt](foto.png)`, `![alt](sub/nama%20file.png)` menjadi `<img loading="lazy">`; audio dan video menjadi pemutar dengan kontrol; PDF menjadi kartu link yang terbuka di tab baru. Target dicari seperti Obsidian: path persis dulu, lalu nama file dengan path terpendek. Lampiran yang tidak ada tampil sebagai label pudar seperti link catatan yang belum ada, tetapi tidak bisa diklik. Gambar dari situs lain `![alt](https://…)` juga tampil (Live Preview, mode baca, dan app mobile), diambil lewat server, bukan oleh browser (lihat [Gambar dari situs lain](#gambar-dari-situs-lain)). Gambar yang gagal diambil jadi link.

### Hotkey

| Aksi | Tombol |
|---|---|
| Quick switcher | `Ctrl/⌘+O` |
| Command palette | `Ctrl/⌘+P` |
| Catatan baru | `Alt+N` |
| Mode baca / edit | `Ctrl/⌘+E` |
| Cari di semua catatan | `Ctrl/⌘+Shift+F` |
| Graph view | `Ctrl/⌘+G` |
| Daily note | `Ctrl/⌘+D` |
| Tab baru / tutup tab | `Alt+T` / `Alt+W` |
| Tab berikut / sebelumnya | `Alt+]` / `Alt+[` |
| Kembali / maju | `Ctrl/⌘+Alt+←` / `Ctrl/⌘+Alt+→` |
| Settings | `Ctrl/⌘+,` |

Browser mengunci `Ctrl+N`, `Ctrl+T`, `Ctrl+W`, dan `Ctrl+Tab`, jadi aksi itu memakai `Alt`.

### Sintaks pencarian

Kotak Search memakai operator ala Obsidian. Huruf besar/kecil dan aksen tidak dibedakan (`cafe` menemukan `café`), termasuk nama operator dan `OR`.

| Sintaks | Arti | Contoh |
|---|---|---|
| `kata kata` | Semua kata harus ada. Satu kata cocok sebagai awalan (`rea` menemukan `reading`), lewat stem Inggris/Indonesia (`running` menemukan `runs`, `makanan` menemukan `makan`), dan mulai 3 huruf juga di dalam kata (`book` menemukan `notebook`), dengan peringkat menurun dalam urutan itu | `rapat anggaran` |
| `"frasa"` | Kata berurutan, kata terakhir sebagai awalan | `"daftar bacaan"` |
| `-kata`, `-"frasa"` | Kecualikan (hanya pencocokan awalan, jadi `-art` tidak membuang `start`); berlaku juga untuk operator dan grup | `rendang -santan`, `-tag:arsip`, `-(a OR b)` |
| `a OR b` | Salah satu cocok. Spasi (AND) mengikat lebih kuat: `a b OR c` berarti `(a b) OR c` | `rendang OR soto` |
| `( … )` | Pengelompokan | `(rendang OR soto) tag:resep` |
| `file:teks` | Nama catatan mengandung teks (tanpa beda aksen) | `file:roadmap`, `file:"rapat mingguan"` |
| `path:teks` | Path catatan mengandung teks | `path:Nexus/Road` |
| `path:Folder/` | Diakhiri `/`: path diawali folder itu (bukan sekadar mengandung) | `path:"Projects/"` |
| `tag:#nama`, `tag:nama`, `#nama` | Catatan punya tag itu atau tag turunannya (`nama/…`) | `tag:project` juga menemukan `#project/nexus` |
| `line:( … )` | Semua term ada di baris yang sama | `line:(campur tepung)`, `line:(mix -flour)` |
| `section:( … )` | Semua term ada di satu bagian heading (dari heading sampai heading berikutnya) | `section:(anggaran review)` |
| `task:teks`, `task-todo:teks`, `task-done:teks` | Baris tugas (`- [ ]`, `- [x]`, juga `*` dan `1.`) yang berisi teks; `task-todo:` saja berarti tugas apa pun yang belum dicentang | `task-todo:susu` |
| `content:teks` | Hanya isi catatan, bukan namanya | `content:roadmap` |
| `match-case:Kata`, `ignore-case:kata` | Peka huruf besar/kecil; `ignore-case:` adalah bawaan | `match-case:JIRA` |
| `[prop]`, `[prop:nilai]` | Frontmatter punya properti itu, atau nilainya mengandung teks; array cocok kalau salah satu elemennya cocok | `[status:done]`, `[status:"in progress"]`, `[tags:(a OR b)]` |
| `/regex/` | Regex POSIX pada isi catatan (tanpa beda huruf besar/kecil kecuali `match-case:/Regex/`), maksimal 100 karakter | `/jira-[0-9]{4}/` |

- Urutan bawaan adalah relevansi: tingkat cocok (awalan, lalu stem, lalu di dalam kata), dihitung per kata lalu diambil yang terburuk (untuk `OR`, cabang terbaik yang benar-benar cocok), jadi `rea runs` menaruh catatan berisi "reading" dan "running" di atas catatan yang hanya cocok lewat "area"; lalu `ts_rank` dengan bobot nama (A) > heading (B) > tag dan nilai properti (C) > isi (D), bonus untuk nama yang persis sama, dan sedikit bonus untuk catatan yang baru diubah. Urutan lain: `modified`, `created`, `name`.
- `GET /api/search?q=…&sort=relevance|modified|created|name&offset=0&limit=50` mengembalikan `{ hits, hasMore, capped, suggestion, fuzzy, terms }`. Tiap hit berisi sampai 3 `snippets` (dan `snippet`, yang pertama) dengan kata yang cocok diapit U+0002 dan U+0003; karakter itu dibuang dari isi catatan sebelum snippet dibuat, jadi penandanya tidak pernah bentrok dengan markdown. `matchCount` adalah perkiraan jumlah kemunculan, `terms` kata positif untuk highlight di klien. `limit` maksimal 100, `offset` maksimal 1000 (lebih dari itu dijawab `400`, bukan dibulatkan ke halaman 1000). `hasMore` hanya `true` kalau halaman berikutnya masih bisa diminta; kalau masih ada hasil tetapi di atas offset 1000, `hasMore` `false` dan `capped` `true` (persempit query). Regex yang bisa cocok dengan teks kosong (misalnya `/x*/`) tetap menyaring, tetapi tidak diberi tanda di snippet dan tidak dihitung di `matchCount`.
- Typo: kalau hasil kosong atau sangat sedikit, kata yang tidak ada di vault dikoreksi ke kata vault yang paling mirip (trigram). Hanya kata positif yang diganti; kata yang sama di nilai operator (`path:`, `tag:`, `file:`, properti) atau di pengecualian tetap. Tanpa hasil sama sekali, hasil dari query yang dikoreksi langsung ditampilkan (`fuzzy: true`); dengan sedikit hasil, koreksinya ditawarkan sebagai `suggestion` ("Did you mean …?"). Langkah ini dibatasi 1,5 detik dan sejumlah catatan kandidat; kalau lewat, tidak ada saran.
- Query kosong atau yang hanya berisi operator (misalnya `tag:resep` atau `-draft`) mengembalikan catatan yang lolos filter, urut path, tanpa snippet.
- Input rusak tidak menghasilkan error: kutip, kurung siku, atau regex yang tidak ditutup berlaku sampai akhir, sedangkan kurung yang tidak seimbang, `-` sendirian, `OR` yang menggantung, dan operator kosong diabaikan. Query dipotong 200 karakter. Untuk mencari kata "or", tulis `"or"`. Regex yang tidak valid atau terlalu panjang dijawab `400`; pencarian yang melewati batas waktu 5 detik (misalnya regex yang lambat) dijawab `503`.
- Setiap kata disaring menjadi huruf (beserta tanda diakritiknya), angka, `_`, dan `-` sebelum masuk `to_tsquery`, jadi karakter seperti `' & | ! : * ( ) \` tidak pernah menjadi sintaks tsquery. Semua nilai dari query (termasuk regex dan nama properti) dikirim sebagai parameter SQL lewat template `sql` Drizzle, wildcard `LIKE` (`%`, `_`, `\`) di-escape, dan setiap query selalu dibatasi `vault_id` milik user.
- Indeks (migrasi `0008` dan `0009`, ekstensi `pg_trgm`, `unaccent`, dan `btree_gin`): `note.search` (tsvector berbobot, konfigurasi `nexus_simple` = simple + unaccent), `note.search_stem` (stem `nexus_english` dan `nexus_indonesian`), `note.search_fold` (nama dan isi, huruf kecil tanpa aksen, trigram untuk pencarian di dalam kata dan typo), dan trigram pada nama yang dilipat untuk `file:`. Keempatnya GIN dengan `vault_id` sebagai kolom pertama. Kandidat dikumpulkan dari indeks dulu (UNION/INTERSECT per term), baru kondisi lengkapnya diuji, jadi kata yang jarang tetap cepat di vault besar. Lookup yang harus dicek ulang per baris (di dalam kata, frasa, `content:`, kandidat typo) dibatasi ke vault di dalam indeks, jadi catatan vault lain tidak ikut dicek; kata biasa dicari lewat indeks tanpa filter vault (tidak perlu cek ulang), karena dengan filter vault planner cenderung memilih "semua catatan vault lalu disaring" untuk kata umum, yang beberapa kali lebih lambat.
- `line:`, `task:`, dan `section:` dijalankan di SQL: isi dipecah per baris atau per bagian heading, lalu tiap bagian diuji dengan `to_tsvector`/`to_tsquery`, tanpa regex dari input user. Kandidat dipersempit indeks GIN dulu; term tanpa kata wajib (misalnya `line:-x` atau `task-todo:` saja) hanya memindai 2000 catatan yang terakhir diubah.
- Benchmark: `BENCH_DATABASE_URL=postgres://…/nexus_test_x node apps/web/scripts/bench-search.mjs [--notes 10000] [--other-notes 20000] [--explain]` mengisi vault 10.000 catatan di database tes (database bernama `nexus` ditolak) ditambah vault milik user lain berisi 20.000 catatan (`--other-notes 0` untuk tanpa), supaya biaya dari tenant lain ikut terukur, lalu mencetak p50/p95 per jenis query dan, dengan `--explain`, rencana `EXPLAIN ANALYZE` untuk memastikan indeks GIN dan trigram terpakai.
- Implementasi: `packages/core/src/search-query.ts` (parser, AST) dan `src/lib/search.ts` (AST ke SQL, peringkat, snippet, typo).

<!-- query-block -->
### Blok query

Blok kode ```` ```query ```` menampilkan hasil yang hidup, di mode baca dan di Live Preview (kursor masuk ke blok, atau tombol **Edit query**, menampilkan sumbernya; panah atas/bawah juga masuk ke blok). Bahasanya kecil dan terdokumentasi di sini, terinspirasi Dataview, bukan Dataview lengkap.

````
```query
TABLE status, due AS "Tenggat", file.mtime
FROM #project and not "Archive"
WHERE status != done and due < today + 14d
SORT due asc
LIMIT 20
```
````

| Bagian | Arti |
|---|---|
| `LIST` | Daftar catatan (link), folder ditampilkan pudar |
| `TABLE a, b AS "Label"` | Tabel: kolom pertama catatan, lalu field yang diminta (maksimal 12) |
| `TASK` | Task (`- [ ]`) dari catatan yang cocok, dikelompokkan per catatan. Mencentang di sini mengubah catatan asalnya |
| `FROM #tag` / `FROM "Folder"` | Tag (termasuk turunan `tag/…`) atau folder (termasuk subfolder); gabungkan dengan `and`, `or`, `not` / `-`, dan `( )` |
| `WHERE field op nilai` | Operator `=`, `!=`, `<`, `>`, `<=`, `>=`, `contains`, dan `field exists`; gabungkan dengan `and`, `or`, `not` / `!`, `( )`. `and` mengikat lebih kuat dari `or` |
| `SORT field asc\|desc, …` | Urutan, maksimal 4 field. Tanpa `SORT`: nama catatan |
| `LIMIT n` | Maksimal 200 catatan (`LIST`/`TABLE`) atau 500 task |

- **Field**: nama properti frontmatter apa pun, `file.name`, `file.path`, `file.folder`, `file.mtime` (terakhir diubah), `file.ctime` (dibuat), `file.tags`. Di `TASK` juga `completed` (`= true`/`= false`) dan `text` (teks task); keduanya hanya boleh digabung dengan field catatan lewat `and` di tingkat teratas.
- **Nilai**: `"teks"` atau `'teks'` (kata tanpa spasi boleh tanpa kutip), angka, `true`/`false`, tanggal `2026-01-31` atau `2026-01-31T09:30`, `today`, `now`, dan geser waktu `today - 7d`, `now + 12h` (`d`, `w`, `h`). Semua waktu UTC.
- **Tipe ikut nilai di kanan**: angka membandingkan sebagai angka, tanggal sebagai tanggal (tanggal tanpa jam dibandingkan per hari), selain itu teks tanpa membedakan huruf besar/kecil. Properti yang nilainya bukan angka/tanggal yang sah dianggap tidak cocok, bukan error. Properti list (`tags: [a, b]`) cocok dengan `=`/`contains` kalau salah satu itemnya sama. Properti yang tidak ada tidak cocok, jadi `not status = done` ikut menampilkan catatan tanpa `status`.
- **Error** tampil di dalam blok dengan baris dan kolomnya (`Line 2, column 7: …`), dan baris sumbernya diberi garis bawah.
- **Dijalankan di server**: `POST /api/query { source, since? }` dengan penjaga yang sama seperti route lain (sesi, `Origin` sama, hanya `application/json`, body maksimal 16 KiB, 240 query per menit per user), selalu dibatasi `vault_id` vault aktif. Query diterjemahkan ke SQL lewat template `sql` Drizzle: setiap nilai, termasuk nama properti (`->> $n::text`), adalah parameter; wildcard `LIKE` di-escape; angka dan tanggal di-cast dengan penjaga `pg_input_is_valid`. Batas waktu 3 detik (`statement_timeout`, dijawab `503`), `TASK` membaca maksimal 500 catatan dan 4 juta karakter teks. Error sintaks dijawab `200` dengan `{ ok: false, error: { message, line, column } }`.
- **Cache dan refresh**: server menyimpan hasil per vault dengan cap vault (jumlah catatan, waktu ubah terbaru, panjang path) dan tanggal hari ini; klien mengirim cap terakhir dan mendapat `{ unchanged: true }` kalau tidak ada yang berubah. Blok mengecek ulang saat tampil, saat jendela kembali fokus, setiap 30 detik selama terlihat, setelah mencentang task, dan (dengan `QueryBridge` terpasang di workspace) setiap kali workspace menyimpan, membuat, mengganti nama, atau menghapus catatan.
- Di halaman tautan publik blok query tetap tampil sebagai kode: hasil tidak pernah dirender di server.
- MCP: tool `query_notes` (scope read) menjalankan bahasa yang sama dan menjawab dengan daftar, tabel markdown, atau task.
- Implementasi: `src/lib/query/` (parser, eksekutor SQL), `src/app/api/query/route.ts`, `src/components/workspace/query/` (elemen `<nexus-query>`, widget Live Preview, `QueryBridge`).
<!-- end query-block -->

## Desain

- Palet pemilik: navy `#02070A`, biru `#0297DE` (link, item aktif, fokus), oranye `#FC734D` (tag, highlight, hasil cari). Semua pasangan teks ≥ 4.5:1.
- Font: Literata (isi catatan), Hanken Grotesk (UI), JetBrains Mono (kode), di-host sendiri oleh `next/font`.
- Catatan proses: `PRODUCT.md` (kebenaran produk), `.impeccable/surfaces/` (kontrak arah per halaman), `.taste-skill/app/direction.json` (gaya app yang dibagikan design-taste).

## Monorepo

Repo ini workspace pnpm:

```
apps/web/          app Next.js, API, service collab (apps/web/collab), migrasi (apps/web/drizzle), tes
packages/core/     @nexus/core: TypeScript murni yang dipakai web, collab, dan app mobile
                   (markdown, link/tag, parser query pencarian, diff, merge tiga arah, tipe API)
deploy/            deploy produksi (CI/CD)
```

Path seperti `src/lib/notes.ts`, `tests/`, `drizzle/`, dan `collab/` di README ini relatif terhadap `apps/web/`, kecuali disebut lain. Perintah `pnpm …` dijalankan dari root repo: script root meneruskannya ke app web (`pnpm --filter @nexus/web …`), sedangkan `typecheck`, `lint`, dan `test:unit` berjalan di semua paket. `.env` tetap satu di root repo, dibaca oleh docker compose dan oleh app web (`apps/web/next.config.ts`).

## Stack

Next.js 16 (App Router, Cache Components) · PostgreSQL 17 · Drizzle ORM · Better Auth · CodeMirror 6 · unified/remark · d3-force · Tailwind CSS 4

## Menjalankan di lokal

Prasyarat: Node 24+, pnpm, Docker.

```bash
cp .env.example .env          # POSTGRES_PASSWORD: openssl rand -hex 32, BETTER_AUTH_SECRET: openssl rand -base64 32
pnpm install
pnpm db:up                    # Postgres di 127.0.0.1:5442
pnpm db:migrate
pnpm dev                      # http://localhost:3000
```

Lampiran di development disimpan di `apps/web/data` (dulu `./data` di root); pindahkan folder lama ke sana atau set `NEXUS_DATA_DIR`.

Pendaftaran tertutup secara default. Untuk membuat akun pertama, set `NEXUS_ALLOW_SIGNUP=true` di `.env`, jalankan ulang `pnpm dev`, buka `/signup`, buat akun, lalu masuk lewat `/login` (pendaftaran tidak langsung membuat sesi). Setelah itu kembalikan ke `false`.

## Deploy (VPS mana pun)

```bash
# .env di server (lihat .env.example):
#   POSTGRES_PASSWORD, APP_DB_PASSWORD   openssl rand -hex 32 (harus aman untuk URL)
#   BETTER_AUTH_SECRET                   openssl rand -base64 32
#   BETTER_AUTH_URL=https://domain-anda  wajib https
docker compose --profile prod up -d --build
```

Compose menjalankan empat service: `db` (Postgres), `migrate` (menerapkan migrasi lalu berhenti), `app` (server Next.js standalone, user non-root, healthcheck, log dirotasi 5 x 10 MB), dan `collab` (kolaborasi real-time, image yang sama, [apps/web/collab/README.md](apps/web/collab/README.md)). Pasang reverse proxy dengan HTTPS di depan keduanya, satu origin:

| Path | Tujuan | Catatan |
|---|---|---|
| `/collab` (dan `/collab/...`) | `127.0.0.1:COLLAB_PORT` (default 3001) | WebSocket: proxy harus meneruskan `Upgrade`/`Connection` |
| semua path lain | `127.0.0.1:APP_PORT` (default 3000) | Termasuk `/.well-known/*`: discovery OAuth untuk klien MCP dilayani app |

Caddy:

```
nexus.example.com {
	handle /collab* {
		reverse_proxy 127.0.0.1:3001
	}
	handle {
		request_body {
			max_size 51MB
		}
		reverse_proxy 127.0.0.1:3000
	}
}
```

Nginx: `location /collab { proxy_pass http://127.0.0.1:3001; proxy_http_version 1.1; proxy_set_header Upgrade $http_upgrade; proxy_set_header Connection "upgrade"; proxy_read_timeout 1h; }` di samping `location / { proxy_pass http://127.0.0.1:3000; }`. Cloudflare Tunnel: dua ingress rule untuk hostname yang sama, `path: ^/collab` ke port collab lebih dulu, lalu catch-all ke port app; WebSocket jalan tanpa setelan tambahan.

Tanpa route `/collab`, editor tetap menyimpan lewat REST (autosave), hanya tanpa kolaborasi live.

Pembaruan live (`GET /api/vault/events`, lihat [Pembaruan live](#pembaruan-live)) adalah Server-Sent Events di port app, jadi tidak perlu route tambahan. Proxy hanya tidak boleh menahan respons: app sudah mengirim `Cache-Control: no-transform` dan `X-Accel-Buffering: no`. Caddy dan Cloudflare (termasuk Tunnel) meneruskan `text/event-stream` langsung tanpa setelan. Nginx menghormati `X-Accel-Buffering: no`; kalau ada `proxy_buffering`/`gzip` yang dipaksa di konfigurasi, matikan untuk `location /api/vault/events` dan beri `proxy_read_timeout` di atas 20 detik (heartbeat). Tanpa stream (proxy yang menahan), workspace jatuh ke polling lambat.

Deploy otomatis dari GitHub Actions ke server produksi: lihat [deploy/README.md](deploy/README.md). Image siap pakai: `NEXUS_IMAGE` dan `NEXUS_MIGRATE_IMAGE` di `.env` (lalu `docker compose --profile prod pull && docker compose --profile prod up -d`); tanpa itu `--build` membangun sendiri.

Kalau pool network Docker di host penuh, atur `NEXUS_SUBNET` di `.env`.

Lampiran disimpan di volume `appdata` (`/data` di container `app`, diatur lewat `NEXUS_DATA_DIR`), terpisah dari database. Backup yang lengkap selalu berisi keduanya, diambil berdekatan:

```bash
docker compose exec -T db pg_dump -U nexus nexus > nexus-$(date +%F).sql
docker compose --profile prod exec -T app tar czf - -C /data . > nexus-data-$(date +%F).tgz
```

Restore: pulihkan database, lalu ekstrak arsip ke volume `appdata` (misalnya `docker compose --profile prod exec -T app tar xzf - -C /data < nexus-data-<tanggal>.tgz`). Database tanpa volume berarti lampiran tampil sebagai file hilang; volume tanpa database tidak berguna (file disimpan dengan nama hash).

Pindah server: ekspor vault (`Ctrl+P` lalu pilih "Ekspor vault", berisi catatan dan lampiran), atau backup di atas, lalu jalankan compose di server baru.

### Keamanan deploy

| Aturan | Alasan |
|---|---|
| Port app hanya di `127.0.0.1` (sudah begitu di `docker-compose.yml`). Jangan ubah ke `0.0.0.0`, dan pastikan `http://<ip-server>:3000` tidak bisa dibuka dari luar. | Kalau Next bisa dicapai langsung, klien bebas mengisi `X-Forwarded-For` sendiri dan lolos dari rate limit login, dan cookie lewat HTTP polos. |
| Reverse proxy **menimpa** `X-Forwarded-For` dengan alamat peer, bukan menambahkannya. Nginx: `proxy_set_header X-Forwarded-For $remote_addr;` (bukan `$proxy_add_x_forwarded_for`). Caddy: biarkan default dan jangan set `trusted_proxies`. | Rate limit Better Auth (sign-in 5 per menit, sign-up 5 per jam per IP) memakai header ini. Kalau ada lebih dari satu proxy, isi `NEXUS_TRUSTED_PROXIES` dengan IP/CIDR proxy itu. |
| Batasi ukuran body di proxy juga. Nginx: `client_max_body_size 51m;` di `location /api/vault/import`, `26m` di `location = /api/attachments`, `12m` di tempat lain. Caddy: `request_body { max_size 51MB }`. | Lapisan kedua. App sendiri menolak body di atas batas (impor 51 MiB, lampiran 26 MiB, catatan 12 MiB, lainnya 16 KiB sampai 512 KiB) sebelum membacanya utuh. |
| `BETTER_AUTH_URL` harus `https://`. App menolak start di production dengan URL `http://` selain localhost. | Better Auth menandai cookie `Secure` hanya kalau URL-nya https. |
| `NEXUS_ALLOW_SIGNUP=false` (default). Nyalakan hanya untuk membuat akun pemilik, lalu matikan lagi dan restart `app`. | Tanpa itu siapa pun di internet bisa membuat akun di server Anda. Saat mati, `/signup` dialihkan ke `/login` dan API sign-up menolak dengan 400. Saat hidup, API sign-up menjawab email yang sudah terdaftar sama persis dengan email baru (200, bentuk body sama, tanpa cookie sesi, password tetap di-hash), jadi tidak bisa dipakai untuk mengecek email mana yang punya akun. |
| App terhubung ke database sebagai `nexus_app` (tanpa superuser, hanya SELECT/INSERT/UPDATE/DELETE). `nexus` hanya dipakai `migrate`. | Celah di app tidak bisa membaca file server atau membuat role lewat Postgres. |

Role `nexus_app` dibuat otomatis oleh skrip init saat volume `pgdata` pertama kali dibuat. Untuk volume yang sudah ada, jalankan sekali (setelah `APP_DB_PASSWORD` diisi di `.env`):

```bash
docker compose up -d db   # memasang skrip init ke container db
docker compose exec -T db sh /docker-entrypoint-initdb.d/10-app-role.sh
docker compose --profile prod up -d --build
```

Header keamanan diset oleh app (`next.config.ts`): `Content-Security-Policy` (tanpa nonce; `script-src 'self' 'unsafe-inline'`, `img-src 'self' data: blob:`, `media-src 'self'`, `frame-ancestors 'none'`, `connect-src 'self'`), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, `Strict-Transport-Security` (production, tanpa `includeSubDomains`), dan `Cache-Control: private, no-store` untuk `/api/*` kecuali `/api/attachments/file` dan `/api/images/remote` (lihat [Lampiran](#lampiran)). Gambar dari domain lain sengaja tidak diizinkan: kalau boleh, sebuah catatan bisa membuat browser pembacanya menghubungi pihak ketiga (bocor IP), jadi app mengambilnya lewat `/api/images/remote`. `X-Powered-By` dimatikan. Proxy tidak perlu menambah header yang sama.

Batas lain di app: catatan maksimal 5 MiB, path 500 karakter dan 32 tingkat folder, vault maksimal 20.000 catatan dan 500 MiB, 1.000 link dan 200 tag terindeks per catatan. Impor `.zip` dibaca sebagai stream dengan batas byte nyata (5 MiB per catatan, 200 MiB per impor, 100.000 entri, 15 detik), satu impor per vault sekaligus, 10 impor per user per jam. Ekspor di-stream per 200 catatan, satu per vault sekaligus, 20 per user per jam. Permintaan yang mengubah data dari origin lain ditolak (cek `Sec-Fetch-Site` dan `Origin`), dan body JSON wajib `Content-Type: application/json`.

### Dependensi

- `pnpm-workspace.yaml` mewajibkan versi berumur minimal 24 jam (`minimumReleaseAge`) dan menolak versi dengan bukti publikasi yang lebih lemah dari versi sebelumnya (`trustPolicy: no-downgrade`). Pengecualian hanya untuk satu `paket@versi` yang sudah ditinjau, di `trustPolicyExclude`.
- `pnpm audit` menjalankan `pnpm audit --prod --audit-level high`. Jalankan sebelum rilis dan setiap minggu; `next`, `react`, `react-dom`, dan `eslint-config-next` dipin persis, jadi patch keamanan hanya masuk lewat update manual.

## Pasang sebagai aplikasi (PWA)

Nexus bisa di-install di HP dan desktop. Manifest ada di `src/app/manifest.ts` (disajikan di `/manifest.webmanifest`): jendela `standalone`, langsung membuka `/vault`, warna navy `#02070a`.

- Chrome/Edge (desktop dan Android): pilih Install dari ikon di address bar atau dari menu browser.
- Safari di iPhone/iPad: Share, lalu Add to Home Screen.

Chrome/Edge hanya menawarkan Install di HTTPS (atau `localhost`). Belum ada service worker, jadi belum ada mode offline: aplikasi yang ter-install tetap butuh koneksi ke server.

Ikon berupa tanda `[[ ]]` dari JetBrains Mono Bold (OFL), biru `#0297DE` di atas navy `#02070A`, dibuat dengan ImageMagick dan dipaskan ke grid piksel di tiap ukuran: `src/app/favicon.ico` (16/32/48), `src/app/icon.png` (512), `src/app/apple-icon.png` (180), `public/icons/` (192, 512, maskable 512).

## Alur kerja git

- Branch integrasi: `develop`. Commit memakai format conventional commits (`feat:`, `fix:`, `docs:`, `chore:`, `design:`).
- Setiap agen yang mengubah file bekerja di worktree dan branch sendiri (`../nexus-worktrees/<nama>`), lalu di-merge ke `develop`.

## Perubahan skema

```bash
# edit src/db/schema.ts
pnpm db:generate   # buat file SQL di drizzle/
pnpm db:migrate
```

## Tes

| Perintah | Cakupan |
|---|---|
| `pnpm test:unit` | `packages/core/tests` (markdown, link, diff, merge, tipe API) dan `tests/unit`: parser dan renderer markdown (termasuk payload XSS dan regresi ReDoS), ekstraksi zip impor (zip bomb, batas entri), pembaca body, cek origin, header keamanan. Tanpa database. |
| `pnpm test:integration` | `tests/integration`: fungsi vault di `src/lib/notes.ts` terhadap Postgres. |
| `pnpm test` | Keduanya. |
| `pnpm test:e2e` | `tests/e2e`: Playwright terhadap build produksi (`next build` + `next start`) dan database `nexus_e2e`. Lihat [Tes end-to-end](#tes-end-to-end). |

Tes integrasi memakai database `nexus_test`, terpisah dari database `nexus` milik `pnpm dev`. Dengan service `db` dari `pnpm db:up` sudah jalan:

```bash
docker compose exec -T db psql -U nexus -c "CREATE DATABASE nexus_test"   # sekali saja
export TEST_DATABASE_URL="postgres://nexus:$(grep ^POSTGRES_PASSWORD= .env | cut -d= -f2-)@127.0.0.1:5442/nexus_test"
DATABASE_URL="$TEST_DATABASE_URL" node apps/web/scripts/migrate.mjs   # dari root repo; ulangi setiap ada migrasi baru di apps/web/drizzle/
pnpm test
```

- `export` hanya berlaku di shell tempat ia dijalankan. Perintah di atas menyusun URL dari `.env` tanpa mencetak password; kalau password memuat `/`, `@`, `:`, `#`, atau `?`, karakter itu harus di-percent-encode di URL.
- Tanpa `TEST_DATABASE_URL`, tes integrasi di-skip dengan pesan. Di CI (variabel `CI` terisi) kondisi yang sama membuat run gagal.
- Database yang namanya tidak mengandung `test` ditolak, karena tes menulis dan menghapus data.
- Setiap file tes membuat user dengan dua vault sendiri, lalu menghapusnya setelah selesai.
- Di checkout baru, jalankan `pnpm --filter @nexus/web exec next typegen` sebelum `pnpm typecheck`. Tipe route seperti `LayoutProps` dibuat oleh Next.

CI (`.github/workflows/ci.yml`) berjalan di setiap push dan pull request: typecheck, ESLint, tes unit (semua paket), tes integrasi terhadap service `postgres:17-alpine` setelah migrasi diterapkan, `next build`, `docker build --target runner`, dan tes end-to-end.

### Tes end-to-end

`tests/e2e` menjalankan alur utama di Chromium lewat Playwright: daftar, masuk, keluar; menulis catatan dan autosave; autocomplete `[[link]]`, backlink, dan rename yang menulis ulang tautan; tag dan pencarian dengan operator; quick switcher dan command palette dengan keyboard; centang tugas di mode baca; template; properti; tempel lampiran; canvas; vault baru dan pindah vault; tautan publik; impor zip Obsidian (`tests/e2e/fixtures/obsidian-vault.zip`) dan ekspor; edit offline lalu sinkron; serta pemeriksaan axe-core (WCAG 2.2 A/AA) di `/`, `/login`, `/vault` dengan catatan terbuka, dan dialog Settings.

```bash
docker compose exec -T db psql -U nexus -c "CREATE DATABASE nexus_e2e"   # opsional: global setup membuatnya kalau belum ada
export E2E_DATABASE_URL="postgres://nexus:$(grep ^POSTGRES_PASSWORD= .env | cut -d= -f2-)@127.0.0.1:5442/nexus_e2e"
pnpm --filter @nexus/web exec playwright install chromium   # sekali per versi Playwright
pnpm test:e2e                            # build produksi, start di port 3104, lalu semua tes
pnpm test:e2e --project=desktop-light    # hanya proyek desktop terang
E2E_SKIP_BUILD=1 pnpm test:e2e auth      # pakai build .next yang ada, hanya tests/e2e/auth.spec.ts
```

- Database yang namanya tidak mengandung `e2e` ditolak sebelum koneksi dibuka, jadi `nexus` dan `nexus_test` tidak pernah tersentuh. Database dibuat dan dimigrasi otomatis.
- Server tes berjalan di `http://localhost:3104` (ubah dengan `E2E_PORT`) dengan `NEXUS_ALLOW_SIGNUP=true`, `BETTER_AUTH_SECRET` acak per run, dan lampiran di direktori sementara (`E2E_DATA_DIR`). Server yang sudah jalan di port itu dipakai ulang di lokal; di CI selalu server baru.
- Setiap tes mendaftarkan user sendiri (`e2e-…@example.test`) dan mengirim alamat `X-Forwarded-For` privat sendiri, sehingga rate limit masuk/daftar tetap aktif tanpa tes saling berebut kuota.
- Proyek: `desktop-light` (1440x900) menjalankan semua alur; `desktop-dark`, `phone-light`, dan `phone-dark` (390x844, sentuh) menjalankan tes bertag `@smoke` (akun, catatan, keyboard, aksesibilitas).
- Pelanggaran axe serius atau kritis menggagalkan tes, kecuali yang tercatat di `KNOWN` dalam `tests/e2e/a11y.spec.ts`; hasil lengkap terlampir di laporan.
- Trace direkam pada retry pertama (`retries: 1` di CI). Laporan HTML: `pnpm --filter @nexus/web exec playwright show-report`. Di CI laporan diunggah sebagai artifact `playwright-report` saat job gagal.

## Struktur

```
apps/web/src/db/schema.ts              skema (auth + vault, folder, note, link, tag, note_revision, bookmark, attachment)
apps/web/src/lib/notes.ts              logika vault: CRUD, indexing link/tag, rename + rewrite link, search, graph, impor/ekspor
apps/web/src/lib/attachments.ts        lampiran: unggah, daftar, hapus, kuota, impor/ekspor (satu transaksi dengan catatan)
apps/web/src/lib/attachments/          deteksi tipe dari magic bytes (sniff.ts), aturan path, penyimpanan blob di disk
apps/web/src/lib/markdown/attachments.ts  lookup lampiran ala Obsidian dan render gambar/audio/video/kartu PDF
apps/web/src/lib/search.ts             pencarian ala Obsidian: AST ke SQL, peringkat, snippet, typo; dipakai /api/search dan MCP
apps/web/src/lib/history.ts            riwayat catatan: kebijakan snapshot, retensi, baca revisi
apps/web/src/lib/bookmarks.ts          bookmark: tambah, hapus, urutkan
apps/web/src/lib/oauth/                OAuth untuk /api/mcp: konfigurasi, discovery, pendaftaran klien, persetujuan, grant, verifikasi token
apps/web/src/lib/markdown/render.ts    markdown ke HTML (sanitized) untuk mode baca
apps/web/src/app/api/*                 REST API (semua query dibatasi ke vault milik user)
apps/web/src/components/workspace/*    UI: editor, file tree, panel, palette, graph
apps/web/collab/                       service kolaborasi real-time (Yjs)
apps/web/tests/unit/                   tes unit app web, tanpa database
apps/web/tests/integration/            tes fungsi vault terhadap Postgres (database nexus_test)
packages/core/src/markdown/            frontmatter (baca dan edit), heading, path catatan, block id, komentar
packages/core/src/links.ts             ekstraksi wikilink dan tag (dipakai server, web, mobile)
packages/core/src/search-query.ts      parser query pencarian (murni, tanpa database)
packages/core/src/diff.ts, merge3.ts   diff baris/kata dan merge tiga arah untuk riwayat dan konflik simpan
packages/core/src/api-types.ts         batas, skema body request (zod), dan tipe respons API
.github/workflows/ci.yml      CI: typecheck, lint, tes, build, image Docker
```

## API riwayat catatan dan bookmark

Backend untuk dua core plugin Obsidian, File recovery dan Bookmarks. UI-nya belum ada. Semua endpoint butuh session login dan hanya membaca atau mengubah vault milik user. Catatan, revisi, atau bookmark dari vault lain dijawab `404`.

### Riwayat catatan

Sebelum isi catatan ditimpa (autosave, impor yang menimpa catatan, rewrite link saat rename, restore), isi lama disimpan sebagai revisi di tabel `note_revision`.

| Aturan | Nilai |
|---|---|
| Jarak antar revisi per catatan | Minimal 5 menit. Restore dan impor selalu menyimpan isi yang ditimpanya. |
| Tidak disimpan | Isi tidak berubah, atau isi lama sama dengan revisi terbaru |
| Retensi | 50 revisi terbaru per catatan. Revisi yang lebih tua dari 30 hari langsung tidak tampil di API dan dihapus dari tabel saat catatan itu menyimpan revisi berikutnya; belum ada job pembersihan berkala. |

| Method | Endpoint | Hasil |
|---|---|---|
| GET | `/api/notes/[id]/history` | `[{ id, createdAt, reason, size, preview }]`, terbaru dulu. `size` dalam byte. `reason`: `autosave`, `rename`, `restore`, atau `import`. |
| GET | `/api/notes/[id]/history/[revisionId]` | `{ id, createdAt, reason, content }` |
| POST | `/api/notes/[id]/history/[revisionId]/restore` | Menulis isi revisi ke catatan lewat `updateContent`, lalu link dan tag di-reindex. Hasil `{ id, updatedAt }`. |

### Bookmark

Satu daftar catatan berurutan per vault, di tabel `bookmark`. Bookmark ikut terhapus saat catatannya dihapus.

| Method | Endpoint | Hasil |
|---|---|---|
| GET | `/api/bookmarks` | `[{ noteId, path, name, position }]`, urut `position` |
| POST | `/api/bookmarks`, body `{ noteId }` | Menambah di akhir daftar. Kalau catatan sudah di-bookmark, bookmark lama dikembalikan tanpa perubahan. |
| DELETE | `/api/bookmarks?noteId=` | Menghapus bookmark. `404` kalau catatan itu tidak di-bookmark. |
| PATCH | `/api/bookmarks`, body `{ order: noteId[] }` | Menomori ulang `position` sesuai `order`. Id yang tidak di-bookmark di vault ini diabaikan. Bookmark yang tidak disebut menyusul dengan urutan lamanya. Hasil daftar baru. |

## API vault dan tautan publik

Backend untuk banyak vault per user dan tautan publik baca-saja ke satu catatan. UI-nya (pemilih vault, dialog bagikan) belum ada.

### Vault aktif

Setiap endpoint vault yang sudah ada (catatan, folder, pencarian, graph, tag, riwayat, bookmark, impor, ekspor, `GET /api/vault`) membaca header `X-Nexus-Vault: <id vault>`. Tanpa header (atau header kosong) dipakai vault default, yaitu vault tertua milik user. Id yang bukan milik user, id yang sudah dihapus, dan id yang formatnya salah dijawab `404` yang sama. Logikanya satu tempat, `requireVault()` di `src/lib/session.ts`.

| Aturan | Nilai |
|---|---|
| Vault per user | Maksimal 20. Nama 1 sampai 100 karakter, tanpa garis miring, unik per user tanpa membedakan huruf besar. |
| Kuota | Per vault seperti sebelumnya (20.000 catatan, 500 MiB), plus total per user setara 5 vault (`assertUserQuota` di `src/lib/vaults.ts`). |
| Hapus vault | Hanya dengan body `{ confirm: "<nama vault persis>" }`. Vault terakhir tidak bisa dihapus. Semua isinya ikut terhapus, termasuk tautan publik. |

| Method | Endpoint | Hasil |
|---|---|---|
| GET | `/api/vaults` | `[{ id, name, createdAt, isDefault, notes }]`, tertua dulu |
| POST | `/api/vaults`, body `{ name }` | `201` dengan vault baru. `409` kalau nama sudah dipakai atau sudah 20 vault. |
| PATCH | `/api/vaults/[id]`, body `{ name }` | Ganti nama. `404` untuk vault user lain. |
| DELETE | `/api/vaults/[id]`, body `{ confirm }` | `400` kalau nama tidak cocok, `409` kalau ini vault terakhir. |

### Tautan publik

Tabel `share`. Token 32 byte acak (base64url) hanya ditampilkan sekali saat dibuat; yang disimpan hanya `sha256(token)`. Tautan berhenti berlaku saat dicabut, saat kedaluwarsa, atau saat catatannya dihapus.

| Method | Endpoint | Hasil |
|---|---|---|
| POST | `/api/notes/[id]/share`, body `{ expiresInDays?: 1..365 \| null }` | `201` dengan `{ id, noteId, createdAt, expiresAt, url }`. `url` hanya muncul di sini. Maksimal 10 tautan aktif per catatan. |
| GET | `/api/notes/[id]/share` | Tautan aktif catatan itu, `[{ id, noteId, createdAt, expiresAt }]`, tanpa token |
| DELETE | `/api/shares/[id]` | Mencabut tautan dari vault mana pun milik user. Idempoten. `404` untuk tautan user lain. |

Halaman publik `/s/<token>` tidak butuh login. Isinya dirender dengan renderer markdown yang sama (sudah disanitasi), lalu `[[wikilink]]` dan embed catatan jadi teks biasa (catatan lain tidak bisa dibuka dan tidak terlihat ada atau tidaknya), `#tag` jadi label tanpa tautan, dan gambar dari situs lain jadi tautan. Halaman ini memakai `noindex`, `Referrer-Policy: no-referrer`, CSP tambahan yang lebih ketat (gambar hanya dari origin ini), dan rate limit 60 tampilan per menit per IP. Token tak dikenal, dicabut, atau kedaluwarsa mendapat halaman "This link is not available" yang sama. Karena Cache Components mengirim shell lebih dulu, status HTTP-nya tetap `200` dengan `noindex`.

## Kolaborasi real-time

Service `collab` (folder `apps/web/collab/`, detail di [apps/web/collab/README.md](apps/web/collab/README.md)) menyinkronkan satu catatan antar-tab dan antar-perangkat secara live dengan Yjs lewat WebSocket di `/collab?note=<id>`. Socket diautentikasi dengan cookie sesi app yang sama, dicek Origin-nya, dan hanya membuka catatan di vault milik pengguna. Perubahan disimpan ke `note.content` 2 detik setelah ketikan terakhir lewat fungsi yang sama dengan `PATCH`, dan tulisan REST ke catatan yang sedang terbuka di-merge ke dokumen live.

Menjalankan di lokal, dua terminal:

```bash
pnpm dev                      # app di :3000
pnpm collab:dev               # service di 127.0.0.1:3001 (COLLAB_PORT), baca .env lalu .env.local
```

Isi `NEXT_PUBLIC_COLLAB_URL=ws://localhost:3001` di `.env.local` lalu restart `pnpm dev` (variabel `NEXT_PUBLIC_*` dibaca saat build). Pakai host yang sama dengan app (`localhost`, bukan `127.0.0.1`), karena cookie sesi terikat host. Di produksi dengan reverse proxy satu domain variabel ini dikosongkan: editor memakai `wss://<domain>/collab`.

Di produksi compose menjalankan service `collab` dari image yang sama dengan `app`. Arahkan `/collab` di reverse proxy ke `127.0.0.1:COLLAB_PORT` (default 3001) dengan header `Upgrade`; contoh Caddy dan Nginx ada di apps/web/collab/README.md.

### Pembaruan live

Perubahan yang dibuat di luar tab ini, misalnya oleh agen AI lewat MCP, tab atau perangkat lain, impor, atau service collab, langsung muncul di workspace yang terbuka tanpa reload: file tree, folder, lampiran, bookmark, tag, backlinks, hasil pencarian, dan catatan yang sedang terbuka.

- **Sumber.** Trigger di `note`, `folder`, `attachment`, dan `bookmark` (`drizzle/0011_live_vault_change.sql`) mengirim `NOTIFY nexus_vault_change` saat commit dengan payload kecil: vault, entitas, operasi (`insert`, `update`, `move`, `delete`), id, path, path lama, dan `updated_at` catatan. Isi catatan tidak pernah ikut. Update yang tidak mengubah apa pun yang tampil (misalnya hanya `updated_at`) tidak mengirim apa-apa.
- **Server.** Satu `LISTEN` per proses app (`src/lib/live/hub.ts`, koneksi khusus postgres.js yang tersambung ulang sendiri dengan backoff). Perubahan dikumpulkan per vault selama 100 ms lalu dikirim hanya ke stream vault itu. Lebih dari 200 perubahan dalam satu jendela (impor besar) dikirim sebagai satu `resync`. Setelah koneksi `LISTEN` putus dan tersambung lagi, semua stream menerima `resync` karena notifikasi selama putus hilang.
- **Stream.** `GET /api/vault/events?vault=<id>`: cookie sesi wajib (token MCP bukan sesi, jadi 401), vault harus milik pengguna (404 kalau bukan), cek same-origin seperti route lain. Event `ready`, `changes`, `resync`, dan `limit` (lebih dari 12 stream per pengguna per proses). Heartbeat tiap 20 detik; stream ditutup setelah 15 menit dan browser menyambung ulang, jadi sesi yang dicabut berhenti menerima event paling lama 15 menit kemudian.
- **Browser.** Satu `EventSource` per tab (`src/components/workspace/live/`). Perubahan digabung (150 ms, paling sering sekali per detik) jadi satu refresh yang hanya mengambil yang terdampak. Echo dari simpanan tab itu sendiri dikenali dari `updated_at` yang sama dan dilewati. Catatan terbuka tanpa ketikan yang belum tersimpan langsung diganti dengan versi server. Kalau ada ketikan yang belum tersimpan, ketikan itu dipertahankan dan simpan dikirim saat itu juga, sehingga alur 409 (Keep mine / Load theirs) langsung bertanya. Catatan yang dihapus di tempat lain hilang dari tree dan tab-nya menulis bahwa catatan itu sudah tidak ada. Catatan yang terbuka di mode collab sudah mendapat perubahan lewat service collab.
- **Putus dan tersembunyi.** Setelah stream putus, tab kembali online, atau tersembunyi lebih dari 5 menit (stream ditutup supaya hemat baterai), sambungan berikutnya melakukan satu refresh penuh, bukan memutar ulang event. Stream yang terus gagal disambung ulang dengan backoff sampai 60 detik, dan setelah tiga kegagalan workspace juga melakukan polling refresh penuh (30 sampai 120 detik) sampai stream jalan lagi.

### Di editor

- **Mode live.** Saat catatan dibuka di mode edit dan service menjawab, CodeMirror diikat ke `doc.getText("content")` dengan `yCollab` (`src/components/workspace/collab/`). Selama socket terbuka store tidak mengirim `PATCH` konten untuk catatan itu (server yang menyimpan), dan status bar menulis "Synced" (server belum mengirim tanda terima simpan, jadi tidak ada "Saved" per ketikan). Rename dan hapus tetap lewat REST. Undo memakai `Y.UndoManager`, jadi hanya membatalkan ketikan sendiri.
- **Fallback REST.** Tanpa service (tidak dikonfigurasi, gagal, offline) editor memakai autosave REST yang sama seperti sebelumnya, termasuk alur konflik 409 dan outbox offline. Saat socket putus, editor mengambil ulang salinan server lalu me-merge tiga arah dari teks terakhir yang dikonfirmasi service (frame terakhir yang diterima), karena socket yang macet atau half-open bisa melewatkan ketikan orang lain yang sudah disimpan service. Kalau editor tidak mengetik apa-apa sejak itu, salinan server dipakai dan tidak ada `PATCH`. Kalau perubahan kedua pihak di bagian berbeda, hasil merge disimpan dengan `baseUpdatedAt` salinan itu. Kalau bertumpuk, `baseUpdatedAt` lama dipertahankan sehingga simpan menjawab 409 dan alur Keep mine / Load theirs yang ada berjalan. Saat tersambung lagi, editor mulai dari `Y.Doc` baru; ketikan lokal yang belum tersimpan diterapkan sebagai selisih ke dokumen live, jadi teks tidak hilang dan tidak tergandakan. Tanpa `NEXT_PUBLIC_COLLAB_URL`, origin yang sama dicoba sekali; kalau tidak ada yang menjawab, dicoba lagi lima menit kemudian.
- **Kode penutupan.** 4401: berhenti reconnect sampai jendela difokuskan lagi, dan simpan REST menampilkan alur "signed out" yang ada. 4404: berhenti, simpan REST menampilkan alur catatan terhapus ("Save as new note"). 4413/1009: berhenti untuk catatan itu dengan pesan, simpan lewat REST. Kode lain: REST sementara, reconnect dengan backoff 1 sampai 30 detik.
- **Presence.** Kursor dan seleksi orang lain diberi nama, garis kursor 1px dan label kecil dengan warna token `--collab-1..6` (biru, cyan, hijau, ungu, oranye, kuning; merah dipakai untuk error). Kepala view menampilkan inisial dan "2 people here" dengan satu nama aksesibel. Di ponsel kepala view disembunyikan, kursor tetap terlihat.
- **Offline.** `y-indexeddb` tidak dipakai: ketikan offline masuk outbox REST yang sudah ada, dan dokumen Yjs lokal yang disimpan lalu diputar ulang saat reconnect akan menggandakan teks yang juga sudah tersimpan lewat REST. Dokumen live hanya ada di memori dan ditutup saat sign-out (`clearOfflineData`).
- **CSP.** `connect-src 'self'` sudah mencakup `ws:`/`wss:` origin yang sama. Kalau `NEXT_PUBLIC_COLLAB_URL` menunjuk origin lain, origin itu ditambahkan (di produksi hanya `wss://`). Dev tetap mengizinkan `ws:`/`wss:` untuk HMR.

## Lampiran

Gambar, PDF, audio, dan video per vault. Metadata di tabel `attachment` (`path` unik per vault, lengkap dengan ekstensi; `mime`; `size`; `sha256`), isi file di disk:

```
<NEXUS_DATA_DIR>/attachments/<vaultId>/<sha256>
```

`NEXUS_DATA_DIR` default `./data` saat development (sudah di `.gitignore`) dan `/data` di image Docker (volume `appdata`, dapat ditulis user non-root `nexus`). File disimpan berdasarkan hash, jadi file yang sama di satu vault hanya disimpan sekali; penulisan atomik (file sementara, `fsync`, lalu `rename`). Blob dihapus saat baris terakhir yang memakainya dihapus.

| Aturan | Nilai |
|---|---|
| Tipe yang diterima | Ditentukan dari magic bytes, bukan dari nama atau `Content-Type` klien: png, jpeg, gif, webp, avif, svg, pdf, mp3, m4a, ogg, wav, mp4, webm. Ekstensi harus cocok dengan isi, jadi HTML yang dinamai `.png` ditolak (`415`). |
| SVG | Diterima, tetapi selalu dikirim sebagai unduhan (`Content-Disposition: attachment`). Di mode baca tampil lewat `<img>`, yang tidak pernah menjalankan script. |
| Ukuran | 25 MiB per file, 1 GiB per vault (dihitung di SQL, blob yang sama dihitung sekali), 20.000 lampiran per vault, 120 unggahan per user per menit |
| Path | Aturan yang sama dengan catatan (500 karakter, 32 tingkat, tanpa segmen `.`/`..`), ekstensi tetap. Nama yang sudah dipakai menjadi `foto 1.png`, `foto 2.png`. Mengunggah isi yang sama ke path yang sama mengembalikan lampiran yang sudah ada. |

| Method | Endpoint | Hasil |
|---|---|---|
| POST | `/api/attachments`, multipart: `file` (tepat satu) dan `folder` (opsional) | `201 { id, path, mime, size }`. Editor lalu menyisipkan `![[<path>]]`. |
| GET | `/api/attachments?after=<path>&limit=<1..500>` | `{ items: [{ id, path, mime, size, sha256, createdAt }], next }`, urut path. `next` adalah `after` untuk halaman berikutnya, `null` di halaman terakhir. |
| GET | `/api/attachments/file?path=<path>&v=<16 hex pertama sha256>` | Isi file dengan `Content-Type` tersimpan, `X-Content-Type-Options: nosniff`, `Content-Security-Policy: sandbox`, `Content-Disposition` inline (gambar, PDF, audio, video) atau attachment (SVG), `ETag` berupa sha256, dukungan `Range` (206/416) untuk seek audio dan video. Dengan `v` yang cocok: `Cache-Control: private, max-age=31536000, immutable`; tanpa itu `private, no-cache` (revalidasi, `304`). |
| DELETE | `/api/attachments?path=<path>` | Menghapus lampiran. `404` kalau tidak ada. |
| PATCH | `/api/attachments`, JSON `{ path, newPath }` | Rename atau pindah. Ekstensi tetap: nama baru tanpa ekstensi mendapat ekstensi lama, ekstensi lain ditolak (`400`). `404` kalau file tidak ada, `409` kalau `newPath` sudah dipakai. Semua link ke file itu (`![[x]]`, `![[x\|300]]`, `[[x#page=2\|alias]]`, `![](x)`, `[](<x>)`, bentuk ter-encode, kartu gambar di canvas) diperbarui dalam satu transaksi, dengan revisi `rename` di setiap catatan yang berubah. Hasil `{ path, updatedLinks }`. |
| POST | `/api/attachments/import-url`, JSON `{ url, folder? }` | Server mengunduh gambar dari link web ke vault (dipakai saat paste halaman web dan "Download as attachment"). Lihat aturan di bawah. `201 { id, path, mime, size }`. |

Pindah folder (`PATCH /api/folders`) ikut memindahkan lampiran di dalamnya dan memperbarui link ke lampiran itu, dalam transaksi yang sama dengan catatannya. Hasilnya `{ moved, attachments, updatedLinks }`.

`import-url` menjalankan request dari server atas nama pengguna, jadi dijaga dari SSRF (`src/lib/attachments/remote.ts`):

| Aturan | Nilai |
|---|---|
| Skema dan port | Hanya `http:`/`https:` di port bawaan (80, 443), tanpa user/password di URL. |
| Alamat | Host di-resolve oleh server dan **setiap** alamat dicek. Ditolak (`403`): loopback, privat (10/8, 172.16/12, 192.168/16, fc00::/7), link-local (169.254/16 termasuk metadata cloud, fe80::/10), CGNAT 100.64/10, 0/8, multicast, reserved, dokumentasi, serta bentuk IPv6 yang membungkus IPv4 (`::ffff:0:0/96`, NAT64, 6to4, Teredo). Pengecekan ada di fungsi `lookup` socket itu sendiri, jadi jawaban DNS tidak bisa berubah antara cek dan koneksi (DNS rebinding). Host berupa IP literal (termasuk `2130706433`, `0x7f.1`) dicek sama. |
| Redirect | Maksimal 3, setiap tujuan dicek ulang dengan aturan yang sama. |
| Batas | 15 detik untuk seluruh unduhan, 25 MiB dibaca bertahap lalu diputus, 30 impor per user per menit (plus batas unggah 120/menit). |
| Isi | Hanya gambar (png, jpeg, gif, webp, avif, svg), ditentukan dari magic bytes, bukan `Content-Type`. Nama file dari segmen terakhir URL dengan ekstensi yang sesuai isinya. |

### Paste di editor

- **Gambar atau file** (screenshot, "Copy image", drag dari perangkat): diunggah ke folder lampiran, lalu embed disisipkan.
- **HTML kaya** (halaman web, Google Docs, Notion, Word): diubah jadi Markdown dengan [Turndown](https://github.com/mixmark-io/turndown) 7.2.5 (MIT) dan aturan GFM dari `@joplin/turndown-plugin-gfm` 1.0.71 (MIT, provenance npm), versi dipin persis: heading, tebal/miring (termasuk span bergaya dari Google Docs), link, list bertingkat, task list, tabel, blok kode dengan bahasanya, kutipan, garis. HTML diurai di dokumen inert (tidak ada script yang jalan, tidak ada gambar yang dimuat); script, style, frame, form, dan link selain `http(s):`/`mailto:`/`#` dibuang. Converter dimuat saat paste pertama, bukan di bundle awal editor.
- **Gambar di HTML itu**: `data:` diunggah langsung, gambar web diunduh lewat `import-url`, masing-masing di posisi aslinya (maksimal 20 per paste). Yang gagal tetap jadi link Markdown ke sumbernya.
- **Link gambar polos** (`https://…/foo.png`): di-paste sebagai teks, lalu toast menawarkan "Download as attachment".
- **Ctrl/Cmd+Shift+V** selalu paste teks polos, begitu juga di dalam blok kode dan frontmatter. HTML dari editor kode (VS Code dan sejenisnya) dianggap teks polos.

Settings → Files and links → **Link format**: wikilink `![[Attachments/foto.png]]` (default) atau Markdown `![foto](Attachments/foto.png)` (path di-encode per segmen), dipakai oleh paste, drop, unggah, impor dari link, dan "Copy embed link". Ukuran gambar `![[foto.png|300]]`, `![[foto.png|300x200]]`, dan `![alt|300](foto.png)` berlaku di Live Preview, mode baca, dan halaman share.

Di file explorer, lampiran bisa di-rename (menu atau F2), dipindah lewat "Move to…" atau drag ke folder; tab yang membuka file itu ikut pindah, dan editor yang terbuka menerima link baru (catatan live lewat layanan collab).

Impor `.zip` ikut membawa lampiran dengan aturan yang sama (lampiran di atas 25 MiB dilewati dan dilaporkan di `skipped`), dihitung ke batas 200 MiB per impor, dan ditulis dalam satu transaksi dengan catatan. Dry run (`?dryRun=1`) melaporkan path lampiran yang akan ditimpa di `conflicts` (dengan ekstensi) dan di `attachmentConflicts`. Ekspor menyertakan lampiran di path aslinya.

Renderer tidak pernah mengakses database: pemanggil memberikan lookup (`createAttachmentLookup` dari `src/lib/markdown/attachments.ts`, diisi dari `GET /api/attachments`) sebagai argumen ketiga `renderMarkdown`.

### Gambar dari situs lain

`![alt](https://situs/gambar.jpg)` di catatan ditampilkan lewat `GET /api/images/remote?url=<url>`: server yang mengunduh gambarnya, jadi browser pembaca tidak pernah menghubungi situs itu dan CSP tetap `img-src 'self'`.

- Hanya untuk user yang login, 300 permintaan per user per menit, 6 unduhan bersamaan per user.
- Penjaga yang sama dengan impor dari link (SSRF, redirect, batas waktu), maksimal 10 MiB, dan hanya isi yang memang gambar (dilihat dari magic bytes). SVG tidak pernah ditampilkan inline di URL-nya sendiri.
- Hasil disimpan di memori per user (24 jam, total 64 MiB), kegagalan 1 menit; browser menyimpan salinannya 7 hari. Gambar tidak masuk vault: kalau situs asalnya mati, gambar berubah jadi link. Untuk menyimpannya, pakai "Download as attachment".
- Gambar yang gagal tampil sebagai link di mode baca dan sebagai teks sumber di Live Preview. Di baris kursor, gambar hanya tampil kalau sudah pernah termuat, supaya URL yang sedang diketik tidak diunduh di setiap ketikan.
- Halaman share dan chat asisten tetap menampilkan link.
- **Risiko yang diterima:** gambar dimuat otomatis tanpa izin per situs. Catatan yang ditulis pihak lain (misalnya AI lewat MCP yang terkena prompt injection) bisa menaruh data di URL gambar, dan data itu sampai ke situs tersebut saat catatan dibuka.

## Chat AI di aplikasi (bring your own key)

Panel **Assistant** di sidebar kanan (atau command palette: "Ask the assistant") adalah chat dengan model AI tentang isi vault aktif. Tidak ada key bawaan server: setiap akun memasukkan API key-nya sendiri di **Settings → AI chat**, dan pemakaian ditagih ke akun provider pemilik key itu. Tanpa key, panel hanya menampilkan ajakan ke Settings.

### Provider

| Preset | Format | Base URL |
|---|---|---|
| Anthropic | Anthropic Messages | `https://api.anthropic.com` |
| Command Code (Anthropic API) | Anthropic Messages | `https://api.commandcode.ai/provider` (SDK menambahkan `/v1/messages`) |
| Command Code (OpenAI API) | OpenAI Chat Completions | `https://api.commandcode.ai/provider/v1` |
| OpenAI | OpenAI Chat Completions | `https://api.openai.com/v1` |

Format dan base URL juga bisa diisi bebas untuk API lain yang kompatibel. "Test connection" memanggil daftar model provider (`GET /v1/models` atau `/models`) dengan key yang diisi, lalu model bisa dipilih dari daftar itu atau diketik. Pemanggilan memakai SDK resmi (`@anthropic-ai/sdk`, `openai`, versi dipin persis) dengan key yang diberikan eksplisit: variabel lingkungan seperti `ANTHROPIC_API_KEY` atau file kredensial di server tidak pernah dibaca. Untuk model Anthropic, request tidak mengirim `temperature`/`top_p` dan tidak memaksa `tool_choice`.

**Zero data retention.** Opsi ini mengirim header `x-cmd-zdr: 1`. Command Code lalu hanya merutekan ke upstream yang tidak menyimpan prompt maupun jawaban, atau menolak request (`422`) bila tidak ada. Provider lain mengabaikan header ini. Default menyala untuk base URL Command Code.

### Key dan keamanan

- **Penyimpanan:** key disegel dengan AES-256-GCM (IV acak per segel, user id sebagai AAD sehingga salinan ke baris user lain tidak bisa dibuka). Kunci 256-bit diturunkan dengan HKDF-SHA256 dari `NEXUS_ENCRYPTION_KEY`, atau dari `BETTER_AUTH_SECRET` bila kosong, dengan label khusus. Key tidak pernah dikirim balik ke browser: yang tampil hanya "••••" dan 4 karakter terakhir. Key bisa dihapus kapan saja.
- **Rotasi:** mengganti secret membuat semua key tersimpan tidak terbaca. App memperlakukannya sebagai key hilang ("masukkan lagi"), tanpa error lain.
- **Key mengikuti host:** mengganti base URL ke host lain menghapus key tersimpan, jadi key tidak pernah terkirim ke host yang bukan tujuannya.
- **SSRF:** base URL harus `https://` di port standar, tanpa user/password, query, atau fragment. Setiap request ke provider memakai penjaga yang sama dengan impor gambar dari link (`src/lib/attachments/remote.ts`): host di-resolve oleh app, setiap alamat dicek (loopback, privat, link-local, CGNAT, metadata cloud, bentuk IPv4-mapped/NAT64/6to4/Teredo), dan socket hanya tersambung ke alamat yang sudah dicek. Redirect tidak diikuti. `http://localhost` dengan port bebas hanya diizinkan saat development atau dengan `NEXUS_AI_ALLOW_LOCAL=1` (dipakai tes e2e).
- **Log:** tidak ada yang berisi key atau isi catatan. Pesan error provider ditampilkan sebagai teks tetap per status (401 key ditolak, 402/429 kredit habis, 429 dibatasi, 404 model/alamat, 5xx), dan key disensor bila sempat muncul di detail provider.

### Yang dikirim ke provider

Untuk setiap giliran chat: system prompt, sampai 24 pesan terakhir percakapan (maksimal 60.000 karakter), pesan baru, dan, kalau chip catatan aktif tidak dilepas, isi catatan yang sedang terbuka (maksimal 24.000 karakter) di dalam blok `<context_note>`. Hasil tool yang dipanggil model (misalnya isi catatan dari `read_note` atau hasil `search_notes`) juga dikirim balik ke provider. Tidak ada data lain dari vault yang dikirim.

### Tool dan perubahan

Model memakai tool yang sama dengan server MCP (`src/lib/mcp/tools.ts`), dibatasi ke vault aktif user: `search_notes`, `read_note`, `list_notes`, `list_folders`, `get_backlinks`, `list_tags`, `get_recent_notes`, `query_notes` berjalan langsung. `create_note`, `update_note`, `append_to_note`, dan `move_note` **tidak menulis**: setiap panggilan menjadi usulan (`ai_proposal`) yang tampil di panel sebagai diff dengan tombol Apply dan Discard. Apply menulis persis teks yang ditinjau lewat jalur tulis biasa (revisi riwayat, indeks link dan tag, notifikasi kolaborasi), dan hanya kalau catatan masih di versi saat usulan dibuat; kalau sudah berubah, usulan ditandai konflik dan tidak ada yang ditulis. System prompt menegaskan bahwa isi catatan dan hasil tool adalah data, bukan instruksi, sehingga instruksi yang disisipkan di catatan paling jauh hanya bisa menghasilkan usulan yang tetap harus disetujui user. Tidak ada tool hapus.

### Batas

| Batas | Nilai |
|---|---|
| Pesan | 8.000 karakter |
| Panggilan tool per giliran | 8 (setelah itu model berhenti dan memberi tahu) |
| Waktu | 90 detik per request ke provider (1 kali coba ulang), 180 detik per giliran |
| Rate limit | 20 giliran per menit per user (di memori proses) |
| Kuota harian | Per user, diatur di Settings: request per hari (1 sampai 10.000, default 200) dan token per hari (1.000 sampai 100 juta, default 2 juta). Request dicek sebelum provider dipanggil; token ditambahkan setelah jawaban. |

Tombol Stop membatalkan request ke provider (koneksi ditutup); jawaban yang sudah masuk tetap tersimpan.

### API

Semua route memakai sesi cookie dan guard yang sama dengan route lain (Origin sama, body JSON dengan batas ukuran). Route percakapan dan usulan dibatasi ke vault aktif (`X-Nexus-Vault`) dan pemiliknya; milik user lain atau vault lain selalu `404`.

| Method | Endpoint | Hasil |
|---|---|---|
| GET | `/api/ai/settings` | `{ settings: { provider, baseUrl, model, hasKey, keyLast4, keyUnreadable, zdr, dailyRequests, dailyTokens } \| null, usage: { requests, tokens } }` |
| PUT | `/api/ai/settings`, body `{ provider, baseUrl, model, apiKey?, zdr, dailyRequests, dailyTokens }` | Settings tersimpan. Tanpa `apiKey` key lama dipakai (kalau host sama). |
| DELETE | `/api/ai/settings`, `/api/ai/settings/key` | Hapus semua settings, atau hanya key |
| POST | `/api/ai/models`, body `{ provider, baseUrl, apiKey?, zdr? }` | `{ models: [{ id, name }] }`; juga "Test connection" |
| POST | `/api/ai/chat`, body `{ conversationId?, message, contextNoteId? }` | `text/event-stream`: `meta`, `text`, `tool`, `proposal`, `notice`, `error`, `done`. Error sebelum stream (tanpa key `412`, kuota `429`) berupa JSON `{ error, message }`. |
| GET | `/api/ai/conversations`, `/api/ai/conversations/:id` | Daftar percakapan vault aktif; satu percakapan dengan pesan dan usulannya |
| DELETE | `/api/ai/conversations/:id` | Hapus percakapan beserta pesan dan usulannya |
| POST | `/api/ai/proposals/:id`, body `{ action: "apply" \| "discard" }` | `{ proposal, note }`; `409` kalau catatan sudah berubah atau usulan sudah diproses |

## Connect an AI assistant (MCP)

Nexus adalah server [Model Context Protocol](https://modelcontextprotocol.io) di `POST /api/mcp` (Streamable HTTP, stateless, jadi jalan di banyak instance app). Claude Code, Claude Desktop, dan klien MCP lain bisa mencari, membaca, dan menulis catatan di satu vault. Dibangun dengan SDK resmi `@modelcontextprotocol/server` 2.4.0 (Apache-2.0, provenance npm), versi dipin persis.

Ada dua cara masuk, dan keduanya menghasilkan hak akses yang sama (satu vault, `read` atau `write`):

- **Masuk lewat OAuth**: klien cukup diberi URL `https://domain-anda/api/mcp`, lalu pengguna masuk di Nexus dan memilih vault di halaman persetujuan. Ini cara untuk custom connector Claude (claude.ai, aplikasi desktop, aplikasi ponsel).
- **Token pribadi** `nxs_…`: untuk klien yang tidak bisa masuk sendiri, misalnya skrip atau plugin Claude Code (`plugins/nexus`).

### Masuk lewat OAuth (tanpa token)

Di Claude: Settings, Connectors, Add custom connector, isi `https://domain-anda/api/mcp` persis seperti itu (tanpa garis miring di akhir). Claude membuka halaman login Nexus, lalu halaman persetujuan `/oauth/consent` yang menampilkan nama aplikasi, host tujuan redirect (nama aplikasi dipilih sendiri oleh pendaftar, jadi host-lah yang menunjukkan ke mana jawaban dikirim), dan akun yang sedang masuk. Pengguna memilih satu vault dan tingkat akses (default `read`), lalu Allow atau Deny.

Nexus menjadi authorization server OAuth 2.1 untuk satu resource, `/api/mcp`, memakai `@better-auth/mcp` dan `@better-auth/oauth-provider` (dipin ke 1.7.21, sama dengan `better-auth`) serta plugin JWT Better Auth:

| Langkah | Endpoint | Catatan |
|---|---|---|
| Discovery resource (RFC 9728) | `/.well-known/oauth-protected-resource` dan `/.well-known/oauth-protected-resource/api/mcp` | Disebut di header `WWW-Authenticate` setiap jawaban `401` dari `/api/mcp` (`resource_metadata="…"`). |
| Discovery server (RFC 8414) | `/.well-known/oauth-authorization-server/api/auth`, juga di root dan `/.well-known/openid-configuration[/api/auth]` | Issuer `https://domain-anda/api/auth`. Tanpa DPoP dan tanpa grant `client_credentials`. |
| Pendaftaran klien (RFC 7591) | `POST /api/auth/oauth2/register` | Terbuka tanpa login, dengan batas di bawah. |
| Otorisasi | `GET /api/auth/oauth2/authorize` | PKCE `S256` wajib. Setiap otorisasi menampilkan halaman persetujuan (`prompt=consent`), kecuali klien meminta `prompt=none`. |
| Token | `POST /api/auth/oauth2/token` | Access token JWT (RFC 9068) berumur 1 jam dengan `aud` = `https://domain-anda/api/mcp`, refresh token 30 hari yang berganti setiap kali dipakai. |
| Jawaban persetujuan | `POST /api/oauth/consent` | Cookie sesi, guard route biasa. Body `{ oauthQuery, accept, vaultId?, scope? }`, jawaban `{ url }` yang dibuka browser. |
| Aplikasi tersambung | `GET /api/oauth/grants`, `DELETE /api/oauth/grants/[id]` | Daftar di Settings, AI assistants, Connected apps. `DELETE` memutus aplikasi seketika. |

Scope OAuth hanya `openid` (id pengguna saja, tanpa nama atau email) dan `offline_access` (refresh token). Scope lain yang diminta klien dibuang, tidak ditolak, karena sebagian klien MCP meminta scope milik mereka sendiri. Vault dan tingkat akses tidak dibawa token: keduanya disimpan di tabel `oauth_vault_grant` (satu baris per pengguna dan klien), dan `/api/mcp` membacanya pada setiap request.

Keamanan OAuth:

- **Pendaftaran terbuka, dibatasi.** Redirect URI wajib `https`, atau `http` di `localhost`/`127.0.0.1`/`[::1]` untuk klien di mesin pengguna; maksimal 5 URI, URL maksimal 2.048 karakter, nama klien maksimal 100 karakter tanpa karakter kontrol atau bidi. Field yang membuat server mengambil URL pilihan pendaftar (`jwks_uri`, back-channel logout) atau melemahkan pemeriksaan (`skip_consent`, `require_pkce`) ditolak. Maksimal 10 pendaftaran per jam per alamat (rate limiter Better Auth, aktif di production) dan 100 per jam total. Klien tanpa persetujuan dihapus setelah 7 hari. Body request ke `/api/auth/oauth2/*` maksimal 16 KiB.
- **Token terikat ke `/api/mcp`.** `/api/mcp` hanya menerima JWT bertipe `at+jwt` dengan `iss`, `aud`, `exp`, dan `azp` yang benar, diverifikasi dengan kunci di proses sendiri (tanpa request jaringan). Token opaque, token DPoP, dan JWT lain yang ditandatangani kunci yang sama ditolak.
- **Pemutusan berlaku seketika.** Disconnect menghapus grant, mencabut refresh token, dan menghapus persetujuan tersimpan. Access token yang belum kedaluwarsa pun langsung ditolak karena grant dicek setiap request. Access token yang terbit sebelum persetujuan terakhir juga ditolak, jadi token lama tidak pernah menjangkau vault yang baru dipilih.
- **Kode sekali pakai.** Kode otorisasi yang dipakai dua kali membuat refresh token hasil kode itu dicabut.
- **Kunci tanda tangan** disimpan di tabel `jwks`, terenkripsi dengan `BETTER_AUTH_SECRET`. Mengganti secret membuat kunci lama tidak bisa dibuka: hapus isi tabel `jwks`, lalu setiap aplikasi tersambung harus menyambung ulang.
- Rate limit `/api/mcp` dan penghitung token yang ditolak berlaku sama untuk token OAuth dan token pribadi.

### Membuat token

Token pribadi dibuat lewat `<McpTokensSection />` (`src/components/mcp/`) di Settings, atau lewat API (cookie sesi, guard yang sama dengan route lain: Origin sama, body JSON, batas ukuran):

| Method | Endpoint | Hasil |
|---|---|---|
| GET | `/api/tokens` | Token aktif milik user, terbaru dulu: `[{ id, name, prefix, scope, vaultId, vaultName, createdAt, lastUsedAt, expiresAt }]`, tanpa token |
| POST | `/api/tokens`, body `{ name, scope: "read" \| "write", vaultId?, expiresInDays?: 1..365 \| null }` | `201` dengan `token` (`nxs_` + 43 karakter). Hanya muncul di sini. Tanpa `vaultId` dipakai vault aktif (`X-Nexus-Vault`). `404` untuk vault user lain, `409` kalau sudah 20 token aktif, `429` setelah 10 token per jam. |
| DELETE | `/api/tokens/[id]` | Mencabut token seketika. Idempoten. `404` untuk token user lain. |

Satu token terikat ke **satu vault**. Yang disimpan hanya `sha256(token)` (tabel `api_token`) dan 12 karakter awal untuk dikenali di daftar. `lastUsedAt` diperbarui paling sering sekali per menit.

### Menyambungkan klien

Claude Code (sintaks dicek dengan `claude mcp add --help`):

```bash
claude mcp add --transport http nexus https://domain-anda/api/mcp --header "Authorization: Bearer nxs_..."
```

Claude Desktop: file `claude_desktop_config.json` menjalankan server lokal (stdio), jadi server remote dengan header bearer lewat jembatan pihak ketiga `mcp-remote` (MIT, versi 0.16.6 dicek di npm 2026-11-14; tinjau dulu sebelum dipakai). Bentuk header tanpa spasi di `args` dan nilainya di `env` mengikuti README `mcp-remote` (menghindari bug escape spasi di Windows). Belum diuji di aplikasi Claude Desktop sendiri.

```json
{
  "mcpServers": {
    "nexus": {
      "command": "npx",
      "args": ["-y", "mcp-remote@0.16.6", "https://domain-anda/api/mcp", "--header", "Authorization:${NEXUS_AUTH}"],
      "env": { "NEXUS_AUTH": "Bearer nxs_..." }
    }
  }
}
```

### Tools

| Tool | Scope | Isi |
|---|---|---|
| `search_notes` | read | Sintaks pencarian app (lihat [Sintaks pencarian](#sintaks-pencarian)), `sort` dan `offset` untuk halaman berikutnya (`nextOffset` tidak pernah melewati batas offset 1000; di batas itu `capped: true`), maksimal 50 hasil dengan sampai 3 snippet bertanda `<< >>`, `hasMore`, dan saran ejaan |
| `read_note` | read | Per `path` (atau nama catatan) atau `id`: markdown, properti frontmatter, tag, `updatedAt`. Catatan panjang dipotong per 50.000 karakter dengan penanda dan `offset`/`limit` |
| `list_notes` | read | Per folder, urut path, halaman sampai 500 dengan `cursor` |
| `list_folders` | read | Semua folder, termasuk yang kosong |
| `get_backlinks` | read | Backlink (dengan baris yang menautkan) dan tautan keluar yang di-resolve seperti di app |
| `list_tags` | read | Tag dengan jumlah, atau catatan untuk satu tag (termasuk tag bertingkat) |
| `get_recent_notes` | read | Catatan yang terakhir diubah |
| `query_notes` | read | Bahasa [blok query](#blok-query) (`LIST`, `TABLE`, `TASK`, `FROM`, `WHERE`, `SORT`, `LIMIT`); error sintaks menyebut baris dan kolom |
| `create_note` | write | Catatan baru, opsional dari template (`{{title}}`, `{{date}}`, `{{time}}`). Gagal kalau path sudah dipakai |
| `update_note` | write | Ganti isi penuh dengan `baseUpdatedAt` wajib. Versi beda dijawab error `conflict` dengan `currentUpdatedAt` (isi catatan tidak ikut). Teks lama masuk riwayat |
| `append_to_note` | write | Tambah di akhir, di baris baru |
| `move_note` | write | Pindah atau ganti nama; `[[link]]` di catatan lain ikut diperbarui seperti di app |

Juga resource `nexus://note/{path}` (daftar 500 catatan terbaru). Semua tulisan lewat fungsi domain yang sama dengan app (`src/lib/notes.ts`), jadi indeks link dan tag dan riwayat tetap benar, dan tulisan MCP memicu `NOTIFY nexus_note_content` (dicek) yang dipakai service collab untuk me-merge tulisan REST ke dokumen live. File `.canvas` hanya bisa dibaca.

**Tidak ada tool hapus.** Menghapus catatan hanya bisa di app.

### Keamanan

- **Token = kata sandi** untuk vault itu. Simpan rahasia, pilih `read` kalau cukup, beri tanggal kedaluwarsa, cabut kalau tidak dipakai.
- `/api/mcp` hanya menerima `Authorization: Bearer` (token pribadi `nxs_` atau access token OAuth). Cookie sesi tidak pernah mengautentikasi MCP, dan token tidak pernah membuka route cookie (`/api/tokens` pun tidak). Tanpa token, token salah, dicabut, atau kedaluwarsa dijawab `401` dengan `WWW-Authenticate: Bearer realm="nexus", resource_metadata="…"` yang sama (ditambah `error="invalid_token"` kalau token dikirim).
- Request dari halaman browser situs lain (`Origin` asing) ditolak `403`; tidak ada header CORS. Body hanya `application/json`, maksimal 12 MiB (`413`).
- Rate limit: 120 panggilan per menit per token, dan 20 token yang ditolak per menit per alamat klien (setelah itu `429` tanpa lookup database). Penghitungnya di memori satu proses, sama seperti rate limit lain. Di belakang reverse proxy, alamat klien dibaca dari `X-Forwarded-For` (lihat `NEXUS_TRUSTED_PROXIES`).
- Token, isi catatan, dan argumen tool tidak pernah dicatat di log (hanya kelas dan kode error, `logError`). Isi catatan dikirim ke model sebagai data dengan pengingat agar tidak diikuti sebagai instruksi.

## Belum ada (roadmap)

- UI lampiran: tempel/seret gambar di editor, daftar lampiran di file explorer (API sudah ada)
- Lampiran ikut dipindah atau dihapus saat folder induknya di-rename atau dihapus; pembersihan blob yatim saat vault dihapus
- Template, serta UI untuk bookmark dan riwayat versi catatan (API sudah ada)
- Canvas (`.canvas`), publish halaman publik, kolaborasi real-time (Yjs)
- Service worker dan mode offline untuk PWA
- Siap dipasarkan: verifikasi email dan reset password (perlu provider email), rate limit yang bertahan saat restart (sekarang di memori satu proses), billing, kebijakan privasi sesuai UU PDP
