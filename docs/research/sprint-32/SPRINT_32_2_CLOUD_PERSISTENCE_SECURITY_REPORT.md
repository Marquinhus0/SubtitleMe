# SubtitleMe — Sprint 32.2: Cloud Persistence & Security Report

## 1. Resumo Executivo

A Sprint 32.2 implementou a camada persistente em **PostgreSQL**, **Envelope Encryption (`AES-256-GCM`)**, **isolamento completo por usuário/perfil**, **tokens opacos de perfil (`/u/:profileToken/*`)** e **UI/API BYOK da SubDL** no `/configure`, preservando integralmente o funcionamento local do **Companion** (`SERVER_MODE=companion`).

---

## 2. Estado Inicial Registrado (Git & Ferramentas)

- **Branch / Commit base**: `main` @ `3008320b2ab07c0a7b5b2c46a5e20c48413157df`
- **Preservação**: Nenhuma alteração preexistente, arquivo não rastreado (`artifacts/`, `docs/SPRINT_*`) ou stash (`stash@{0}`) foi descartado, nem foi realizado qualquer `git commit`/`push`/deploy.
- **Dependência adicionada em `@subtitleme/stremio-addon`**: `pg` e `@types/pg` (`8.23.1`), carregada dinamicamente somente quando a persistência PostgreSQL cloud é ativada.

---

## 3. Arquivos Criados e Modificados

### Criados (Código, Infra, Testes e Documentação)
- Persistência PostgreSQL:
  - [db-types.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/cloud/db-types.ts)
  - [pg-pool.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/cloud/pg-pool.ts)
  - [migrations.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/cloud/migrations.ts)
  - [profile-tokens.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/cloud/profile-tokens.ts)
  - [repositories.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/cloud/repositories.ts)
  - [pg-repositories.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/cloud/pg-repositories.ts)
  - [cloud-profile-service.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/cloud/cloud-profile-service.ts)
- Criptografia Envelope & KEK:
  - [cloud-kek-provider.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/security/cloud-kek-provider.ts)
  - [envelope-cipher.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/security/envelope-cipher.ts)
- Testes Sprint 32.2:
  - [in-memory-pg.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/tests/helpers/in-memory-pg.ts)
  - [cloud-persistence-security.test.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/tests/cloud-persistence-security.test.ts)
  - [cloud-profile-isolation.test.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/tests/cloud-profile-isolation.test.ts)
- Relatórios da Sprint 32.2 (`docs/research/sprint-32/`):
  - [SPRINT_32_2_DATABASE_DESIGN.md](file:///E:/SubtitleMe/SubtitleMe/docs/research/sprint-32/SPRINT_32_2_DATABASE_DESIGN.md)
  - [SPRINT_32_2_ENCRYPTION_DESIGN.md](file:///E:/SubtitleMe/SubtitleMe/docs/research/sprint-32/SPRINT_32_2_ENCRYPTION_DESIGN.md)
  - [SPRINT_32_2_PROFILE_ISOLATION.md](file:///E:/SubtitleMe/SubtitleMe/docs/research/sprint-32/SPRINT_32_2_PROFILE_ISOLATION.md)
  - [SPRINT_32_2_MIGRATION_GUIDE.md](file:///E:/SubtitleMe/SubtitleMe/docs/research/sprint-32/SPRINT_32_2_MIGRATION_GUIDE.md)
  - [SPRINT_32_2_SECURITY_REVIEW.md](file:///E:/SubtitleMe/SubtitleMe/docs/research/sprint-32/SPRINT_32_2_SECURITY_REVIEW.md)
  - [SPRINT_32_2_CLOUD_PERSISTENCE_SECURITY_REPORT.md](file:///E:/SubtitleMe/SubtitleMe/docs/research/sprint-32/SPRINT_32_2_CLOUD_PERSISTENCE_SECURITY_REPORT.md)

### Modificados
- [runtime-settings.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/config/runtime-settings.ts) (exporta `ALLOWED_SETTING_KEYS`)
- [subtitles-handler.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/addon/subtitles-handler.ts) (suporte a `sessionScope` para isolamento do `GeneratedSubtitleCache`)
- [subdl-discovery-provider.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/discovery/subdl-discovery-provider.ts) (`probeConnection()`)
- [companion-auth.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/companion/companion-auth.ts) (sessões isoladas indexadas por SHA-256 + `revokeRequestSession()`)
- [companion-routes.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/companion/companion-routes.ts) (`/companion/profiles*`, persistência/credenciais/testes escopados por perfil, suporte SubDL UI e limpeza explícita)
- [configure-page.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/configure/configure-page.ts) (barra de perfis cloud + cartão SubDL BYOK protegido + remoção explícita de chaves)
- [routes.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/server/routes.ts) (rotas públicas `/u/:profileToken/manifest.json` e `/u/:profileToken/subtitles/...`)
- [server.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/server/server.ts) (integração `cloudProfileService`, `onClose`, fallback raiz sem credenciais de banco)
- [index.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/index.ts) (boot cloud fail-closed com KEK + PostgreSQL + migrations + graceful close)
- Infra & Build: [vite.config.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/vite.config.ts), [apps/stremio-addon/package.json](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/package.json), [pnpm-lock.yaml](file:///E:/SubtitleMe/SubtitleMe/pnpm-lock.yaml), [Dockerfile](file:///E:/SubtitleMe/SubtitleMe/Dockerfile), [docker-compose.yml](file:///E:/SubtitleMe/SubtitleMe/docker-compose.yml), [Caddyfile](file:///E:/SubtitleMe/SubtitleMe/deploy/caddy/Caddyfile), [.env.example](file:///E:/SubtitleMe/SubtitleMe/.env.example), [deploy/secrets/README.md](file:///E:/SubtitleMe/SubtitleMe/deploy/secrets/README.md)
- Teste Sprint 32.1 atualizado para o novo comportamento Sprint 32.2: [cloud-infrastructure.test.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/tests/cloud-infrastructure.test.ts)

---

## 4. Resultados de Verificação

| Verificação | Resultado | Observações |
|---|---|---|
| `corepack.cmd pnpm -r --if-present typecheck` | **Passou** (0 erros) | Todos os pacotes e apps (`tsc --noEmit` + `vue-tsc --noEmit`) compilaram sem erros |
| `corepack.cmd pnpm --filter @subtitleme/stremio-addon build` | Passou (`509.83 kB` / `122.96 kB gzip`) | Bundle SSR ESM em [dist/index.mjs](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/dist/index.mjs) |
| `.\node_modules\.bin\eslint.cmd apps packages tests scripts` | Passou (`0` erros, `0` warnings) | Lint estrito sobre código-fonte e testes |
| `.\node_modules\.bin\vitest.cmd run` | **48/48 arquivos**, **256 passed \| 1 skipped** (`257` total) | O `1 skipped` é pré-existente em `release-readiness.test.ts`. Suites `cloud-persistence-security.test.ts` (8/8) e `cloud-profile-isolation.test.ts` (3/3) 100% aprovadas |
| PostgreSQL 17 real / Docker Compose up | **`NOT_EXECUTED`** | `docker`, `psql` e `postgres` ausentes no host Windows |

---

## 5. Próximos Passos Sugeridos (Pós-Revisão)

- Após aprovação desta sprint e em ambiente Linux com Docker Engine:
  1. Gerar os três segredos em `deploy/secrets/` (`cloud_admin_border_secret`, `postgres_password`, `subtitleme_kek`).
  2. Validar `docker compose up -d --build` e confirmar `/health`, `/ready`, migrations `001_initial_cloud_schema`, criação/rotação de perfis em `/configure` e fluxo real no Stremio em `/u/:profileToken/manifest.json`.
  3. Planejar Sprint 32.3 (onboarding/autenticação multiusuário definitiva e integração opcional com KMS em nuvem).
