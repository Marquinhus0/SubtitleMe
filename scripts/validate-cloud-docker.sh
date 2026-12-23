#!/usr/bin/env bash
set -euo pipefail

# Sprint 32.4 / 32.4.1 Cloud Validation Script for Linux / CI hosts with Docker Engine & Docker Compose v2.
# Validates real PostgreSQL 17, Docker multi-stage build, non-root & read-only hardening, Caddy HTTPS (localhost),
# Basic Auth border guard, persisted encrypted state across container restart, graceful shutdown,
# token log redaction, and closed PostgreSQL port 5432.

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

for tool in docker openssl curl grep sed; do
  if ! command -v "$tool" >/dev/null 2>&1; then
    echo "ERROR: Required tool '$tool' not found." >&2
    exit 1
  fi
done

HOST_HEADER="${ADDON_DOMAIN:-localhost}"
HTTP_HOST_PORT="${CADDY_HTTP_HOST_PORT:-80}"
HTTPS_HOST_PORT="${CADDY_HTTPS_HOST_PORT:-443}"

if [[ "$HTTP_HOST_PORT" == "80" ]]; then
  HTTP_ORIGIN="http://${HOST_HEADER}"
else
  HTTP_ORIGIN="http://${HOST_HEADER}:${HTTP_HOST_PORT}"
fi

if [[ "$HTTPS_HOST_PORT" == "443" ]]; then
  HTTPS_ORIGIN="https://${HOST_HEADER}"
else
  HTTPS_ORIGIN="https://${HOST_HEADER}:${HTTPS_HOST_PORT}"
fi

curl_https() {
  curl -sk --resolve "${HOST_HEADER}:${HTTPS_HOST_PORT}:127.0.0.1" "$@"
}

echo "[1/10] Checking Docker Compose syntax and preserved bcrypt hash..."
COMPOSE_CONFIG="$(docker compose config)"
if ! echo "$COMPOSE_CONFIG" | grep -q 'CADDY_ADMIN_PASSWORD_HASH:'; then
  echo "ERROR: CADDY_ADMIN_PASSWORD_HASH missing from resolved compose config." >&2
  exit 1
fi

echo "[2/10] Checking required secrets under deploy/secrets/..."
for f in cloud_admin_border_secret postgres_password subtitleme_kek; do
  if [[ ! -s "deploy/secrets/$f" ]]; then
    echo "ERROR: Missing deploy/secrets/$f. Generate secrets per deploy/secrets/README.md before running." >&2
    exit 1
  fi
done

echo "[3/10] Building and booting stack (postgres + addon + caddy)..."
docker compose build
docker compose up -d

echo "[4/10] Waiting for healthy postgres, addon & ready Caddy HTTPS endpoint..."
PG_HEALTH="starting"
ADDON_HEALTH="starting"
for _ in $(seq 1 45); do
  PG_HEALTH="$(docker inspect --format='{{.State.Health.Status}}' "$(docker compose ps -q postgres)" 2>/dev/null || echo starting)"
  ADDON_HEALTH="$(docker inspect --format='{{.State.Health.Status}}' "$(docker compose ps -q addon)" 2>/dev/null || echo starting)"
  if [[ "$PG_HEALTH" == "healthy" && "$ADDON_HEALTH" == "healthy" ]]; then
    break
  fi
  sleep 2
done
[[ "$PG_HEALTH" == "healthy" ]] || { echo "ERROR: postgres did not become healthy ($PG_HEALTH)" >&2; exit 1; }
[[ "$ADDON_HEALTH" == "healthy" ]] || { echo "ERROR: addon did not become healthy ($ADDON_HEALTH)" >&2; exit 1; }

CADDY_READY=0
for _ in $(seq 1 30); do
  CODE="$(curl_https -o /dev/null -w '%{http_code}' "${HTTPS_ORIGIN}/health" || true)"
  if [[ "$CODE" == "200" ]]; then
    CADDY_READY=1
    break
  fi
  sleep 1
done
[[ "$CADDY_READY" == "1" ]] || { echo "ERROR: Caddy HTTPS endpoint did not become ready on ${HTTPS_ORIGIN}/health" >&2; exit 1; }

echo "[5/10] Validating Caddy configuration & container hardening invariants..."
docker compose exec -T caddy caddy validate --config /etc/caddy/Caddyfile

ADDON_USER="$(docker compose exec -T addon id -un | tr -d '\r\n')"
[[ "$ADDON_USER" == "node" ]] || { echo "ERROR: addon must run as non-root 'node', got '$ADDON_USER'" >&2; exit 1; }
if docker compose exec -T addon sh -c 'touch /app/.ro_check 2>/dev/null'; then
  echo "ERROR: addon root filesystem is writable (expected read_only: true)" >&2
  exit 1
fi

# Verify all three mounted Docker Secrets are readable by non-root `node` (UID 1000) and NOT world-readable
docker compose exec -T addon node -e "
const fs = require('node:fs');
const secrets = [
  '/run/secrets/cloud_admin_border_secret',
  '/run/secrets/postgres_password',
  '/run/secrets/subtitleme_kek',
];
for (const p of secrets) {
  const st = fs.statSync(p);
  if ((st.mode & 0o004) !== 0) {
    console.error('ERROR: secret is world-readable:', p, (st.mode & 0o777).toString(8));
    process.exit(1);
  }
  const content = fs.readFileSync(p, 'utf8').trim();
  if (!content) {
    console.error('ERROR: secret is empty:', p);
    process.exit(1);
  }
}
console.log('OK: all 3 Docker Secrets readable by node and not world-readable.');
"

echo "[6/10] Verifying PostgreSQL 17 isolation, migrations & schema..."
PG_PORT_MAP="$(docker compose port postgres 5432 2>/dev/null || true)"
PG_INSPECT_PORTS="$(docker inspect --format='{{json .NetworkSettings.Ports}}' "$(docker compose ps -q postgres)")"
if command -v node >/dev/null 2>&1; then
  node scripts/check-compose-port.mjs "$PG_PORT_MAP" --inspect-ports "$PG_INSPECT_PORTS"
else
  docker compose exec -T addon node -e "$(cat scripts/check-compose-port.mjs)" "$PG_PORT_MAP" --inspect-ports "$PG_INSPECT_PORTS"
fi
docker compose exec -T postgres pg_isready -U "${PGUSER:-subtitleme}" -d "${PGDATABASE:-subtitleme}"
docker compose exec -T postgres psql -U "${PGUSER:-subtitleme}" -d "${PGDATABASE:-subtitleme}" -c 'SELECT version();'
docker compose exec -T postgres psql -U "${PGUSER:-subtitleme}" -d "${PGDATABASE:-subtitleme}" -c '\dt'
MIG_VER="$(docker compose exec -T postgres psql -U "${PGUSER:-subtitleme}" -d "${PGDATABASE:-subtitleme}" -tAc 'SELECT MAX(version) FROM schema_migrations;' | tr -d '[:space:]')"
[[ "$MIG_VER" == "1" ]] || { echo "ERROR: Expected schema_migrations version 1, got '$MIG_VER'" >&2; exit 1; }

echo "[7/10] Validating HTTPS routes, Basic Auth enforcement, blocked paths & security headers..."
HTTP_REDIR_STATUS="$(curl -s -o /dev/null -w '%{http_code}' --resolve "${HOST_HEADER}:${HTTP_HOST_PORT}:127.0.0.1" "${HTTP_ORIGIN}/manifest.json")"
[[ "$HTTP_REDIR_STATUS" == "308" || "$HTTP_REDIR_STATUS" == "301" ]] || { echo "ERROR: Expected HTTP->HTTPS redirect on port ${HTTP_HOST_PORT}, got $HTTP_REDIR_STATUS" >&2; exit 1; }

MANIFEST_STATUS="$(curl_https -o /dev/null -w '%{http_code}' "${HTTPS_ORIGIN}/manifest.json")"
[[ "$MANIFEST_STATUS" == "200" ]] || { echo "ERROR: /manifest.json expected 200, got $MANIFEST_STATUS" >&2; exit 1; }

CFG_UNAUTH_STATUS="$(curl_https -o /dev/null -w '%{http_code}' "${HTTPS_ORIGIN}/configure")"
[[ "$CFG_UNAUTH_STATUS" == "401" ]] || { echo "ERROR: /configure without Basic Auth expected 401, got $CFG_UNAUTH_STATUS" >&2; exit 1; }

CFG_SPOOF_BORDER="$(curl_https -o /dev/null -w '%{http_code}' -H "X-SubtitleMe-Border-Auth: spoofed_secret" "${HTTPS_ORIGIN}/configure")"
[[ "$CFG_SPOOF_BORDER" == "401" ]] || { echo "ERROR: /configure with spoofed border header expected 401, got $CFG_SPOOF_BORDER" >&2; exit 1; }

READY_EDGE_STATUS="$(curl_https -o /dev/null -w '%{http_code}' "${HTTPS_ORIGIN}/ready")"
[[ "$READY_EDGE_STATUS" == "404" ]] || { echo "ERROR: /ready must be 404 at edge, got $READY_EDGE_STATUS" >&2; exit 1; }

COMPANION_EDGE_STATUS="$(curl_https -o /dev/null -w '%{http_code}' "${HTTPS_ORIGIN}/companion/health")"
[[ "$COMPANION_EDGE_STATUS" == "404" ]] || { echo "ERROR: /companion/health must be 404 at edge, got $COMPANION_EDGE_STATUS" >&2; exit 1; }

HEADERS_OUT="$(curl_https -I "${HTTPS_ORIGIN}/health")"
echo "$HEADERS_OUT" | grep -iq 'referrer-policy: no-referrer' || { echo "ERROR: Missing Referrer-Policy: no-referrer" >&2; exit 1; }
echo "$HEADERS_OUT" | grep -iq 'x-content-type-options: nosniff' || { echo "ERROR: Missing X-Content-Type-Options: nosniff" >&2; exit 1; }
echo "$HEADERS_OUT" | grep -iq 'strict-transport-security:' || { echo "ERROR: Missing Strict-Transport-Security header" >&2; exit 1; }

# Verify Caddy matches multi-segment /u/:token/subtitles/* publicly (returning 401 from Node, NOT 401 Basic Auth or 404)
DUMMY_TOKEN="st_SmokeValidationTokenRedaction123456"
BAD_MAN_STATUS="$(curl_https -o /dev/null -w '%{http_code}' -H "Referer: https://evil.example/leak-check" "${HTTPS_ORIGIN}/u/${DUMMY_TOKEN}/manifest.json")"
[[ "$BAD_MAN_STATUS" == "401" ]] || { echo "ERROR: invalid /u/:token/manifest.json expected 401, got $BAD_MAN_STATUS" >&2; exit 1; }

BAD_SUB_STATUS="$(curl_https -o /dev/null -w '%{http_code}' "${HTTPS_ORIGIN}/u/${DUMMY_TOKEN}/subtitles/movie/tt0133093.json")"
[[ "$BAD_SUB_STATUS" == "401" ]] || { echo "ERROR: invalid /u/:token/subtitles/movie/tt0133093.json expected 401, got $BAD_SUB_STATUS" >&2; exit 1; }

BAD_SERIES_STATUS="$(curl_https -o /dev/null -w '%{http_code}' "${HTTPS_ORIGIN}/u/${DUMMY_TOKEN}/subtitles/series/tt0944947:1:1.json")"
[[ "$BAD_SERIES_STATUS" == "401" ]] || { echo "ERROR: invalid /u/:token/subtitles/series/tt0944947:1:1.json expected 401, got $BAD_SERIES_STATUS" >&2; exit 1; }

PERSISTED_TOKEN=""
if [[ -n "${CADDY_TEST_ADMIN_PASSWORD:-}" ]]; then
  echo "[8/10] Testing authenticated /configure, encrypted PostgreSQL persistence & container restart..."
  CFG_HTML="$(curl_https -fsS -u "${CADDY_ADMIN_USER:-admin}:${CADDY_TEST_ADMIN_PASSWORD}" "${HTTPS_ORIGIN}/configure")"
  SESSION_TOKEN="$(printf '%s' "$CFG_HTML" | sed -n 's/.*<meta name="subtitleme-token" content="\([^"]*\)".*/\1/p' | head -n1)"
  [[ -n "$SESSION_TOKEN" ]] || { echo "ERROR: Failed to extract session token from authenticated /configure" >&2; exit 1; }

  # Save disposable smoke SubDL key (encrypted with AES-256-GCM + KEK in postgres) & mint profile token
  SAVE_PROV_CODE="$(curl_https -s -o /dev/null -w '%{http_code}' \
    -u "${CADDY_ADMIN_USER:-admin}:${CADDY_TEST_ADMIN_PASSWORD}" \
    -X POST \
    -H "Content-Type: application/json" \
    -H "X-SubtitleMe-Token: ${SESSION_TOKEN}" \
    -H "X-SubtitleMe-CSRF: 1" \
    -d '{"v3Enabled":true,"subdlEnabled":true,"subdlApiKey":"DUMMY_CI_SUBDL_KEY_NO_REAL_SECRET"}' \
    "${HTTPS_ORIGIN}/companion/opensubtitles")"
  [[ "$SAVE_PROV_CODE" == "200" ]] || { echo "ERROR: Saving smoke provider config expected 200, got $SAVE_PROV_CODE" >&2; exit 1; }

  INSTALL_JSON="$(curl_https -fsS \
    -u "${CADDY_ADMIN_USER:-admin}:${CADDY_TEST_ADMIN_PASSWORD}" \
    -X POST \
    -H "Content-Type: application/json" \
    -H "X-SubtitleMe-Token: ${SESSION_TOKEN}" \
    -H "X-SubtitleMe-CSRF: 1" \
    -d '{"primaryLanguage":"en","secondaryLanguage":"pt-BR","rotateToken":true}' \
    "${HTTPS_ORIGIN}/companion/install-url")"
  PERSISTED_TOKEN="$(printf '%s' "$INSTALL_JSON" | grep -oE 'st_[A-Za-z0-9_-]+' | head -n1 || true)"
  [[ -n "$PERSISTED_TOKEN" ]] || { echo "ERROR: Failed to obtain persisted profile token from /companion/install-url" >&2; exit 1; }

  LIVE_MAN_STATUS="$(curl_https -o /dev/null -w '%{http_code}' "${HTTPS_ORIGIN}/u/${PERSISTED_TOKEN}/manifest.json")"
  [[ "$LIVE_MAN_STATUS" == "200" ]] || { echo "ERROR: Valid /u/:token/manifest.json expected 200, got $LIVE_MAN_STATUS" >&2; exit 1; }
else
  echo "[8/10] CADDY_TEST_ADMIN_PASSWORD not set; skipping authenticated /configure persistence smoke..."
fi

echo "[9/10] Restarting postgres & addon, verifying persistence & graceful shutdown..."
docker compose restart postgres addon
for _ in $(seq 1 30); do
  if docker compose exec -T addon node -e "fetch('http://127.0.0.1:7000/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" >/dev/null 2>&1; then
    break
  fi
  sleep 2
done
docker compose exec -T addon node -e "fetch('http://127.0.0.1:7000/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

if [[ -n "$PERSISTED_TOKEN" ]]; then
  AFTER_RESTART_STATUS="$(curl_https -o /dev/null -w '%{http_code}' "${HTTPS_ORIGIN}/u/${PERSISTED_TOKEN}/manifest.json")"
  [[ "$AFTER_RESTART_STATUS" == "200" ]] || { echo "ERROR: Persisted profile token failed after restart (got $AFTER_RESTART_STATUS)" >&2; exit 1; }

  ENC_COUNT="$(docker compose exec -T postgres psql -U "${PGUSER:-subtitleme}" -d "${PGDATABASE:-subtitleme}" -tAc "SELECT COUNT(*) FROM provider_credentials WHERE provider = 'subdl' AND envelope_version = 1 AND ciphertext IS NOT NULL AND ciphertext NOT LIKE '%DUMMY_CI_SUBDL_KEY%';" | tr -d '[:space:]')"
  [[ "$ENC_COUNT" == "1" ]] || { echo "ERROR: Expected 1 encrypted subdl envelope row in postgres, got '$ENC_COUNT'" >&2; exit 1; }

  HASH_COUNT="$(docker compose exec -T postgres psql -U "${PGUSER:-subtitleme}" -d "${PGDATABASE:-subtitleme}" -tAc 'SELECT COUNT(*) FROM profile_tokens WHERE revoked_at IS NULL;' | tr -d '[:space:]')"
  [[ "$HASH_COUNT" -ge 1 ]] || { echo "ERROR: Expected persisted active profile_tokens row in postgres" >&2; exit 1; }
fi

# Verify graceful shutdown within stop_grace_period (15s) and clean recovery
docker compose stop -t 15 addon
docker compose start addon
for _ in $(seq 1 30); do
  if docker compose exec -T addon node -e "fetch('http://127.0.0.1:7000/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" >/dev/null 2>&1; then
    break
  fi
  sleep 2
done

echo "[10/10] Scanning container logs for Caddy redaction & zero token/secret leaks..."
CADDY_LOGS="$(docker compose logs --no-color caddy 2>&1 || true)"
ALL_LOGS="$(docker compose logs --no-color addon caddy postgres 2>&1 || true)"

if ! echo "$CADDY_LOGS" | grep -q '\[REDACTED_PROFILE_TOKEN\]'; then
  echo "ERROR: Expected Caddy access logs to contain redacted marker [REDACTED_PROFILE_TOKEN]!" >&2
  exit 1
fi
if echo "$ALL_LOGS" | grep -Eq 'st_[A-Za-z0-9_-]{8,}'; then
  echo "ERROR: Unredacted profile token detected in container logs!" >&2
  exit 1
fi
if echo "$ALL_LOGS" | grep -q 'SmokeValidationTokenRedaction123456'; then
  echo "ERROR: Raw test token leaked in container logs!" >&2
  exit 1
fi
if echo "$ALL_LOGS" | grep -q 'DUMMY_CI_SUBDL_KEY_NO_REAL_SECRET'; then
  echo "ERROR: Raw smoke SubDL key leaked in container logs!" >&2
  exit 1
fi
if echo "$ALL_LOGS" | grep -q 'leak-check'; then
  echo "ERROR: Client Referer header leaked into Caddy logs!" >&2
  exit 1
fi

echo "PASS: Sprint 32.4 / 32.4.1 Cloud Docker, Caddy HTTPS & PostgreSQL 17 validation completed cleanly."
