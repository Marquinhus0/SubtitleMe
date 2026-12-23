# SubtitleMe — Sprint 32.3: Docker Compose & Caddy Infrastructure Validation

**Data:** 06/12/2026  
**Status de Execução em Container Real:** **`NOT_EXECUTED — DOCKER_UNAVAILABLE`**  
**Status de Auditoria Estática & Build Node:** **`PASS`**

---

## 1. Status da Validação da Stack Docker (`docker-compose.yml` / `Dockerfile` / `Caddyfile`)

| Verificação | Resultado neste Host | Evidência |
|---|---|---|
| Execução real `docker compose build` / `up` / `pg_isready` / `pg_data` restart / `caddy validate` | **`NOT_EXECUTED`** | Docker CLI / Engine e WSL2 não instalados no Windows |
| Roteiro automatizado de validação para Linux / CI | **Criado e versionado no workspace** | [scripts/validate-cloud-docker.sh](file:///E:/SubtitleMe/SubtitleMe/scripts/validate-cloud-docker.sh) |
| Bundle ESM sem dependência estática de `pg` para Companion standalone | **PASS** | `Get-Content apps/stremio-addon/dist/index.mjs` confirma apenas `import("pg")` dinâmico na linha `8431` em `PgDatabasePool.create()`; [Dockerfile](file:///E:/SubtitleMe/SubtitleMe/Dockerfile) copia `'pg'` junto com `'stremio-addon-sdk'` no estágio runtime |
| Auditoria estática `docker-compose.yml` + `Caddyfile` + `Dockerfile` | **PASS** | Validado por [cloud-infrastructure.test.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/tests/cloud-infrastructure.test.ts), [cloud-profile-isolation.test.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/tests/cloud-profile-isolation.test.ts) e [sprint32-3-hardening-validation.test.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/tests/sprint32-3-hardening-validation.test.ts) |

---

## 2. Itens Verificados na Configuração Docker & Caddy

1. **PostgreSQL (`docker-compose.yml`)**:
   - Imagem `postgres:17-alpine`, `restart: unless-stopped`, volume persistente `pg_data:/var/lib/postgresql/data`.
   - Healthcheck `pg_isready -U ${PGUSER:-subtitleme} -d ${PGDATABASE:-subtitleme}` (`interval: 10s`, `retries: 5`).
   - Rede exclusivamente `internal` e **sem seção `ports:`** (porta `5432` nunca é publicada no host).
   - Senha lida de `/run/secrets/postgres_password` (`POSTGRES_PASSWORD_FILE`).
2. **Addon (`Dockerfile` + `docker-compose.yml`)**:
   - Multi-stage em `node:22-slim`, usuário não-root `USER node`, `read_only: true`, `cap_drop: [ALL]`, `security_opt: [no-new-privileges:true]`, `stop_grace_period: 15s`, `depends_on: postgres (condition: service_healthy)`.
   - Segredos montados em `/run/secrets/cloud_admin_border_secret`, `/run/secrets/postgres_password` e `/run/secrets/subtitleme_kek`.
   - Healthcheck via `/ready` e `PG_POOL_MAX`, `CLOUD_KEK_ID`, `SUBTITLEME_PERSISTENCE: "1"`.
3. **Caddy (`deploy/caddy/Caddyfile`)**:
   - Remove headers forjados ou sensíveis na borda (`request_header -X-SubtitleMe-Border-Auth` e `request_header -Referer`).
   - Redige tokens `/u/<token>` em logs JSON via `format filter` (`request>uri regexp (/u/)[^/?#]+ ${1}[REDACTED_PROFILE_TOKEN]`) e exclui headers `Referer`, `Authorization`, `Cookie`, `X-SubtitleMe-Token` e `X-SubtitleMe-Border-Auth`.
   - Mantém `@admin` (`/`, `/configure`, `/companion/profiles*`, `/companion/settings`, `/companion/opensubtitles*`, `/companion/install-url`, `/companion/session/revoke`) protegido por `basic_auth` + injeção de `X-SubtitleMe-Border-Auth`.
   - Libera `@stremio_public` (`/manifest.json`, `/*/manifest.json`, `/u/*/manifest.json`, `/subtitles/*`, `/*/subtitles/*`, `/u/*/subtitles/*`, `/generated/*`, `/health`) sem Basic Auth.
   - Bloqueia `@blocked` (`/ready`, `/companion/health`, `/companion/storage*`, `/companion/subtitles*`, `/companion/preview`) na borda (`404`).

---

## 3. Execução Pendente em Ambiente com Docker (Checklist para Linux/VPS Staging)

Quando executar `./scripts/validate-cloud-docker.sh` em Linux com Docker Compose v2:
- [ ] `docker compose config` válido sem avisos de variável crítica.
- [ ] `docker compose build` gera imagem `addon` com usuário `node` e `pg` funcional.
- [ ] `postgres` atinge `healthy` com `pg_isready`; `docker compose port postgres 5432` retorna vazio.
- [ ] `addon` inicia após `postgres`, aplica `001_initial_cloud_schema`, e responde `200` em `/ready` e `/health`.
- [ ] `docker compose exec caddy caddy validate --config /etc/caddy/Caddyfile` retorna válido.
- [ ] `docker compose restart postgres addon` preserva usuário proprietário, perfis e credenciais cifradas no volume `pg_data`.
- [ ] Logs de `addon` e `caddy` não exibem segredos nem tokens `st_...` completos.
