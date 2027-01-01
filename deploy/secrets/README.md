# Mounted Secrets Directory (`deploy/secrets/`)

This directory holds runtime secret files mounted into `/run/secrets/*` by `docker-compose.yml`.
All files in `deploy/secrets/` (except this `README.md`) are ignored by `.gitignore` and `.dockerignore`.

## Required Secrets for Cloud Mode (Sprint 32.1 + Sprint 32.2)

Before starting the stack with `docker compose up`, generate the three required secret files
**without** trailing newlines (`tr -d '\r\n'`):

```bash
# 1. Border auth secret between Caddy and Node addon
openssl rand -hex 32 | tr -d '\r\n' > deploy/secrets/cloud_admin_border_secret

# 2. PostgreSQL password (internal network only)
openssl rand -hex 32 | tr -d '\r\n' > deploy/secrets/postgres_password

# 3. 256-bit Master KEK (Envelope Encryption AES-256-GCM, never stored in Postgres)
openssl rand -base64 32 | tr -d '\r\n' > deploy/secrets/subtitleme_kek

# Standalone Docker Compose bind-mounts file secrets preserving host UID/GID/mode
# (Swarm `uid`/`gid`/`mode` options are ignored outside Swarm mode).
# The `addon` container runs as non-root `node` (UID 1000 / GID 1000).
# `postgres` and `caddy` read their secrets as root before serving/dropping privileges.
sudo chown 1000:1000 deploy/secrets/cloud_admin_border_secret deploy/secrets/postgres_password deploy/secrets/subtitleme_kek
chmod 400 deploy/secrets/cloud_admin_border_secret deploy/secrets/postgres_password deploy/secrets/subtitleme_kek
```

Do **not** use `chmod 644` (world-readable) for secrets in production.

Notice: Keep an offline backup of `subtitleme_kek` in a secure password/secret vault. Losing the KEK
makes encrypted provider credentials unrecoverable by design (fail-closed, zero plaintext fallback).

## Operational KEK Rotation Procedure (R329-04)

Use the opt-in override `deploy/docker-compose.kek-rotation.yml` so normal startups never require a
permanent retired-keys file on disk:

1. **Back up** the current `deploy/secrets/subtitleme_kek` (old KEK, e.g. `kek-v1`) and a PostgreSQL dump.
2. **Stage** the retired key map JSON (`{"kek-v1":"<old-kek-value>"}`) in `deploy/secrets/subtitleme_retired_keks`
   with `sudo chown 1000:1000` and `chmod 400`.
3. **Replace** `deploy/secrets/subtitleme_kek` with the new 256-bit KEK (`kek-v2`, `chown 1000:1000`, `chmod 400`).
4. **Rotate on boot** (idempotent and resumable per batch):
   ```bash
   CLOUD_KEK_ID=kek-v2 docker compose -f docker-compose.yml -f deploy/docker-compose.kek-rotation.yml up -d addon
   ```
   Confirm logs report `Cloud KEK rotation completed: activeKeyId=kek-v2 ...` and that zero rows remain on `kek-v1`:
   ```bash
   docker compose exec -T postgres psql -U "${PGUSER:-subtitleme}" -d "${PGDATABASE:-subtitleme}" \
     -c "SELECT key_id, COUNT(*) FROM provider_credentials WHERE ciphertext IS NOT NULL GROUP BY key_id;"
   ```
5. **Retire** the old KEK: remove `deploy/secrets/subtitleme_retired_keks` securely and bring `addon` back
   with only the base `docker-compose.yml` (`CLOUD_KEK_ID=kek-v2 docker compose up -d addon`).

## Optional Boot-Time Fallback Secret Files

When mounting optional provider credentials via Docker `/run/secrets/*`, the addon already checks:
- `/run/secrets/opensubtitles_api_key` (`OPENSUBTITLES_API_KEY_FILE`)
- `/run/secrets/opensubtitles_bearer_token` (`OPENSUBTITLES_BEARER_TOKEN_FILE`)
- `/run/secrets/subdl_api_key` (`SUBDL_API_KEY_FILE`)
- `/run/secrets/subtitle_sync_url` (`SUBTITLE_SYNC_URL_FILE`)
