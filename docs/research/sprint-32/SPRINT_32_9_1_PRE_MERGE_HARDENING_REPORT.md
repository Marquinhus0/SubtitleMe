# SubtitleMe — Sprint 32.9.1: Final Pre-Merge Security Hardening Report

- **Repositório:** `Marquinhus0/SubtitleMe`
- **Pull Request:** `#4` (`integration/sprint-32-cloud` → `main`)
- **Branch de trabalho local:** `integration/sprint-32-cloud`
- **Base commit (HEAD):** `a1000d8aabf31cdae2740c21dcf52e9ea12ce7d0`
- **Baseline CI de referência:** GitHub Actions Run `53076782636`
- **Escopo:** Trabalho exclusivamente local (zero commits, zero pushes, zero merge em `main`, zero deploy, `stash@{0}` e arquivos preexistentes preservados).

---

## 1. Avaliação e Resolução dos Achados (R329-01 a R329-07)

| ID | Título | Veredito da Auditoria | Severidade Revisada | Status Local |
|---|---|---|---|---|
| **R329-01** | Token Redaction (`/generated/:token.(vtt\|srt\|ass)` + filtros cumulativos no Caddy) | **CONFIRMED** | **Alta** | **Corrigido localmente** (aguarda validação Caddy/Linux CI) |
| **R329-02** | Concorrência de emissão inicial e rotação de tokens | **CONFIRMED** | **Média-Alta** | **Corrigido localmente** (aguarda teste real PostgreSQL 17 em CI) |
| **R329-03** | Integridade referencial multiusuário (`provider_credentials` e `profile_tokens`) | **CONFIRMED** | **Média-Alta** | **Corrigido localmente** (migration `002` adicionada; `001` intacta) |
| **R329-04** | Rotação operacional de KEK via Docker Compose | **CONFIRMED** | **Média** | **Corrigido localmente** (override opt-in + procedimento documentado) |
| **R329-05** | Build reproduzível do container final (`Dockerfile`) | **CONFIRMED** | **Média** | **Corrigido localmente** (`pnpm deploy --prod --ignore-scripts --offline`) |
| **R329-06** | TLS verificável no script de CI (`--cacert` em vez de `-sk`) | **CONFIRMED** | **Média** | **Corrigido localmente** (aguarda execução Linux/Caddy em CI) |
| **R329-07** | Preservação de `$` no hash bcrypt em `.env.example` | **CONFIRMED** | **Baixa-Média** | **Corrigido localmente** |

### Detalhamento por achado

#### R329-01 — Token Redaction
- **Causa raiz comprovada:**
  1. `deploy/caddy/Caddyfile` continha duas linhas duplicadas `request>uri regexp ...` dentro do bloco `fields { ... }`. Como `fields` é um mapa indexado pelo nome do campo no adapter Caddyfile, múltiplas diretivas `regexp` para `request>uri` não garantem aplicação cumulativa (devem usar `multi_regexp`).
  2. Nem `deploy/caddy/Caddyfile` nem `apps/stremio-addon/src/security/log-redaction.ts` redigiam tokens opacos de `/generated/:token.(vtt|srt|ass)`.
- **Correção aplicada:**
  - `deploy/caddy/Caddyfile`: migrado para `request>uri multi_regexp { ... }` encadeando redação de `/u/<token>` → `/u/[REDACTED_PROFILE_TOKEN]`, `/generated/<token>.(vtt|srt|ass)` → `/generated/[REDACTED_GENERATED_TOKEN].<ext>` e parâmetros sensíveis de query string (`api_key`, `apiKey`, `subdlApiKey`, `bearerToken`, `token`, `secret`, `password`, `kek`).
  - `apps/stremio-addon/src/security/log-redaction.ts`: adicionado `GENERATED_ROUTE_PATTERN` para redigir `/generated/:token.(vtt|srt|ass)` preservando a extensão para diagnóstico.
  - `scripts/validate-cloud-docker.sh`: Etapa `[7/10]` requisita um token opaco inexistente em `/generated/a1b2c3d4e5f60718293a4b5c6d7e8f90.vtt` (esperando `404`) e Etapa `[10/10]` valida presença de `[REDACTED_PROFILE_TOKEN]` **e** `[REDACTED_GENERATED_TOKEN]` e ausência dos tokens brutos nos logs de `addon`, `caddy` e `postgres`.
- **Entrega de legendas:** Inalterada (redação atua apenas na serialização de logs).

#### R329-02 — Concorrência de tokens
- **Causa raiz comprovada:**
  1. `CloudProfileService.issueInitialTokenIfNoneActiveForUser()` realizava `listByProfile()` + `createToken()` fora de transação (race check-then-act permitindo emissão inicial duplicada sob concorrência).
  2. `PgProfileTokenRepository.rotateActiveTokens()` executava `UPDATE` + `INSERT` sem bloquear a linha pai em `profiles` (`FOR UPDATE`). Sob `READ COMMITTED`, duas rotações simultâneas podiam enxergar apenas linhas antigas e deixar dois tokens ativos.
- **Correção aplicada:**
  - `apps/stremio-addon/src/cloud/repositories.ts`: adicionado `createInitialTokenIfNoneActive` à interface `ProfileTokenRepository`.
  - `apps/stremio-addon/src/cloud/pg-repositories.ts`:
    - `createInitialTokenIfNoneActive`: transação com `SELECT id FROM profiles WHERE id = $1 AND user_id = $2 FOR UPDATE`, verificação de token ativo (`revoked_at IS NULL`) e `INSERT` atômico.
    - `rotateActiveTokens`: adicionado `SELECT id FROM profiles WHERE id = $1 AND user_id = $2 FOR UPDATE` no início da transação antes do `UPDATE`/`INSERT`.
  - `apps/stremio-addon/src/cloud/cloud-profile-service.ts`: `issueInitialTokenIfNoneActiveForUser()` delega atomicamente para `this.repos.tokens.createInitialTokenIfNoneActive(...)`.
  - Nota de contrato: optou-se por `FOR UPDATE` na linha pai `profiles` (em vez de alterar a semântica de `createToken()`) para preservar compatibilidade com fluxos que eventualmente criam múltiplos tokens deliberadamente.

#### R329-03 — Integridade referencial multiusuário
- **Causa raiz comprovada:**
  1. Na migration `001_initial_cloud_schema`, `provider_credentials` e `profile_tokens` possuíam FKs independentes para `users(id)` e `profiles(id)`, sem garantia de banco de que `user_id` pertence ao mesmo dono de `profile_id`.
  2. `PgProviderCredentialRepository.upsertEncryptedCredential()` usava `ON CONFLICT (profile_id, provider) DO UPDATE` sem cláusula `WHERE provider_credentials.user_id = EXCLUDED.user_id`.
- **Correção aplicada:**
  - **Migration `001_initial_cloud_schema` preservada integralmente** (checksum SHA-256 inalterado).
  - `apps/stremio-addon/src/cloud/migrations.ts`: adicionada **migration `2` (`002_composite_user_profile_fks`)** criando:
    - `CONSTRAINT uq_profiles_id_user_id UNIQUE (id, user_id)` em `profiles`;
    - `CONSTRAINT fk_provider_credentials_profile_user FOREIGN KEY (profile_id, user_id) REFERENCES profiles(id, user_id) ON DELETE CASCADE`;
    - `CONSTRAINT fk_profile_tokens_profile_user FOREIGN KEY (profile_id, user_id) REFERENCES profiles(id, user_id) ON DELETE CASCADE`;
    - `downSql` reversível removendo as 3 constraints em ordem inversa.
  - `apps/stremio-addon/src/cloud/pg-repositories.ts`:
    - `upsertEncryptedCredential`: adicionada cláusula `WHERE provider_credentials.user_id = EXCLUDED.user_id` (retornando 0 linhas e falhando via `requireFirstRow` em conflito cross-user).
    - `resolveActiveByPlaintextToken`: reforçado `INNER JOIN profiles p ON p.id = t.profile_id AND p.user_id = t.user_id`.
  - `scripts/validate-cloud-docker.sh`: atualizado esperado de `schema_migrations` para `MIG_VER == "2"`.

#### R329-04 — Rotação operacional de KEK
- **Causa raiz comprovada:** `docker-compose.yml` não repassava `CLOUD_RETIRED_KEKS_FILE` nem `CLOUD_ROTATE_KEK_ON_BOOT` ao serviço `addon`.
- **Correção aplicada:**
  - `docker-compose.yml`: adicionadas `CLOUD_RETIRED_KEKS_FILE: ${CLOUD_RETIRED_KEKS_FILE:-}` e `CLOUD_ROTATE_KEK_ON_BOOT: ${CLOUD_ROTATE_KEK_ON_BOOT:-0}` (sem quebrar startup padrão quando não há KEK aposentada).
  - `deploy/docker-compose.kek-rotation.yml` (novo): override opt-in que monta `./deploy/secrets/subtitleme_retired_keks` em `/run/secrets/subtitleme_retired_keks`, define `CLOUD_RETIRED_KEKS_FILE` e `CLOUD_ROTATE_KEK_ON_BOOT: "1"`.
  - `deploy/secrets/README.md`: documentado o procedimento completo (backup → stage → rotação via override → verificação em `provider_credentials` → remoção segura da KEK antiga).

#### R329-05 — Build reproduzível
- **Causa raiz comprovada:** `Dockerfile` gerava um `/app/standalone/package.json` sintético com ranges (`^1.6.10`, `^8.23.1`) e executava `npm install --omit=dev --no-audit --no-fund --ignore-scripts` sem lockfile.
- **Correção aplicada:**
  - `Dockerfile`: substituído por `pnpm --filter @subtitleme/stremio-addon deploy --prod --ignore-scripts --offline /app/standalone`, seguido de limpeza de `src`, `tests`, `tsconfig.json` e `vite.config.ts` e cópia de `dist/index.mjs`.
  - Validado localmente com `corepack.cmd pnpm --filter @subtitleme/stremio-addon deploy --prod --ignore-scripts --offline` contra o lockfile do monorepo (`131 entries` verificadas contra supply-chain policies, `reused 128, downloaded 0, added 131`, zero devDependencies, overrides de `pnpm-workspace.yaml` preservados).

#### R329-06 — TLS verificável
- **Causa raiz comprovada:** `scripts/validate-cloud-docker.sh` utilizava `curl -sk` para todas as chamadas HTTPS locais ao Caddy.
- **Correção aplicada:**
  - `scripts/validate-cloud-docker.sh`: exporta `/data/caddy/pki/authorities/local/root.crt` do container `caddy` para arquivo temporário (`mktemp`, removido via `trap EXIT`), substitui `curl -sk` por `curl -s --cacert "$CADDY_ROOT_CA"` e adiciona verificação negativa garantindo que `curl` sem `--cacert` rejeita o certificado interno.

#### R329-07 — Configuração bcrypt em `.env.example`
- **Causa raiz comprovada:** `.env.example` definia `CADDY_ADMIN_PASSWORD_HASH=$2a$14$REPLACE_WITH_REAL_CADDY_BCRYPT_HASH` sem aspas simples, sujeito a interpolação de `$` pelo parser `.env` do Docker Compose.
- **Correção aplicada:**
  - `.env.example`: alterado para `CADDY_ADMIN_PASSWORD_HASH='$2a$14$REPLACE_WITH_REAL_CADDY_BCRYPT_HASH'` com comentário explicando o motivo. Nenhuma credencial real foi adicionada.

---

## 2. Testes Adicionados e Atualizados

- `apps/stremio-addon/tests/helpers/in-memory-pg.ts`: suporte à migration `002` (`up`/`down`), verificação de `SELECT id FROM profile_tokens ... LIMIT 1`, FKs compostas `(profile_id, user_id)` e `WHERE provider_credentials.user_id = EXCLUDED.user_id`.
- `apps/stremio-addon/tests/cloud-persistence-security.test.ts`: atualizado ciclo de migrations para `[1, 2]` / `2` / `[2, 1]` mantendo teste de drift de checksum na migration `001`.
- `apps/stremio-addon/tests/postgres-real.integration.test.ts`:
  - atualizado ciclo de migrations para `[1, 2]` / `2` / `[2, 1]` e asserção do índice `uq_profiles_id_user_id`;
  - adicionado teste real PostgreSQL 17 cobrindo **R329-02** (`Promise.all` em `issueInitialTokenIfNoneActiveForUser` gerando exatamente 1 token ativo, e `Promise.all` em `rotateProfileTokenForUser` mantendo exatamente 1 ativo e 3 revogados) e **R329-03** (rejeição SQL direta de `(userB, profA)` em `provider_credentials` e `profile_tokens`, além de rejeição de upsert cross-user).
- `apps/stremio-addon/tests/sprint32-4-authorization-and-audit.test.ts`:
  - ampliado teste de `redactSensitiveData` para cobrir `/generated/:token.(vtt|srt|ass)`;
  - adicionado teste validando `request>uri multi_regexp` no `Caddyfile` e aspas simples em `.env.example`.
- Asserções estáticas atualizadas para refletir o novo endurecimento em:
  - `apps/stremio-addon/tests/cloud-infrastructure.test.ts` (`deploy --prod --ignore-scripts --offline`);
  - `apps/stremio-addon/tests/cloud-profile-isolation.test.ts` (`pnpm --filter @subtitleme/stremio-addon deploy --prod --ignore-scripts --offline`);
  - `apps/stremio-addon/tests/sprint32-3-hardening-validation.test.ts` (`request>uri multi_regexp` + `REDACTED_GENERATED_TOKEN`).

---

## 3. Resultados das Validações Executadas

Ambiente local: Windows (`Node v24.19.0`, `pnpm 12.21.0`). Sem `docker`, `psql`/`postgres`, `caddy` ou WSL2 instalados localmente.

| Verificação | Status | Detalhes / Evidência |
|---|---|---|
| Typecheck completo (9 pacotes) | **PASS** | `corepack.cmd pnpm -r --if-present typecheck` — exit 0 |
| Build `@subtitleme/stremio-addon` | **PASS** | `dist/index.mjs` (`529.18 kB │ gzip: 126.41 kB`) — exit 0 |
| ESLint (`apps packages tests scripts`) | **PASS** | `eslint.cmd` — exit 0 (0 erros / 0 warnings) |
| Suíte Vitest completa | **PASS** | `51 passed \| 1 skipped (52)`, `273 passed \| 4 skipped (277)` — exit 0 |
| Regressão Companion & Windows Credential Manager | **PASS** | `persistence-security.test.ts` (11/11, round-trip real Windows Credential Manager em `5428ms`) |
| `pnpm deploy --prod --ignore-scripts --offline` (R329-05) | **PASS** | `131 entries` validadas contra lockfile, `reused 128, downloaded 0, added 131` |
| `git diff --check` | **PASS** | Exit 0 (nenhum problema de whitespace) |
| Integração PostgreSQL 17 real (R329-02 / R329-03) | **NOT_EXECUTED** | `postgres-real.integration.test.ts` skipped (3 testes); requer `SUBTITLEME_TEST_DATABASE_URL` em Linux CI |
| Docker Compose + Build da imagem `Dockerfile` | **NOT_EXECUTED** | `docker` indisponível no host Windows |
| `caddy validate` + `multi_regexp` em execução real (R329-01) | **NOT_EXECUTED** | `caddy` / `docker` indisponíveis no host Windows |
| HTTPS com `--cacert` e rejeição de cert inválido (R329-06) | **NOT_EXECUTED** | Requer stack Caddy ativa em Linux CI |
| Rotação operacional de KEK via override Compose (R329-04) | **NOT_EXECUTED** | Lógica unitária/em-memória aprovada; execução real em Compose requer Linux CI |

---

## 4. Resumo do Diff Local

`git diff --stat`:
- **18 arquivos rastreados modificados** (`367 insertions(+)`, `37 deletions(-)`):
  - `.env.example`
  - `Dockerfile`
  - `apps/stremio-addon/src/cloud/cloud-profile-service.ts`
  - `apps/stremio-addon/src/cloud/migrations.ts`
  - `apps/stremio-addon/src/cloud/pg-repositories.ts`
  - `apps/stremio-addon/src/cloud/repositories.ts`
  - `apps/stremio-addon/src/security/log-redaction.ts`
  - `apps/stremio-addon/tests/cloud-infrastructure.test.ts`
  - `apps/stremio-addon/tests/cloud-persistence-security.test.ts`
  - `apps/stremio-addon/tests/cloud-profile-isolation.test.ts`
  - `apps/stremio-addon/tests/helpers/in-memory-pg.ts`
  - `apps/stremio-addon/tests/postgres-real.integration.test.ts`
  - `apps/stremio-addon/tests/sprint32-3-hardening-validation.test.ts`
  - `apps/stremio-addon/tests/sprint32-4-authorization-and-audit.test.ts`
  - `deploy/caddy/Caddyfile`
  - `deploy/secrets/README.md`
  - `docker-compose.yml`
  - `scripts/validate-cloud-docker.sh`
- **2 novos arquivos:**
  - `deploy/docker-compose.kek-rotation.yml`
  - `docs/research/sprint-32/SPRINT_32_9_1_PRE_MERGE_HARDENING_REPORT.md`
- `apps/stremio-addon/bin/start-companion.sh`: apenas aviso LF/CRLF preexistente no working tree Windows (não modificado).

---

## 5. Riscos Residuais

1. **Validação Linux real pendente:** As correções **R329-01** (`multi_regexp` no Caddy), **R329-02** (`FOR UPDATE` sob concorrência real no PostgreSQL 17), **R329-03** (migration `002` + FKs compostas no PG17), **R329-05** (build do container `Dockerfile` com `pnpm deploy --prod --ignore-scripts --offline`) e **R329-06** (`--cacert` contra CA interna do Caddy) ainda **não** foram executadas em Linux/Docker/PG17 real.
2. **Override de rotação de KEK:** `deploy/docker-compose.kek-rotation.yml` ainda precisa ser testado ao vivo com `docker compose -f docker-compose.yml -f deploy/docker-compose.kek-rotation.yml config` e uma execução de rotação real com segredos descartáveis.
3. **Execução do `validate-cloud-docker.sh`:** Validar que a linha `if ! echo "$CADDY_LOGS" | grep -q '\[REDACTED_GENERATED_TOKEN\]';` e a verificação de TLS negativo se comportam exatamente como esperado no runner Ubuntu do GitHub Actions.

---

## 6. Parecer GO / NO-GO

**NO-GO para merge imediato em `main`** (e **GO para solicitar autorização de commit/push em `integration/sprint-32-cloud`**).

Motivo objetivo: todas as 7 correções foram implementadas e validadas localmente com **zero falhas** (`typecheck`, `build`, `eslint`, `vitest` 273/273 executados, `pnpm deploy --offline`), mas 5 verificações de infraestrutura real (**PostgreSQL 17**, **Docker build**, **Caddy `multi_regexp`**, **TLS `--cacert`** e **rotação Compose**) permanecem `NOT_EXECUTED` neste host Windows.

Próximo passo recomendado (aguardando autorização expressa):
1. Commit + push dos arquivos da Sprint 32.9.1 exclusivamente para `integration/sprint-32-cloud` (sem alterar `main` nem `validation/sprint-32-cloud`).
2. Acompanhar os 2 jobs do GitHub Actions na PR `#4` para confirmar `PASS` real em PostgreSQL 17, Docker Compose e Caddy HTTPS com `--cacert`.
3. Somente após o novo `PASS` remoto, reavaliar `GO` para merge da PR `#4`.
