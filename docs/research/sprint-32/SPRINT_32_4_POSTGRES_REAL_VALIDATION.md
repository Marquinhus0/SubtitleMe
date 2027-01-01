# SubtitleMe — Sprint 32.4: PostgreSQL 17 Real Validation Report

**Data:** 06/12/2026  
**Branch / Commit Base:** `main` @ `3008320b2ab07c0a7b5b2c46a5e20c48413157df`  
**Host de Execução:** Windows 11 (`Microsoft Windows NT 10.0.26300.0`), Node.js `v24.19.0`, pnpm `12.21.0`  
**Status Geral (PostgreSQL 17 Real):** **NOT_EXECUTED** *(bloqueado localmente por ausência de PostgreSQL 17, Docker Engine, Podman e WSL2)*  
**Status de Código / Preparação / CI Reproduzível:** **PASS**

---

## 1. Disponibilidade do Ambiente e Classificação Honesta

| Componente Verificado | Comando Executado | Resultado | Status |
|---|---|---|---|
| Binários `psql` / `postgres` / `docker` | `Get-Command docker,psql,caddy -ErrorAction SilentlyContinue` | Nenhum binário disponível no `PATH` | **NOT_EXECUTED** *(ausente)* |
| WSL2 / Linux local | `wsl.exe --status` | Erro: `O Subsistema do Windows para Linux não está instalado.` | **NOT_EXECUTED** *(ausente)* |
| Suíte [postgres-real.integration.test.ts](file:///e:/SubtitleMe/SubtitleMe/apps/stremio-addon/tests/postgres-real.integration.test.ts) | `.\node_modules\.bin\vitest.cmd run` | `2 tests \| 2 skipped` (`describe.skipIf(!REAL_PG_URL)`) | **NOT_EXECUTED** *(sem fallback para `in-memory-pg.ts`)* |

Conforme exigência da Sprint 32.4 (Seção 10), resultados obtidos com o executor SQL em memória ([in-memory-pg.ts](file:///e:/SubtitleMe/SubtitleMe/apps/stremio-addon/tests/helpers/in-memory-pg.ts)) **não são contabilizados** como aprovação de PostgreSQL 17 real.

---

## 2. Cobertura Preparada na Suíte `postgres-real.integration.test.ts`

Na Sprint 32.4, [postgres-real.integration.test.ts](file:///e:/SubtitleMe/SubtitleMe/apps/stremio-addon/tests/postgres-real.integration.test.ts#L1-L300) foi expandida e validada por `tsc --noEmit` + `eslint` para cobrir integralmente os requisitos da Seção 2 e Seção 8 quando `SUBTITLEME_TEST_DATABASE_URL` apontar para um PostgreSQL 17 ativo:

| Requisito (Seção 2 / Seção 8) | Cenário Implementado na Suíte | Status Local |
|---|---|---|
| Versão PostgreSQL 17 real | `SELECT version() AS version` validando `/PostgreSQL\s+1[7-9]/i` ([L42-L43](file:///e:/SubtitleMe/SubtitleMe/apps/stremio-addon/tests/postgres-real.integration.test.ts#L42-L43)) | **NOT_EXECUTED** |
| Inicialização com banco vazio & migrations | `PgMigrationRunner.rollbackTo(0)` no `beforeAll` + `migrateUp()` -> `appliedVersions: [1]`, `currentVersion: 1` ([L31-L49](file:///e:/SubtitleMe/SubtitleMe/apps/stremio-addon/tests/postgres-real.integration.test.ts#L31-L49)) | **NOT_EXECUTED** |
| Verificação de índices reais em `pg_indexes` | Verificação de `uq_profiles_default_per_user`, `idx_profiles_user_id`, `idx_provider_credentials_user_profile`, `idx_profile_tokens_profile_active`, `idx_profile_tokens_user_id` ([L51-L59](file:///e:/SubtitleMe/SubtitleMe/apps/stremio-addon/tests/postgres-real.integration.test.ts#L51-L59)) | **NOT_EXECUTED** |
| Inicialização com schema já migrado | Segunda chamada `migrateUp()` -> `appliedVersions: []`, `currentVersion: 1` ([L62-L64](file:///e:/SubtitleMe/SubtitleMe/apps/stremio-addon/tests/postgres-real.integration.test.ts#L62-L64)) | **NOT_EXECUTED** |
| Verificação de checksums | Mutação de SQL disparam `MigrationChecksumMismatchError` e recusam boot automático ([L70-L73](file:///e:/SubtitleMe/SubtitleMe/apps/stremio-addon/tests/postgres-real.integration.test.ts#L70-L73)) | **NOT_EXECUTED** |
| Provisionamento idempotente do owner | Duas chamadas a `ensureOwnerBootstrap()` retornando mesmo `owner.id` e `createdOwner === false` na segunda ([L80-L89](file:///e:/SubtitleMe/SubtitleMe/apps/stremio-addon/tests/postgres-real.integration.test.ts#L80-L89)) | **NOT_EXECUTED** |
| Constraints PostgreSQL nativas | Teste negativo de unicidade (`uq_profiles_user_name`) e `CHECK` parcial de envelope (`chk_provider_credentials_envelope_complete`) ([L92-L103](file:///e:/SubtitleMe/SubtitleMe/apps/stremio-addon/tests/postgres-real.integration.test.ts#L92-L103)) | **NOT_EXECUTED** |
| Operações transacionais & rollback SQL | `pool.transaction(...)` inserindo `tx-rollback-profile` seguida de exceção -> ausência confirmada fora da transação ([L106-L118](file:///e:/SubtitleMe/SubtitleMe/apps/stremio-addon/tests/postgres-real.integration.test.ts#L106-L118)) | **NOT_EXECUTED** |
| Isolamento 2 usuários × 2 perfis + tokens hash | Bootstrap Owner (2 perfis) + `User B` (2 perfis), rejeição `403` em `resolveProfileForSession` cruzado, conferência de `profile_tokens.token_hash` ([L120-L171](file:///e:/SubtitleMe/SubtitleMe/apps/stremio-addon/tests/postgres-real.integration.test.ts#L120-L171)) | **NOT_EXECUTED** |
| Rotação KEK com falha e retomada | Preflight sem chave antiga, interrupção simulada no lote 2, retomada, reinício do pool e descriptografia apenas com `kek-v2` ([L173-L265](file:///e:/SubtitleMe/SubtitleMe/apps/stremio-addon/tests/postgres-real.integration.test.ts#L173-L265)) | **NOT_EXECUTED** |
| Indisponibilidade temporária & encerramento de pool | Pool inacessível (`127.0.0.1:1`, `connectionTimeoutMs: 500`) retorna `ping() === false` sem crash, fecha limpo e reabre pool válido ([L228-L246](file:///e:/SubtitleMe/SubtitleMe/apps/stremio-addon/tests/postgres-real.integration.test.ts#L228-L246)) | **NOT_EXECUTED** |
| AAD cruzado + `rollbackTo(0)` | `EnvelopeCipher.decryptSecret` com `userId` incorreto lança `CryptoIntegrityError` + downgrade limpo `rollbackTo(0)` ([L280-L298](file:///e:/SubtitleMe/SubtitleMe/apps/stremio-addon/tests/postgres-real.integration.test.ts#L280-L298)) | **NOT_EXECUTED** |

---

## 3. Verificações Estáticas e de Build Aplicadas ao Módulo PostgreSQL

| Verificação | Arquivo / Artefato | Status | Evidência Direta |
|---|---|---|---|
| DDL Schema & Migrations | [migrations.ts](file:///e:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/cloud/migrations.ts#L31-L137) | **PASS** *(estático)* | Tabelas `users`, `profiles`, `profile_settings`, `provider_credentials`, `profile_tokens`, `schema_migrations`, FK `ON DELETE CASCADE`, `CHECK` completo de envelope |
| Carregamento estritamente dinâmico de `pg` | [pg-pool.ts](file:///e:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/cloud/pg-pool.ts#L190) & `apps/stremio-addon/dist/index.mjs` | **PASS** | Bundle `dist/index.mjs` (`526.07 kB`, gzip `125.97 kB`) preserva `import("pg"` dinâmico na linha `8498` — modo Companion nunca exige `pg` |
| Redação de credenciais PostgreSQL e preservação de erro | [pg-pool.ts](file:///e:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/cloud/pg-pool.ts#L45-L48), [log-redaction.ts](file:///e:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/security/log-redaction.ts#L22) | **PASS** | Redige `postgresql://user:pass@host` -> `postgresql://[REDACTED]@host` preservando `code` (`SQLSTATE`) |
| Encerramento limpo do pool no servidor | [index.ts](file:///e:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/index.ts#L548-L552) | **PASS** *(revisão de código)* | `onClose` limpa `dbHealthTimer`, chama `await dbPool?.close()` e `kekProvider?.zeroize()` |

---

## 4. Alternativa Reproduzível em Linux CI Implementada

Como este host Windows não possui daemon Docker ou PostgreSQL, foi criado o workflow manual [.github/workflows/cloud-validation.yml](file:///e:/SubtitleMe/SubtitleMe/.github/workflows/cloud-validation.yml#L10-L55) (`workflow_dispatch`, job `postgres-and-unit-validation` em `ubuntu-latest` com service container `postgres:17-alpine` e `pg_isready`), pronto para execução reproduzível sem alterar código de produção.

Comando equivalente em qualquer host Linux com PostgreSQL 17:
```bash
export SUBTITLEME_TEST_DATABASE_URL="postgresql://subtitleme:<TEST_PASSWORD>@127.0.0.1:54329/subtitleme_test"
./node_modules/.bin/vitest run apps/stremio-addon/tests/postgres-real.integration.test.ts
```

---

## 5. Limitações e Riscos Restantes (Banco Real)

- **Não executado em daemon PostgreSQL 17 real neste host**: comportamento real de `SELECT ... FOR UPDATE` sob concorrência, planos de execução, performance de `JSONB` e comportamento do `statement_timeout` do driver `pg` permanecem pendentes da execução em Linux CI ou host Docker.
