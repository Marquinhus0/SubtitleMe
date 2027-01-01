# SubtitleMe — Sprint 32.4: Final Validation & Deployment Readiness Report

**Data:** 06/12/2026  
**Branch / Commit Base:** `main` @ `3008320b2ab07c0a7b5b2c46a5e20c48413157df`  
**Host de Execução:** `Microsoft Windows NT 10.0.26300.0` | Node.js `v24.19.0` | pnpm `12.21.0`  
**Veredito de Prontidão (Seção 10):** **NOT_APPROVED_FOR_DEPLOY (`BLOCKED` por ambiente local Windows sem Docker / PostgreSQL 17 / Caddy / WSL2) — CÓDIGO ENDURECIDO E PIPELINE DE CI PRONTO**

> **Transparência estrita:** Nenhuma verificação marcada como `NOT_EXECUTED` foi considerada aprovação. Como Docker Engine, PostgreSQL 17, Caddy e WSL2 não estão disponíveis neste host Windows, os critérios 1 a 5 (e a comprovação em daemon real dos critérios 6 a 9) **permanecem `NOT_EXECUTED`** e bloqueiam a aprovação final até a execução da suíte em Linux/CI ([.github/workflows/cloud-validation.yml](file:///e:/SubtitleMe/SubtitleMe/.github/workflows/cloud-validation.yml) e [scripts/validate-cloud-docker.sh](file:///e:/SubtitleMe/SubtitleMe/scripts/validate-cloud-docker.sh)).

---

## 1. Resumo das Melhorias e Correções Entregues na Sprint 32.4

*(Sem adição de novas funcionalidades de produto)*:

1. **Correção de autorização fail-closed para `X-SubtitleMe-Profile-Id` e sessões escopadas**:
   - Eliminado fallback silencioso para `defaultProfile` quando `X-SubtitleMe-Profile-Id`, query `?profileId=` ou body `profileId` contém UUID desconhecido ou de outro usuário ([cloud-profile-service.ts](file:///e:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/cloud/cloud-profile-service.ts#L228-L304)).
   - Vinculado o UUID real do usuário proprietário nas sessões emitidas em `/configure` e `/` ([routes.ts](file:///e:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/server/routes.ts)), além de verificação centralizada `resolveAuthenticatedCloudProfile()` e rejeição `403` em conflitos `:id` vs header em [companion-routes.ts](file:///e:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/companion/companion-routes.ts#L89-L110).
2. **Suíte de auditoria de autorização, rotação operacional KEK e segurança diagnóstica de logs**:
   - Adicionada [sprint32-4-authorization-and-audit.test.ts](file:///e:/SubtitleMe/SubtitleMe/apps/stremio-addon/tests/sprint32-4-authorization-and-audit.test.ts) (`3/3 passed`).
3. **Ampliação da suíte real de PostgreSQL 17 e criação de pipeline reproduzível Linux/Docker CI**:
   - Expandida [postgres-real.integration.test.ts](file:///e:/SubtitleMe/SubtitleMe/apps/stremio-addon/tests/postgres-real.integration.test.ts) (`Select version()`, `pg_indexes`, `CHECK`/FK/unique constraints, rollback SQL, 2×2 isolamento, rotação KEK com crash e retomada, indisponibilidade DB `ping() === false`, wrong AAD e `rollbackTo(0)`).
   - Atualizado [scripts/validate-cloud-docker.sh](file:///e:/SubtitleMe/SubtitleMe/scripts/validate-cloud-docker.sh) (9 etapas com HTTPS real contra Caddy `localhost`, checagem de porta 5432, `Referrer-Policy` e varredura de logs) e criado o workflow manual [.github/workflows/cloud-validation.yml](file:///e:/SubtitleMe/SubtitleMe/.github/workflows/cloud-validation.yml).

---

## 2. Comandos Executados Após a Edição Final e Resultados Exatos

| Verificação | Comando Executado | Status | Resultado Observado |
|---|---|---|---|
| **Typecheck Monorepo** | `corepack.cmd pnpm -r --if-present typecheck` | **PASS** | Exit `0` em todos os 9 pacotes (`shared-types`, `landing-page`, `subtitle-core`, `subtitle-parser`, `subtitle-renderer`, `subtitle-storage`, `subtitle-sync`, `stremio-addon`, `chrome-extension`) |
| **Build Bundle Addon** | `corepack.cmd pnpm --filter @subtitleme/stremio-addon build` | **PASS** | `tsc --noEmit && vite build` -> `dist/index.mjs` (`526.07 kB`, gzip `125.97 kB`, 54ms), com `import("pg"` dinâmico na linha `8498` |
| **ESLint (App, Packages, Tests, Scripts)** | `.\node_modules\.bin\eslint.cmd apps packages tests scripts` | **PASS** | Exit `0` (`0` erros, `0` warnings) |
| **Suíte Vitest Completa (Windows Host)** | `.\node_modules\.bin\vitest.cmd run` | **PASS (parcial: 3 skipped)** | **50 passed \| 1 skipped (51 arquivos)**; **264 passed \| 3 skipped (267 testes)** em `14.68s` (`postgres-real.integration.test.ts`: 2 skipped; `release-readiness.test.ts`: 1 skipped) |
| **PostgreSQL 17 Real Integration** | `SUBTITLEME_TEST_DATABASE_URL=... vitest run ...` | **NOT_EXECUTED** | `postgres`/`psql`/`docker`/WSL2 ausentes neste host Windows (`2 skipped`) |
| **Docker Compose & `validate-cloud-docker.sh`** | `docker compose config` / `up -d` / `restart` | **NOT_EXECUTED** | Docker CLI/Engine e WSL2 ausentes |
| **Caddy `caddy validate` & HTTPS Real** | `caddy validate --config /etc/caddy/Caddyfile` / `curl https://...` | **NOT_EXECUTED** | Binário `caddy` e Docker ausentes |

---

## 3. Tabela de Critérios de Aceite (Seção 10)

| # | Critério da Seção 10 | Classificação | Evidência / Motivo Objetivo |
|---|---|---|---|
| 1 | **PostgreSQL 17 real funcionando** | **NOT_EXECUTED** | Daemon PostgreSQL 17 / Docker / WSL2 inexistentes neste host Windows; aguarda Linux CI |
| 2 | **Migrations executadas corretamente** | **NOT_EXECUTED** *(em PG 17 real)* | `PgMigrationRunner` validado apenas com `InMemoryPostgresExecutor` (**PASS** em app); validação em PostgreSQL 17 real pendente |
| 3 | **Docker Compose funcionando** | **NOT_EXECUTED** | `docker compose` não disponível no host; [docker-compose.yml](file:///e:/SubtitleMe/SubtitleMe/docker-compose.yml) e [Dockerfile](file:///e:/SubtitleMe/SubtitleMe/Dockerfile) validados apenas estaticamente |
| 4 | **Caddy validado** | **NOT_EXECUTED** | `caddy validate` não executado; [Caddyfile](file:///e:/SubtitleMe/SubtitleMe/deploy/caddy/Caddyfile) inspecionado estaticamente (**PASS** estático) |
| 5 | **HTTPS funcional no ambiente de teste** | **NOT_EXECUTED** | Testes TLS reais `https://127.0.0.1` via Caddy Local CA pendentes no job `docker-compose-and-caddy-https` |
| 6 | **Persistência comprovada após reinicialização** | **NOT_EXECUTED** *(em PG 17 / `pg_data`)* | **PASS** na camada de processo Node + cipher após restart (`InMemoryPostgresExecutor`); **NOT_EXECUTED** contra container `postgres` reiniciado e volume `pg_data` |
| 7 | **Rotação da KEK comprovada com dados persistidos** | **NOT_EXECUTED** *(em PG 17 real)* | **PASS** completo no ciclo app/HTTP (criação `kek-v1`, restart, `dryRun`, falha lote 2 + retomada, remoção `kek-v1`, entrega `200 OK`) com executor em memória; **NOT_EXECUTED** em PostgreSQL 17 real |
| 8 | **Tokens ausentes dos logs** | **NOT_EXECUTED** *(nos logs Caddy reais)* | **PASS** em `redactSensitiveData` (tokens `st_...`, `/u/...`, queries, URIs PG, `Referrer-Policy: no-referrer`); inspeção em access logs reais JSON do container Caddy pendente |
| 9 | **Isolamento comprovado contra acesso cruzado** | **NOT_EXECUTED** *(contra PG 17 real)* | **PASS** nos testes HTTP + DB em memória (2×2 multiusuário + zero-trust `X-SubtitleMe-Profile-Id` + `StremioOpenSubtitlesV3Provider` cache); execução SQL contra PostgreSQL 17 real pendente |
| 10 | **Companion local preservado** | **PASS** | Executado nativamente neste host Windows sem Postgres/Docker (`companion.test.ts` 4/4, `persistence.test.ts` 5/5, `persistence-security.test.ts` 11/11 com Windows Credential Manager, `windows-entrypoint-launcher.test.ts` 5/5, `local-file-source.test.ts` 4/4, `package-stremio-addon.test.ts` 6/6; `release-readiness.test.ts` com 4 passed e 1 skipped em `start-companion.sh` via `it.skipIf(process.platform === 'win32')`) |

**Resultado Final do Portão da Sprint 32.4:** **BLOQUEADO / PENDENTE EXECUÇÃO LINUX & DOCKER (`1 PASS completo`, `9 NOT_EXECUTED em infra real`, `0 FAIL`)**. Não autorizado para deploy em VPS antes da conclusão verde da execução Linux.

---

## 4. Limitações, Preservação de Workspace e Riscos Restantes

1. **Preservação do workspace**:
   - `stash@{0}: On sprint-29-7-1-security-hardening: sprint-29-7-1 local edits`, arquivos não rastreados preexistentes (`artifacts/`, `docs/SPRINT_*`), `apps/chrome-extension/` e launchers Windows foram integralmente preservados.
   - Nenhum commit, push, tag, release, deploy VPS ou exposição pública foi realizado.
2. **Riscos restantes até execução em Linux / CI**:
   - Comportamento real do filtro JSON de logs `format filter` no Caddy `2-alpine` durante `caddy validate`.
   - Locks `SELECT ... FOR UPDATE`, tipos `JSONB`, índices parciais (`uq_profiles_default_per_user`) e pooling/timeout em daemon `postgres:17-alpine` real.
   - Startup ordenado `postgres -> addon -> caddy`, `read_only: true` com `/tmp` `tmpfs` sob carga real no Linux e latência de graceful shutdown dentro de `stop_grace_period: 15s`.
   - Comportamento de provedores externos (OpenSubtitles v3/v1, SubDL) a partir de IP de VPS (fora do escopo de smoke sem credenciais reais).

---

## 5. Entregáveis da Sprint 32.4

- [SPRINT_32_4_POSTGRES_REAL_VALIDATION.md](file:///e:/SubtitleMe/SubtitleMe/docs/research/sprint-32/SPRINT_32_4_POSTGRES_REAL_VALIDATION.md)
- [SPRINT_32_4_DOCKER_COMPOSE_VALIDATION.md](file:///e:/SubtitleMe/SubtitleMe/docs/research/sprint-32/SPRINT_32_4_DOCKER_COMPOSE_VALIDATION.md)
- [SPRINT_32_4_CADDY_HTTPS_VALIDATION.md](file:///e:/SubtitleMe/SubtitleMe/docs/research/sprint-32/SPRINT_32_4_CADDY_HTTPS_VALIDATION.md)
- [SPRINT_32_4_KEK_OPERATIONAL_VALIDATION.md](file:///e:/SubtitleMe/SubtitleMe/docs/research/sprint-32/SPRINT_32_4_KEK_OPERATIONAL_VALIDATION.md)
- [SPRINT_32_4_SECURITY_INTEGRATION_REPORT.md](file:///e:/SubtitleMe/SubtitleMe/docs/research/sprint-32/SPRINT_32_4_SECURITY_INTEGRATION_REPORT.md)
- [SPRINT_32_4_FINAL_REPORT.md](file:///e:/SubtitleMe/SubtitleMe/docs/research/sprint-32/SPRINT_32_4_FINAL_REPORT.md)

**Próximo passo recomendado ao proprietário:** Executar em um host Linux com Docker (ou após versionar este branch no GitHub via `workflow_dispatch` em [.github/workflows/cloud-validation.yml](file:///e:/SubtitleMe/SubtitleMe/.github/workflows/cloud-validation.yml)) a validação completa de PostgreSQL 17, Docker Compose e Caddy HTTPS antes de avançar para a Sprint 32.5. Trabalho interrompido aguardando sua revisão.
