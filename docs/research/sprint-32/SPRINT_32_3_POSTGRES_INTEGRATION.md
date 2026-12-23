# SubtitleMe — Sprint 32.3: PostgreSQL 17 Real Integration Validation

**Data:** 06/12/2026  
**Status Geral:** **`NOT_EXECUTED` no host atual** *(Docker Desktop, `psql`, `postgres`, `pg_ctl`, `initdb` e distros WSL2 ausentes no Windows; suíte real contra PostgreSQL 17 preparada e pronta em [postgres-real.integration.test.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/tests/postgres-real.integration.test.ts), ignorada explicitamente quando `SUBTITLEME_TEST_DATABASE_URL` não está definida — jamais substituída por `in-memory-pg.ts`).*

---

## 1. Diagnóstico do Ambiente de Execução

Verificação executada no host Windows:
- `Get-Command docker,wsl,psql,postgres,pg_ctl,initdb,podman` -> apenas `C:\WINDOWS\system32\wsl.exe`.
- `wsl.exe --status` / `wsl.exe -l -v` -> *"O Subsistema do Windows para Linux não está instalado."*
- `C:\Program Files\PostgreSQL` e `C:\Program Files\Docker` -> inexistentes.

Em cumprimento estrito à regra da Sprint 32.3, os testes com [in-memory-pg.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/tests/helpers/in-memory-pg.ts) **não são contabilizados** como validação contra PostgreSQL 17 real.

---

## 2. Matriz dos 10 Requisitos de PostgreSQL 17 Real

Suíte criada em [postgres-real.integration.test.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/tests/postgres-real.integration.test.ts) (guardada por `describe.skipIf(!REAL_PG_URL)`):

| # | Requisito da Sprint 32.3 | Cobertura Implementada na Suíte Real PG | Status neste Host |
|---|---|---|---|
| 1 | Inicialização com banco vazio | `PgMigrationRunner.rollbackTo(0)` + limpeza inicial antes do `migrateUp()` | **`NOT_EXECUTED`** |
| 2 | Aplicação das migrations | `001_initial_cloud_schema` aplicada via `PgMigrationRunner.migrateUp()` | **`NOT_EXECUTED`** |
| 3 | Verificação de checksums | `MigrationChecksumMismatchError` testado alterando SQL da migration `1` | **`NOT_EXECUTED`** |
| 4 | Reinicialização com schema atualizado | Segunda chamada de `migrateUp()` validando `appliedVersions: []` | **`NOT_EXECUTED`** |
| 5 | Integridade de índices e constraints | Testa `uq_profiles_user_name`, `chk_provider_credentials_envelope_complete` e constraints em SQL real | **`NOT_EXECUTED`** |
| 6 | Operações transacionais | Criação multi-entidade, rotação KEK `SELECT ... FOR UPDATE` e tokens | **`NOT_EXECUTED`** |
| 7 | Rollback após falhas | Transação abortada verificando ausência do perfil inserido antes do erro | **`NOT_EXECUTED`** |
| 8 | Provisionamento idempotente do owner | Duas chamadas consecutivas a `ensureOwnerBootstrap()` verificando reutilização sem duplicação | **`NOT_EXECUTED`** |
| 9 | Persistência após reinicialização | `await pool.close()` -> nova instância `PgDatabasePool.create()` + novo `EnvelopeCipher` + novo `CloudProfileService` decifrando credencial | **`NOT_EXECUTED`** |
| 10 | Recuperação após indisponibilidade do banco | `PgDatabasePool.ping()` + fallback transacional (`SELECT ... FOR UPDATE` com pool real); teste em container real via `docker compose restart postgres` em `scripts/validate-cloud-docker.sh` | **`NOT_EXECUTED`** |

---

## 3. Melhoria Real de SQL/Hardening Descoberta na Auditoria

Mesmo sem daemon PostgreSQL ativo, a auditoria do SQL em [pg-repositories.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/cloud/pg-repositories.ts) corrigiu duas lacunas reais:
- **Defesa em profundidade multiusuário em `profile_settings`**: Adicionados `getSettingsForUser(userId, profileId)` (com `INNER JOIN profiles p ON p.id = ps.profile_id WHERE ps.profile_id = $1 AND p.user_id = $2`) e `upsertSettingsForUser(userId, profileId, settings)`.
- **Rotação transacional com bloqueio de linha (`FOR UPDATE`)**: Adicionado `rotateCredentialEnvelopes()` usando `ORDER BY id ASC LIMIT $3 FOR UPDATE` dentro de `executor.transaction(...)`.

---

## 4. Como Executar a Validação Real em Ambiente Linux / Docker

```bash
# 1. Subir PostgreSQL 17 efêmero em Docker para integração
docker run --rm --name subtitleme-pg-test \
  -e POSTGRES_USER=subtitleme \
  -e POSTGRES_PASSWORD=test_password_only \
  -e POSTGRES_DB=subtitleme_test \
  -p 127.0.0.1:54329:5432 \
  -d postgres:17-alpine

# 2. Aguardar pg_isready e rodar a suíte real contra PostgreSQL 17
until docker exec subtitleme-pg-test pg_isready -U subtitleme -d subtitleme_test; do sleep 1; done
SUBTITLEME_TEST_DATABASE_URL="postgresql://subtitleme:test_password_only@127.0.0.1:54329/subtitleme_test" \
  npx vitest run apps/stremio-addon/tests/postgres-real.integration.test.ts

# 3. Encerrar container de teste
docker stop subtitleme-pg-test
```
