# Mounted Secrets Directory (`deploy/secrets/`)

This directory holds runtime secret files mounted into `/run/secrets/*` by `docker-compose.yml`.
All files in `deploy/secrets/` (except this `README.md`) are ignored by `.gitignore` and `.dockerignore`.

## Required Secrets for Cloud Mode (Sprint 32.1 + Sprint 32.2)

Before starting the stack with `docker compose up`, generate the three required secret files
**without** trailing newlines (`tr -d '\r\n'`):

```bash
# 1. Border auth secret between Caddy and Node addon
openssl rand -hex 32 | tr -d '\r\n' > deploy/secrets/cloud_admin_border_secret
chmod 600 deploy/secrets/cloud_admin_border_secret

# 2. PostgreSQL password (internal network only)
openssl rand -hex 32 | tr -d '\r\n' > deploy/secrets/postgres_password
chmod 600 deploy/secrets/postgres_password

# 3. 256-bit Master KEK (Envelope Encryption AES-256-GCM, never stored in Postgres)
openssl rand -base64 32 | tr -d '\r\n' > deploy/secrets/subtitleme_kek
chmod 600 deploy/secrets/subtitleme_kek
```

Notice: Keep an offline backup of `subtitleme_kek` in a secure password/secret vault. Losing the KEK
makes encrypted provider credentials unrecoverable by design (fail-closed, zero plaintext fallback).

## Optional Boot-Time Fallback Secret Files

When mounting optional provider credentials via Docker `/run/secrets/*`, the addon already checks:
- `/run/secrets/opensubtitles_api_key` (`OPENSUBTITLES_API_KEY_FILE`)
- `/run/secrets/opensubtitles_bearer_token` (`OPENSUBTITLES_BEARER_TOKEN_FILE`)
- `/run/secrets/subdl_api_key` (`SUBDL_API_KEY_FILE`)
- `/run/secrets/subtitle_sync_url` (`SUBTITLE_SYNC_URL_FILE`)
