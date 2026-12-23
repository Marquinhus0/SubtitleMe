# SubtitleMe — Sprint 32.2: Database Design (PostgreSQL)

## 1. Objetivo e Princípios Arquiteturais

A camada de persistência cloud do SubtitleMe usa **PostgreSQL 17** (`postgres:17-alpine`) exclusivamente no modo `SERVER_MODE=cloud`, sem acoplar regras de domínio a APIs proprietárias do driver (`pg`) e preservando o **Companion Local** (`SERVER_MODE=companion`) 100% independente de banco relacional.

Princípios adotados:
- **Abstração via contratos SQL**: O módulo de domínio (`CloudProfileService`) interage exclusivamente com as interfaces em [repositories.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/cloud/repositories.ts), implementadas sobre [db-types.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/cloud/db-types.ts) (`SqlClient` / `SqlExecutor`).
- **Isolamento de rede**: O serviço `postgres` em [docker-compose.yml](file:///E:/SubtitleMe/SubtitleMe/docker-compose.yml) conecta-se apenas à rede interna (`internal`), sem mapeamento de porta `5432` para o host.
- **Zero segredos em texto puro**: Credenciais de provedores são gravadas apenas como envelope criptografado `AES-256-GCM`; tokens Stremio são gravados apenas como digest SHA-256 (`token_hash`).
- **Zero logs sensíveis**: [pg-pool.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/cloud/pg-pool.ts) sanitiza mensagens de erro com `[REDACTED]` antes de relançar ou registrar falhas de conexão/transação.

---

## 2. Diagrama Entidade-Relacionamento

```mermaid
erDiagram
  users ||--o{ profiles : owns
  profiles ||--|| profile_settings : has
  profiles ||--o{ provider_credentials : holds
  profiles ||--o{ profile_tokens : authenticates
  users ||--o{ provider_credentials : scoped_by
  users ||--o{ profile_tokens : owns
  profile_tokens |o--o| profile_tokens : rotated_from

  users {
    text id PK
    text email UK
    text display_name
    text role
    text status
    timestamptz created_at
    timestamptz updated_at
  }

  profiles {
    text id PK
    text user_id FK
    text name
    boolean is_default
    timestamptz created_at
    timestamptz updated_at
  }

  profile_settings {
    text profile_id PK
    jsonb settings_json
    timestamptz updated_at
  }

  provider_credentials {
    text id PK
    text user_id FK
    text profile_id FK
    text provider
    boolean enabled
    integer envelope_version
    text key_id
    text encrypted_dek
    text dek_iv
    text dek_tag
    text ciphertext
    text iv
    text auth_tag
    timestamptz created_at
    timestamptz updated_at
  }

  profile_tokens {
    text id PK
    text user_id FK
    text profile_id FK
    text token_hash UK
    text token_hint
    text label
    timestamptz created_at
    timestamptz last_used_at
    timestamptz revoked_at
    text rotated_from_token_id FK
  }

  schema_migrations {
    integer version PK
    text name
    text checksum
    timestamptz applied_at
  }
```

---

## 3. Tabelas, Constraints e Índices (`001_initial_cloud_schema`)

Definido em [migrations.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/cloud/migrations.ts):

1. **`users`**
   - `role CHECK (role IN ('owner', 'user'))`
   - `status CHECK (status IN ('active', 'disabled'))`
   - `email TEXT NOT NULL UNIQUE` (normalizado em lowercase).
   - **Provisionamento inicial**: controlado via `ensureOwnerBootstrap()` usando `CLOUD_OWNER_EMAIL` e `CLOUD_OWNER_NAME`, sem cadastro público ou recuperação pública de senha nesta sprint.

2. **`profiles`**
   - Um usuário pode possuir múltiplos perfis (`user_id REFERENCES users(id) ON DELETE CASCADE`).
   - `CONSTRAINT uq_profiles_user_name UNIQUE (user_id, name)`: impede nomes duplicados por usuário.
   - `INDEX idx_profiles_user_id ON profiles(user_id)`.
   - **Índice parcial único**: `CREATE UNIQUE INDEX uq_profiles_default_per_user ON profiles(user_id) WHERE is_default = TRUE` garante que cada usuário tenha no máximo um perfil padrão.
   - A exclusão do último perfil restante do usuário é bloqueada na camada de repositório (`deleteProfile`).

3. **`profile_settings`**
   - `profile_id TEXT PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE`.
   - `settings_json JSONB NOT NULL DEFAULT '{}'::jsonb`.
   - Armazena exclusivamente preferências não-sensíveis filtradas por `ALLOWED_SETTING_KEYS` via `sanitizeProfileSettingsObject()` em [pg-repositories.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/cloud/pg-repositories.ts). Chaves/URLs nunca são gravadas nesta tabela.

4. **`provider_credentials`**
   - `provider CHECK (provider IN ('opensubtitles_v1', 'subdl', 'subtitle_sync', 'opensubtitles_v3'))`.
   - `CONSTRAINT uq_provider_credentials_profile_provider UNIQUE (profile_id, provider)`.
   - `CONSTRAINT chk_provider_credentials_envelope_complete CHECK (...)`: garante atomicidade estrutural — ou todas as 8 colunas do envelope criptográfico são `NULL` (ex.: `opensubtitles_v3` sem segredo ou chave removida), ou todas as 8 são `NOT NULL`.
   - `INDEX idx_provider_credentials_user_profile ON provider_credentials(user_id, profile_id)`.

5. **`profile_tokens`**
   - `token_hash TEXT NOT NULL UNIQUE` (SHA-256 hex digest do token opaco).
   - `token_hint TEXT NOT NULL` (mascarado, ex.: `st_a1b2...wxyz`).
   - `revoked_at TIMESTAMPTZ` e auto-referência `rotated_from_token_id REFERENCES profile_tokens(id) ON DELETE SET NULL`.
   - Índices `idx_profile_tokens_profile_active (profile_id, revoked_at)` e `idx_profile_tokens_user_id (user_id)`.

6. **`schema_migrations`**
   - Controla `version`, `name`, `checksum` (SHA-256 do `upSql`) e `applied_at`. Divergências de checksum disparam `MigrationChecksumMismatchError` e abortam o boot (*fail-closed*).

---

## 4. Pool de Conexões, Transações e Lifecycle

Em [pg-pool.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/cloud/pg-pool.ts):
- **Limites configuráveis via ambiente**:
  - `PG_POOL_MAX` (padrão `10`, intervalo `1..100`)
  - `PG_IDLE_TIMEOUT_MS` (padrão `30000`, intervalo `1000..300000`)
  - `PG_CONNECT_TIMEOUT_MS` (padrão `5000`, intervalo `500..60000`)
  - `PG_STATEMENT_TIMEOUT_MS` (padrão `10000`, intervalo `500..120000`)
  - `PGSSLMODE` opcional (`require`, `verify-full`, `no-verify`).
- **Carregamento sob demanda de `pg`**: `PgDatabasePool.create()` realiza `await import('pg')` somente quando a persistência cloud está habilitada, mantendo `dist/index.mjs` executável no Companion standalone sem instalar `pg`.
- **Transações**: Operações multi-entidade (`ensureOwnerBootstrap`, `createProfile`, `setDefaultProfile`, `deleteProfile`, `rotateActiveTokens`, `migrateUp`, `rollbackTo`) executam em `BEGIN` / `COMMIT` com `ROLLBACK` automático em exceções e liberação garantida do `PoolClient` em `finally`.
- **Graceful Shutdown**: `onClose` em [server.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/server/server.ts) e [index.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/index.ts) encerra timers de ping, aguarda o fechamento de sockets HTTP e chama `dbPool.close()` (`pool.end()`).
