# SubtitleMe — Sprint 32.2: Migration & Compatibility Guide

## 1. Compatibilidade Retroativa (`SERVER_MODE=companion`)

O **Companion Local** (`SERVER_MODE=companion`) permanece **100% funcional e inalterado**:
- Não exige PostgreSQL, `PGHOST`, `DATABASE_URL` ou `subtitleme_kek`.
- Continua usando `127.0.0.1`, `LocalDiscoveryProvider`, `RuntimeSettingsStore` local e `CompanionPersistence` (OS Key Vault + `settings.enc.json` / `providers.enc.json`).
- A dependência `pg` é carregada exclusivamente de forma dinâmica (`await import('pg')` em [pg-pool.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/cloud/pg-pool.ts)) quando a persistência cloud está habilitada; releases standalone locais empacotados via [package-stremio-addon.mjs](file:///E:/SubtitleMe/SubtitleMe/scripts/package-stremio-addon.mjs) não incluem nem importam `pg`.

---

## 2. Migrações Versionadas no Modo Cloud

Em [migrations.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/cloud/migrations.ts), o `PgMigrationRunner` executa migrations determinísticas na inicialização cloud:
1. Garante a tabela `schema_migrations (version, name, checksum, applied_at)`.
2. Verifica o SHA-256 (`computeMigrationChecksum`) de toda migration já aplicada. Em caso de divergência, lança `MigrationChecksumMismatchError` e interrompe a inicialização (*fail-closed*).
3. Aplica cada versão pendente (`001_initial_cloud_schema`) dentro de transação explícita (`BEGIN` ... `COMMIT`, ou `ROLLBACK` automático em falha).

---

## 3. Procedimento de Migração Controlada de Estado Local -> Cloud

Não existe envio automático ou silencioso de arquivos ou chaves locais para o banco remoto:
1. Subir os segredos obrigatórios conforme [deploy/secrets/README.md](file:///E:/SubtitleMe/SubtitleMe/deploy/secrets/README.md):
   - `deploy/secrets/cloud_admin_border_secret`
   - `deploy/secrets/postgres_password`
   - `deploy/secrets/subtitleme_kek` (`openssl rand -base64 32 | tr -d '\r\n'`)
2. Configurar `.env` a partir de [.env.example](file:///E:/SubtitleMe/SubtitleMe/.env.example) (`PUBLIC_BASE_URL`, `PGDATABASE`, `PGUSER`, `CLOUD_OWNER_EMAIL`, `CLOUD_OWNER_NAME`, `CADDY_ADMIN_PASSWORD_HASH`).
3. No boot da stack (`docker compose up`), `ensureOwnerBootstrap()` cria de forma idempotente o usuário proprietário privado e o perfil padrão `Principal`.
4. Acessar `/configure` (atrás da autenticação de borda do Caddy) para:
   - Inserir manualmente chaves BYOK (OpenSubtitles v1, SubDL, Subtitle Sync URL) por perfil — que são imediatamente cifradas com `EnvelopeCipher`.
   - Emitir ou rotacionar os links `/u/:profileToken/manifest.json` de cada perfil.

---

## 4. Backup, Restauração e Recuperação de Falhas de Migração

### Backup seguro (somente volumes/dados criptografados + cofre offline da KEK)
```bash
# Backup lógico consistente do PostgreSQL (contém apenas envelopes cifrados e hashes de token)
docker compose exec -T postgres pg_dump -U "${PGUSER:-subtitleme}" -d "${PGDATABASE:-subtitleme}" --format=custom > backup_subtitleme_$(date +%Y%m%d).dump
```
**Crítico**: O backup do banco **não basta sozinho** — guarde uma cópia offline da KEK (`/run/secrets/subtitleme_kek`) em um cofre de senhas seguro. Sem a KEK original (ou entrada correspondente em `CLOUD_RETIRED_KEKS`), credenciais cifradas não podem ser recuperadas.

### Restauração
```bash
cat backup_subtitleme_YYYYMMDD.dump | docker compose exec -T postgres pg_restore -U "${PGUSER:-subtitleme}" -d "${PGDATABASE:-subtitleme}" --clean --if-exists
```

### Recuperação de migration ou rollback controlado
- **Rollback em desenvolvimento/staging**: `PgMigrationRunner.rollbackTo(0)` executa `downSql` dentro de transação e remove o registro correspondente de `schema_migrations`.
- **Falha durante `migrateUp()`**: Como cada versão executa integralmente dentro de `BEGIN`/`COMMIT`, falhas intermediárias disparam `ROLLBACK`, não deixam esquema pela metade nem marcam a versão como aplicada na tabela `schema_migrations`.
- **Substituição por KMS futuro**: Novas versões de `CLOUD_MIGRATIONS` (`002_...`) devem sempre ser aditivas ou migrar envelopes em lotes usando `EnvelopeCipher.rotateEnvelope()`, sem descartar a KEK anterior até concluir a rotação de todos os registros.
