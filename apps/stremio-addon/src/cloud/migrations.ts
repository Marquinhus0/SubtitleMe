import { createHash } from 'node:crypto';
import { type SqlExecutor } from './db-types.js';

export interface CloudMigration {
  readonly version: number;
  readonly name: string;
  readonly upSql: string;
  readonly downSql: string;
}

export interface AppliedMigrationRecord {
  readonly version: number;
  readonly name: string;
  readonly checksum: string;
  readonly appliedAt: string;
}

export class MigrationChecksumMismatchError extends Error {
  public constructor(version: number, expected: string, actual: string) {
    super(
      `Migration checksum mismatch for version ${version}: database has ${expected}, code has ${actual}. Refusing automatic startup.`,
    );
    this.name = 'MigrationChecksumMismatchError';
  }
}

export function computeMigrationChecksum(sql: string): string {
  return createHash('sha256').update(sql.replace(/\r\n/g, '\n').trim(), 'utf8').digest('hex');
}

export const CLOUD_MIGRATIONS: readonly CloudMigration[] = [
  {
    version: 1,
    name: '001_initial_cloud_schema',
    upSql: `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'owner' CHECK (role IN ('owner', 'user')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS profiles (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_profiles_user_name UNIQUE (user_id, name)
);

CREATE INDEX IF NOT EXISTS idx_profiles_user_id ON profiles(user_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_profiles_default_per_user
  ON profiles(user_id) WHERE is_default = TRUE;

CREATE TABLE IF NOT EXISTS profile_settings (
  profile_id TEXT PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
  settings_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS provider_credentials (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider IN ('opensubtitles_v1', 'subdl', 'subtitle_sync', 'opensubtitles_v3')),
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  envelope_version INTEGER,
  key_id TEXT,
  encrypted_dek TEXT,
  dek_iv TEXT,
  dek_tag TEXT,
  ciphertext TEXT,
  iv TEXT,
  auth_tag TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_provider_credentials_profile_provider UNIQUE (profile_id, provider),
  CONSTRAINT chk_provider_credentials_envelope_complete CHECK (
    (
      envelope_version IS NULL AND
      key_id IS NULL AND
      encrypted_dek IS NULL AND
      dek_iv IS NULL AND
      dek_tag IS NULL AND
      ciphertext IS NULL AND
      iv IS NULL AND
      auth_tag IS NULL
    )
    OR
    (
      envelope_version IS NOT NULL AND
      key_id IS NOT NULL AND
      encrypted_dek IS NOT NULL AND
      dek_iv IS NOT NULL AND
      dek_tag IS NOT NULL AND
      ciphertext IS NOT NULL AND
      iv IS NOT NULL AND
      auth_tag IS NOT NULL
    )
  )
);

CREATE INDEX IF NOT EXISTS idx_provider_credentials_user_profile
  ON provider_credentials(user_id, profile_id);

CREATE TABLE IF NOT EXISTS profile_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  token_hint TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT 'default',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_used_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  rotated_from_token_id TEXT REFERENCES profile_tokens(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_profile_tokens_profile_active
  ON profile_tokens(profile_id, revoked_at);
CREATE INDEX IF NOT EXISTS idx_profile_tokens_user_id
  ON profile_tokens(user_id);
`.trim(),
    downSql: `
DROP TABLE IF EXISTS profile_tokens;
DROP TABLE IF EXISTS provider_credentials;
DROP TABLE IF EXISTS profile_settings;
DROP TABLE IF EXISTS profiles;
DROP TABLE IF EXISTS users;
`.trim(),
  },
  {
    version: 2,
    name: '002_composite_user_profile_fks',
    upSql: `
ALTER TABLE profiles
  ADD CONSTRAINT uq_profiles_id_user_id UNIQUE (id, user_id);

ALTER TABLE provider_credentials
  ADD CONSTRAINT fk_provider_credentials_profile_user
  FOREIGN KEY (profile_id, user_id)
  REFERENCES profiles(id, user_id)
  ON DELETE CASCADE;

ALTER TABLE profile_tokens
  ADD CONSTRAINT fk_profile_tokens_profile_user
  FOREIGN KEY (profile_id, user_id)
  REFERENCES profiles(id, user_id)
  ON DELETE CASCADE;
`.trim(),
    downSql: `
ALTER TABLE profile_tokens
  DROP CONSTRAINT IF EXISTS fk_profile_tokens_profile_user;

ALTER TABLE provider_credentials
  DROP CONSTRAINT IF EXISTS fk_provider_credentials_profile_user;

ALTER TABLE profiles
  DROP CONSTRAINT IF EXISTS uq_profiles_id_user_id;
`.trim(),
  },
];

const SCHEMA_MIGRATIONS_DDL = `
CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  checksum TEXT NOT NULL,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
`.trim();

/**
 * Deterministic versioned PostgreSQL migration runner with checksum validation
 * and explicit single-step rollback support.
 */
export class PgMigrationRunner {
  private readonly executor: SqlExecutor;
  private readonly migrations: readonly CloudMigration[];

  public constructor(
    executor: SqlExecutor,
    migrations: readonly CloudMigration[] = CLOUD_MIGRATIONS,
  ) {
    this.executor = executor;
    this.migrations = [...migrations].sort((a, b) => a.version - b.version);
  }

  public async ensureMigrationsTable(): Promise<void> {
    await this.executor.query(SCHEMA_MIGRATIONS_DDL);
  }

  public async getAppliedMigrations(): Promise<readonly AppliedMigrationRecord[]> {
    await this.ensureMigrationsTable();
    const res = await this.executor.query<{
      version: number;
      name: string;
      checksum: string;
      applied_at: string | Date;
    }>(
      'SELECT version, name, checksum, applied_at FROM schema_migrations ORDER BY version ASC',
    );
    return res.rows.map((row) => ({
      version: Number(row.version),
      name: String(row.name),
      checksum: String(row.checksum),
      appliedAt:
        row.applied_at instanceof Date ? row.applied_at.toISOString() : String(row.applied_at),
    }));
  }

  public async migrateUp(): Promise<{
    appliedVersions: readonly number[];
    currentVersion: number;
  }> {
    await this.ensureMigrationsTable();
    const existing = await this.getAppliedMigrations();
    const existingByVersion = new Map(existing.map((m) => [m.version, m]));

    for (const migration of this.migrations) {
      const expectedChecksum = computeMigrationChecksum(migration.upSql);
      const already = existingByVersion.get(migration.version);
      if (already && already.checksum !== expectedChecksum) {
        throw new MigrationChecksumMismatchError(
          migration.version,
          already.checksum,
          expectedChecksum,
        );
      }
    }

    const appliedVersions: number[] = [];
    for (const migration of this.migrations) {
      if (existingByVersion.has(migration.version)) continue;

      const checksum = computeMigrationChecksum(migration.upSql);
      await this.executor.transaction(async (tx) => {
        await tx.query(migration.upSql);
        await tx.query(
          'INSERT INTO schema_migrations (version, name, checksum) VALUES ($1, $2, $3)',
          [migration.version, migration.name, checksum],
        );
      });
      appliedVersions.push(migration.version);
    }

    const finalApplied = await this.getAppliedMigrations();
    const lastApplied = finalApplied[finalApplied.length - 1];
    const currentVersion = lastApplied ? lastApplied.version : 0;
    return { appliedVersions, currentVersion };
  }

  public async rollbackTo(targetVersion: number): Promise<{
    rolledBackVersions: readonly number[];
    currentVersion: number;
  }> {
    await this.ensureMigrationsTable();
    const applied = await this.getAppliedMigrations();
    const migrationByVersion = new Map(this.migrations.map((m) => [m.version, m]));
    const descending = [...applied].sort((a, b) => b.version - a.version);
    const rolledBackVersions: number[] = [];

    for (const record of descending) {
      if (record.version <= targetVersion) break;
      const migration = migrationByVersion.get(record.version);
      if (!migration) {
        throw new Error(`Cannot rollback unknown migration version ${record.version}.`);
      }
      await this.executor.transaction(async (tx) => {
        await tx.query(migration.downSql);
        await tx.query('DELETE FROM schema_migrations WHERE version = $1', [migration.version]);
      });
      rolledBackVersions.push(migration.version);
    }

    const remaining = await this.getAppliedMigrations();
    const lastRemaining = remaining[remaining.length - 1];
    const currentVersion = lastRemaining ? lastRemaining.version : 0;
    return { rolledBackVersions, currentVersion };
  }
}
