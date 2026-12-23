# SubtitleMe — Sprint 32.3: Integration Validation & Security Hardening Report

**Data:** 06/12/2026  
**Branch / Commit Base:** `main` @ `3008320b2ab07c0a7b5b2c46a5e20c48413157df`  
**Prontidão Técnica:** **HARDENED & CODE-VERIFIED** — **Pendente execução final contra daemon PostgreSQL 17 real e Docker Engine em ambiente Linux** (`NOT_EXECUTED` neste host Windows por ausência de Docker, PostgreSQL e WSL2). Sem deploy público realizado.

---

## 1. Achados Críticos da Auditoria e Correções Entregues

1. **Rotação transacional de KEK com recuperação pós-interrupção**:
   - Identificamos que [envelope-cipher.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/security/envelope-cipher.ts) implementava rotação pura em memória, mas não havia atualização transacional persistida no banco.
   - Implementados `EnvelopeCipher.canDecryptKeyId()`, `listEncryptedKeyVersions()`, `rotateCredentialEnvelopes()` (`SELECT ... FOR UPDATE` em transações batch-by-batch em [pg-repositories.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/cloud/pg-repositories.ts)), `CloudProfileService.rotateAllStoredCredentials()` com preflight e suporte `dryRun`, além da flag opcional `CLOUD_ROTATE_KEK_ON_BOOT=1` em [index.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/index.ts).
2. **Defesa em profundidade multiusuário em `profile_settings` e métodos `*ForUser`**:
   - Adicionados `getSettingsForUser()` e `upsertSettingsForUser()` com validação `INNER JOIN profiles` / `user_id` em SQL e métodos `*ForUser` em [cloud-profile-service.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/cloud/cloud-profile-service.ts).
3. **Redação centralizada de tokens e endurecimento de `Referrer-Policy` / Caddy**:
   - Criado [log-redaction.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/security/log-redaction.ts) (`redactSensitiveData`) aplicado a `pg-pool.ts`, `routes.ts`, `companion-routes.ts` e `index.ts` (incluindo redação de tokens parciais/completos `st_...`, caminhos `/u/...`, `api_key=...`, `Bearer ...` e URIs PostgreSQL).
   - Adicionado `Referrer-Policy: no-referrer` diretamente nas respostas HTTP do Node.js ([routes.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/server/routes.ts), [companion-routes.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/companion/companion-routes.ts)), `<meta name="referrer" content="no-referrer" />` e `rel="noopener noreferrer"` em [configure-page.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/configure/configure-page.ts), e filtro nativo de logs JSON + remoção de `Referer` em [Caddyfile](file:///E:/SubtitleMe/SubtitleMe/deploy/caddy/Caddyfile).
4. **Testes avançados de validação da Sprint 32.3**:
   - Criado [sprint32-3-hardening-validation.test.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/tests/sprint32-3-hardening-validation.test.ts): ciclo completo de Envelope Encryption pós-reinicialização (3 servidores distintos), falha fechada com KEK ausente/incorreta, rotação transacional de KEK com simulação de falha no Lote 2 e retomada idempotente, redação de logs/headers `Referrer-Policy`, isolamento cruzado **2 usuários × 2 perfis** e auditoria direta do cache em memória do `StremioOpenSubtitlesV3Provider`.
   - Criada suíte real [postgres-real.integration.test.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/tests/postgres-real.integration.test.ts) (guardada por `SUBTITLEME_TEST_DATABASE_URL`, sem usar `in-memory-pg.ts`) e roteiro Linux [scripts/validate-cloud-docker.sh](file:///E:/SubtitleMe/SubtitleMe/scripts/validate-cloud-docker.sh).

---

## 2. Matriz Completa de Resultados (PASS / FAIL / NOT_EXECUTED / BLOCKED)

| Categoria / Verificação | Comando / Escopo | Status | Evidência / Detalhe |
|---|---|---|---|
| **Typecheck Monorepo** | `corepack.cmd pnpm -r --if-present typecheck` | **PASS** | `0` erros em todos os 9 pacotes (`tsc --noEmit` + `vue-tsc --noEmit`) |
| **Build Stremio Addon** | `corepack.cmd pnpm --filter @subtitleme/stremio-addon build` | **PASS** | `dist/index.mjs` (`519.59 kB`, gzip `125.12 kB`), `await import("pg")` estritamente dinâmico (`linha 8431`) |
| **Lint Código-Fonte & Testes** | `.\node_modules\.bin\eslint.cmd apps packages tests scripts` | **PASS** | `0` erros, `0` warnings |
| **Suíte Vitest (Unit + Cloud In-Memory + Isolamento + Companion)** | `.\node_modules\.bin\vitest.cmd run` | **PASS (49 arquivos)** | **261 passed \| 3 skipped** (`50` arquivos no total; zero falhas) |
| **Regressão Companion Local (`SERVER_MODE=companion`)** | `companion.test.ts`, `persistence.test.ts`, `persistence-security.test.ts` (Credential Manager Windows real), `windows-entrypoint-launcher.test.ts`, `package-stremio-addon.test.ts` | **PASS** | 100% operacional sem PostgreSQL, KEK ou `pg` carregado |
| **Isolamento Multi-Usuário (2×2), Tokens & Rotação KEK (Executor SQL em memória)** | `sprint32-3-hardening-validation.test.ts` (5/5), `cloud-profile-isolation.test.ts` (3/3), `cloud-persistence-security.test.ts` (8/8) | **PASS** | Restart recovery, KEK missing/crash recovery, AAD cross-tenant rejection, v3 cache público limpo |
| **PostgreSQL 17 Real (Suíte `postgres-real.integration.test.ts`)** | `SUBTITLEME_TEST_DATABASE_URL=...` (`2` testes, 10 cenários da Seção 5) | **NOT_EXECUTED** *(skipped no Vitest + daemon ausente)* | `postgres`/`psql`/`docker`/WSL2 indisponíveis neste host Windows |
| **Docker Compose Build, Healthcheck, `pg_data`, `caddy validate`** | `./scripts/validate-cloud-docker.sh` / `docker compose up` | **NOT_EXECUTED** | Docker CLI/Engine indisponível neste host Windows |
| **Linux Launcher Shell Test** | `release-readiness.test.ts` (`it.skipIf(process.platform === 'win32')`) | **NOT_EXECUTED** *(1 skipped)* | Ignorado especificamente em host `win32` |
| **FAIL / BLOCKED de código** | — | **0 FAIL / 0 BLOCKED** | Nenhum erro de compilação, lint ou teste falhando |

---

## 3. Riscos Restantes antes de Uso Contínuo em Produção

1. **Execução obrigatória em Linux / Docker antes de uso real**: A integração real com `postgres:17-alpine` (locks `FOR UPDATE`, JSONB real, constraints PostgreSQL nativas e reinicialização real de container com `pg_data`) e `caddy validate` só foram verificadas em código/estática — precisam rodar em servidor Linux ou CI via [scripts/validate-cloud-docker.sh](file:///E:/SubtitleMe/SubtitleMe/scripts/validate-cloud-docker.sh) + [postgres-real.integration.test.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/tests/postgres-real.integration.test.ts).
2. **Provedores externos a partir de IP de VPS**: Bloqueios ocasionais de datacenter no OpenSubtitles v3 ou SubDL devem ser verificados em fumaça na VPS real antes do rollout pessoal.
3. **Autenticação multiusuário pública**: Continua fora de escopo até eventual evolução futura (Fase 1 opera com border auth do Caddy + proprietário privado).

---

## 4. Entregáveis da Sprint 32.3 Criados/Atualizados

- **Documentação (`docs/research/sprint-32/`)**:
  - [SPRINT_32_3_ENCRYPTION_VALIDATION.md](file:///E:/SubtitleMe/SubtitleMe/docs/research/sprint-32/SPRINT_32_3_ENCRYPTION_VALIDATION.md)
  - [SPRINT_32_3_KEY_ROTATION_VALIDATION.md](file:///E:/SubtitleMe/SubtitleMe/docs/research/sprint-32/SPRINT_32_3_KEY_ROTATION_VALIDATION.md)
  - [SPRINT_32_3_TOKEN_SECURITY_AUDIT.md](file:///E:/SubtitleMe/SubtitleMe/docs/research/sprint-32/SPRINT_32_3_TOKEN_SECURITY_AUDIT.md)
  - [SPRINT_32_3_POSTGRES_INTEGRATION.md](file:///E:/SubtitleMe/SubtitleMe/docs/research/sprint-32/SPRINT_32_3_POSTGRES_INTEGRATION.md)
  - [SPRINT_32_3_DOCKER_VALIDATION.md](file:///E:/SubtitleMe/SubtitleMe/docs/research/sprint-32/SPRINT_32_3_DOCKER_VALIDATION.md)
  - [SPRINT_32_3_FINAL_REPORT.md](file:///E:/SubtitleMe/SubtitleMe/docs/research/sprint-32/SPRINT_32_3_FINAL_REPORT.md)
- **Código & Infra endurecidos**:
  - [log-redaction.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/security/log-redaction.ts), [envelope-cipher.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/security/envelope-cipher.ts), [repositories.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/cloud/repositories.ts), [pg-repositories.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/cloud/pg-repositories.ts), [cloud-profile-service.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/cloud/cloud-profile-service.ts), [pg-pool.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/cloud/pg-pool.ts), [routes.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/server/routes.ts), [companion-routes.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/companion/companion-routes.ts), [configure-page.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/configure/configure-page.ts), [index.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/index.ts), [Caddyfile](file:///E:/SubtitleMe/SubtitleMe/deploy/caddy/Caddyfile)
- **Testes & Scripts**:
  - [sprint32-3-hardening-validation.test.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/tests/sprint32-3-hardening-validation.test.ts)
  - [postgres-real.integration.test.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/tests/postgres-real.integration.test.ts)
  - [in-memory-pg.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/tests/helpers/in-memory-pg.ts)
  - [scripts/validate-cloud-docker.sh](file:///E:/SubtitleMe/SubtitleMe/scripts/validate-cloud-docker.sh)

**Aguardando sua revisão e orientações. Nenhuma etapa da Sprint 32.4 foi iniciada.**
