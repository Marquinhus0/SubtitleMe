# SubtitleMe — Sprint 32.4: Docker Compose Validation Report

**Data:** 06/12/2026  
**Branch / Commit Base:** `main` @ `3008320b2ab07c0a7b5b2c46a5e20c48413157df`  
**Host de Execução:** Windows 11 (`Microsoft Windows NT 10.0.26300.0`)  
**Status Geral (Execução Docker Engine / Compose):** **NOT_EXECUTED** *(Docker Engine, Docker Compose, Podman e WSL2 ausentes neste host)*  
**Status de Auditoria Estática, Hardening & Automação CI:** **PASS**

---

## 1. Disponibilidade do Runtime

| Verificação | Resultado no Host Windows | Status |
|---|---|---|
| `docker compose config` / `docker compose build` / `docker compose up -d` | `docker` ausente no `PATH`; `wsl.exe --status` indica WSL não instalado | **NOT_EXECUTED** |
| Inicialização ordenada, `pg_isready`, volume `pg_data`, `docker compose restart` | Indisponível sem daemon Docker Linux | **NOT_EXECUTED** |

---

## 2. Auditoria Detalhada dos Artefatos Docker ([Dockerfile](file:///e:/SubtitleMe/SubtitleMe/Dockerfile), [.dockerignore](file:///e:/SubtitleMe/SubtitleMe/.dockerignore), [docker-compose.yml](file:///e:/SubtitleMe/SubtitleMe/docker-compose.yml))

| Requisito (Seção 3) | Configuração Auditada Diretamente nos Arquivos | Status Estático | Execução Live |
|---|---|---|---|
| **Multi-stage build & runtime mínimo** | [Dockerfile](file:///e:/SubtitleMe/SubtitleMe/Dockerfile#L3-L57): `builder` (`node:22-slim` + `pnpm install --frozen-lockfile --ignore-scripts` + build) copia apenas `/app/standalone` (`dist/index.mjs` + dependências runtime `stremio-addon-sdk` e `pg`) para `runner` (`node:22-slim`) | **PASS** *(estático + build local `526.07 kB`)* | **NOT_EXECUTED** |
| **Exclusão de segredos e dev tools na imagem** | [.dockerignore](file:///e:/SubtitleMe/SubtitleMe/.dockerignore#L1-L26) exclui `.git`, `.env`, `.env.*` (mantendo `.env.example`), `deploy/secrets/*` (mantendo `README.md`), `artifacts`, `docs`, `tests` | **PASS** *(estático)* | **NOT_EXECUTED** |
| **Usuário não-root no container** | `USER node` ([Dockerfile](file:///e:/SubtitleMe/SubtitleMe/Dockerfile#L50)) | **PASS** *(estático)* | **NOT_EXECUTED** |
| **Hardening do container `addon`** | [docker-compose.yml](file:///e:/SubtitleMe/SubtitleMe/docker-compose.yml#L39-L46): `read_only: true`, `tmpfs: [/tmp:rw,noexec,nosuid,size=16m]`, `cap_drop: [ALL]`, `security_opt: [no-new-privileges:true]` | **PASS** *(estático)* | **NOT_EXECUTED** |
| **Healthcheck PostgreSQL 17 & dependência** | `postgres:17-alpine` com `pg_isready -U ${PGUSER:-subtitleme} -d ${PGDATABASE:-subtitleme}` (`interval: 10s`, `timeout: 5s`, `retries: 5`); `addon` usa `depends_on: postgres: { condition: service_healthy }`; `caddy` depende de `addon: { condition: service_healthy }` | **PASS** *(estático)* | **NOT_EXECUTED** |
| **Montagem dos Docker Secrets** | [docker-compose.yml](file:///e:/SubtitleMe/SubtitleMe/docker-compose.yml#L71-L74) monta `./deploy/secrets/cloud_admin_border_secret`, `postgres_password` e `subtitleme_kek` em `/run/secrets/*` | **PASS** *(estático)* | **NOT_EXECUTED** |
| **Volume persistente PostgreSQL & Caddy** | `pg_data:/var/lib/postgresql/data`, `caddy_data:/data`, `caddy_config:/config` ([L14-L15](file:///e:/SubtitleMe/SubtitleMe/docker-compose.yml#L14-L15), [L111-L136](file:///e:/SubtitleMe/SubtitleMe/docker-compose.yml#L111-L136)) | **PASS** *(estático)* | **NOT_EXECUTED** |
| **Isolamento de rede & ausência de porta 5432 pública** | `postgres` tem zero `ports:` e conecta apenas à rede `internal`; `addon` usa `expose: ["7000"]` em `internal`; apenas `caddy` publica `80`/`443` via `edge` + `internal`. *Nota técnica:* `networks.internal` usa `driver: bridge` sem `internal: true` intencionalmente para permitir ao `addon` consultar APIs HTTPS externas (OpenSubtitles v3/v1, SubDL) mantendo `postgres` inacessível externamente | **PASS** *(estático)* | **NOT_EXECUTED** |
| **Limites de recursos & política de restart** | `restart: unless-stopped` nos 3 serviços; `postgres` (`512m` / `1.0` CPU), `addon` (`512m` / `1.0` CPU), `caddy` (`128m` / `0.5` CPU) | **PASS** *(estático)* | **NOT_EXECUTED** |
| **Rotação de logs Docker** | Driver `json-file` com `max-size: "10m"` e `max-file: "3"` (`postgres`, `caddy`) ou `"5"` (`addon`) | **PASS** *(estático)* | **NOT_EXECUTED** |
| **Encerramento gracioso (`SIGTERM`)** | `stop_grace_period: 15s` no Compose + [companion-lifecycle.ts](file:///e:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/companion/companion-lifecycle.ts#L65-L79) + `server.closeIdleConnections?.()` ([server.ts](file:///e:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/server/server.ts#L343-L356)) + `dbPool?.close()` / `kekProvider?.zeroize()` ([index.ts](file:///e:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/index.ts#L548-L552)) | **PASS** *(revisão de código)* | **NOT_EXECUTED** |

---

## 3. Automação Atualizada na Sprint 32.4 para Execução em Linux / CI

Para eliminar execuções manuais ad-hoc e tornar a validação reproduzível na primeira oportunidade em Linux:

1. **[scripts/validate-cloud-docker.sh](file:///e:/SubtitleMe/SubtitleMe/scripts/validate-cloud-docker.sh#L1-L102)** foi ampliado para 9 etapas automatizadas (`docker compose config`, presença dos 3 secrets, `docker compose build` + `up -d`, polling de containers saudáveis, `caddy validate --config /etc/caddy/Caddyfile`, checagem de ausência de porta `5432` pública + `pg_isready` + `SELECT version();` + `\dt`, testes `curl -sk` HTTPS nas rotas públicas/admin/bloqueadas e `Referrer-Policy`, reinicialização `docker compose restart postgres addon` + readiness e varredura de logs por tokens `st_...`).
2. **[.github/workflows/cloud-validation.yml](file:///e:/SubtitleMe/SubtitleMe/.github/workflows/cloud-validation.yml#L56-L86)** (job `docker-compose-and-caddy-https` em `ubuntu-latest`, acionado manualmente via `workflow_dispatch`) gera segredos efêmeros exclusivos do runner, configura `ADDON_DOMAIN=localhost` / `PUBLIC_BASE_URL=https://localhost`, executa `bash ./scripts/validate-cloud-docker.sh` e faz teardown limpo (`docker compose down -v`).

---

## 4. Limitações e Pendências

- **Nenhuma validação runtime de container Docker foi executada neste host Windows**. Embora o código e os manifestos estejam endurecidos e sem alterações relaxando permissões (`read_only`, `cap_drop: ALL`, `no-new-privileges`, `USER node`), o build real no Linux e o startup conjunto `postgres -> addon -> caddy` aguardam execução via CI (`cloud-validation.yml`) ou VPS/ambiente Linux de teste antes de aprovação final.
