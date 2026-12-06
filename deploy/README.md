# Deploy produksi (CI/CD)

https://nexus.syahrulapriansyah.com berjalan di VM `docker-host-3` (Proxmox, Ubuntu 24.04), direktori `/opt/nexus`, user `deploy`. VM tidak punya port masuk yang terbuka: web dan SSH lewat Cloudflare Tunnel.

```
GitHub Actions ──ssh (cloudflared access, service token)──▶ ssh-nexus.syahrulapriansyah.com ─tunnel─▶ VM :22
browser ──https──▶ Cloudflare ─tunnel "nexus"─▶ VM 127.0.0.1:3000 (app)
                                         └─ /collab (WebSocket) ─▶ 127.0.0.1:3011 (collab)
```

Pembaruan live (`/api/vault/events`, Server-Sent Events) lewat ingress catch-all ke app; tunnel tidak perlu rule tambahan. Heartbeat 20 detik menjaga stream di bawah batas idle Cloudflare (100 detik).

Tunnel dan container `cloudflared` dikelola terpisah dari stack ini (`/opt/nexus-tunnel`), jadi `docker compose` di `/opt/nexus` tidak pernah menyentuhnya.

## Alur

1. Push ke `main` menjalankan workflow CI.
2. Kalau CI hijau, `.github/workflows/deploy.yml` membangun dua image dari commit yang dites (`ghcr.io/syahrulapr86/nexus:sha-<commit>` untuk `app` dan `collab`, `nexus-migrate:sha-<commit>`), push ke GHCR, lalu SSH ke VM.
3. Di VM, `deploy/remote-deploy.sh`:
   - membuat `.env` sekali saja, dengan secret yang digenerate di server (password Postgres, password `nexus_app`, `BETTER_AUTH_SECRET`); secret aplikasi tidak pernah lewat GitHub;
   - backup database (`pg_dump`, format custom) dan volume lampiran ke `/opt/nexus/backups`, simpan 14 terbaru;
   - `pull` image baru, `up -d`: `migrate` jalan dulu sampai selesai, baru `app` dan `collab`. Volume `pgdata` dan `appdata` tidak pernah dihapus;
   - cek `127.0.0.1:3000/login` dan `127.0.0.1:3011/healthz`, gagal keras kalau tidak menjawab.
4. Workflow mengecek `https://nexus.syahrulapriansyah.com/login` dari internet.

Deploy manual: Actions, workflow **Deploy**, Run workflow. Input `allow_signup`:
- `true` hanya untuk membuat akun pemilik pertama, lalu jalankan lagi dengan `false`;
- `keep` (default) tidak mengubah setelan.

## Secret GitHub (nama saja)

| Secret | Isi |
|---|---|
| `DEPLOY_SSH_KEY` | private key ed25519 khusus deploy (public key di `/home/deploy/.ssh/authorized_keys`) |
| `DEPLOY_SSH_USER` | `deploy` |
| `DEPLOY_SSH_HOST` | `ssh-nexus.syahrulapriansyah.com` |
| `DEPLOY_SSH_HOST_KEY` | host key VM (`ssh-ed25519 AAAA…`), dicek ketat |
| `CF_ACCESS_CLIENT_ID`, `CF_ACCESS_CLIENT_SECRET` | service token Cloudflare Access untuk hostname SSH |

`GITHUB_TOKEN` job dipakai untuk push image dan untuk login GHCR sementara di VM saat pull (logout lagi setelahnya).

## Operasi di VM

```bash
cd /opt/nexus
alias dc='docker compose -f docker-compose.yml -f docker-compose.server.yml --profile prod'
dc ps
dc logs -f app collab
# restore database dari backup
dc exec -T db pg_restore -U nexus -d nexus --clean --if-exists < backups/nexus-<waktu>.dump
# restore lampiran
dc exec -T app tar xzf - -C /data < backups/nexus-data-<waktu>.tgz
```

Backup hanya ada di disk VM yang sama (VM ini tidak ikut jadwal vzdump). Salin `backups/` ke tempat lain secara berkala.

Rollback: Run workflow Deploy dari commit lama tidak didukung langsung; revert commit di `main` lalu push, atau di VM ubah `NEXUS_IMAGE`/`NEXUS_MIGRATE_IMAGE` di `.env` ke tag `sha-` sebelumnya dan jalankan `dc up -d` (hanya kalau migrasi baru tidak merusak skema lama).
