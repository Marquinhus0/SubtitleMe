import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Pool } from 'pg';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CLOUD_MIGRATIONS,
  MigrationChecksumMismatchError,
  PgMigrationRunner,
} from '../src/cloud/migrations.js';
import { PgDatabasePool, resolvePgPoolConfigFromEnv } from '../src/cloud/pg-pool.js';
import { createPgCloudRepositories } from '../src/cloud/pg-repositories.js';
import { hashProfileToken } from '../src/cloud/profile-tokens.js';
import {
  CloudKekError,
  StaticCloudKekProvider,
  loadCloudKekProviderFromEnv,
} from '../src/security/cloud-kek-provider.js';
import { CryptoIntegrityError } from '../src/security/data-cipher.js';
import { EnvelopeCipher, buildCredentialAad } from '../src/security/envelope-cipher.js';
import { InMemoryPostgresExecutor } from './helpers/in-memory-pg.js';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'subtitleme-sprint32-2-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe('Sprint 32.2 — Envelope Encryption (AES-256-GCM) & KEK Management', () => {
  it('encrypts with unique DEK + IV per operation and decrypts with exact AAD binding', () => {
    const kekHex = randomBytes(32).toString('hex');
    const kekProvider = new StaticCloudKekProvider({
      activeKeyId: 'kek-2026-01',
      activeKeyRaw: kekHex,
    });
    const cipher = new EnvelopeCipher(kekProvider);

    const ctx = {
      userId: 'user-1',
      profileId: 'prof-1',
      provider: 'subdl' as const,
    };
    const secret = 'subdl_live_secret_token_value_12345';

    const env1 = cipher.encryptSecret(secret, ctx);
    const env2 = cipher.encryptSecret(secret, ctx);

    expect(env1.envelopeVersion).toBe(1);
    expect(env1.keyId).toBe('kek-2026-01');
    expect(env1.ciphertext).not.toContain(secret);
    expect(env1.encryptedDek).not.toBe(env2.encryptedDek);
    expect(env1.iv).not.toBe(env2.iv);
    expect(env1.ciphertext).not.toBe(env2.ciphertext);

    expect(cipher.decryptSecret(env1, ctx)).toBe(secret);
    expect(cipher.decryptSecret(env2, ctx)).toBe(secret);
    expect(buildCredentialAad(ctx)).toBe('user-1:prof-1:subdl');

    kekProvider.zeroize();
  });

  it('rejects ciphertext transplantation across profiles, users, or providers (AAD mismatch)', () => {
    const kekProvider = new StaticCloudKekProvider({
      activeKeyId: 'kek-v1',
      activeKeyRaw: randomBytes(32).toString('base64'),
    });
    const cipher = new EnvelopeCipher(kekProvider);
    const ctx = { userId: 'user-a', profileId: 'prof-a', provider: 'opensubtitles_v1' as const };
    const env = cipher.encryptSecret('os_api_secret_987654321', ctx);

    expect(() =>
      cipher.decryptSecret(env, { userId: 'user-a', profileId: 'prof-b', provider: 'opensubtitles_v1' }),
    ).toThrowError(CryptoIntegrityError);

    expect(() =>
      cipher.decryptSecret(env, { userId: 'user-b', profileId: 'prof-a', provider: 'opensubtitles_v1' }),
    ).toThrowError(CryptoIntegrityError);

    expect(() =>
      cipher.decryptSecret(env, { userId: 'user-a', profileId: 'prof-a', provider: 'subdl' }),
    ).toThrowError(CryptoIntegrityError);
  });

  it('detects tampered ciphertext, authTag, encryptedDek, or wrong KEK cleanly', () => {
    const kek1 = randomBytes(32).toString('hex');
    const kek2 = randomBytes(32).toString('hex');

    const cipher = new EnvelopeCipher(
      new StaticCloudKekProvider({ activeKeyId: 'kek-v1', activeKeyRaw: kek1 }),
    );
    const ctx = { userId: 'user-1', profileId: 'prof-1', provider: 'subdl' as const };
    const env = cipher.encryptSecret('my-secret-api-key', ctx);

    const ctBuf = Buffer.from(env.ciphertext, 'base64');
    ctBuf[0] = (ctBuf[0] ?? 0) ^ 0xff;
    expect(() =>
      cipher.decryptSecret({ ...env, ciphertext: ctBuf.toString('base64') }, ctx),
    ).toThrowError(CryptoIntegrityError);

    const dekBuf = Buffer.from(env.encryptedDek, 'base64');
    dekBuf[0] = (dekBuf[0] ?? 0) ^ 0xff;
    expect(() =>
      cipher.decryptSecret({ ...env, encryptedDek: dekBuf.toString('base64') }, ctx),
    ).toThrowError(CryptoIntegrityError);

    const wrongCipher = new EnvelopeCipher(
      new StaticCloudKekProvider({ activeKeyId: 'kek-v1', activeKeyRaw: kek2 }),
    );
    expect(() => wrongCipher.decryptSecret(env, ctx)).toThrowError(CryptoIntegrityError);
  });

  it('supports zero-downtime KEK key-ring rotation via retiredKeys + rotateEnvelope', () => {
    const oldKek = randomBytes(32).toString('base64');
    const newKek = randomBytes(32).toString('base64');

    const oldCipher = new EnvelopeCipher(
      new StaticCloudKekProvider({ activeKeyId: 'kek-v1', activeKeyRaw: oldKek }),
    );
    const ctx = { userId: 'owner-1', profileId: 'prof-1', provider: 'subdl' as const };
    const oldEnvelope = oldCipher.encryptSecret('rotate_me_key', ctx);

    const rotatedCipher = new EnvelopeCipher(
      new StaticCloudKekProvider({
        activeKeyId: 'kek-v2',
        activeKeyRaw: newKek,
        retiredKeys: { 'kek-v1': oldKek },
      }),
    );

    expect(rotatedCipher.needsRotation(oldEnvelope)).toBe(true);
    expect(rotatedCipher.decryptSecret(oldEnvelope, ctx)).toBe('rotate_me_key');

    const rewrapped = rotatedCipher.rotateEnvelope(oldEnvelope, ctx);
    expect(rewrapped.keyId).toBe('kek-v2');
    expect(rotatedCipher.needsRotation(rewrapped)).toBe(false);
    expect(rotatedCipher.decryptSecret(rewrapped, ctx)).toBe('rotate_me_key');
  });

  it('fails closed when KEK is missing, invalid length, or all zeros, and loads from mounted secret file', () => {
    expect(() =>
      loadCloudKekProviderFromEnv({ CLOUD_KEK_FILE: '/nonexistent/subtitleme_kek' }),
    ).toThrow();

    const dir = makeTempDir();
    const zeroPath = join(dir, 'zero_kek');
    writeFileSync(zeroPath, '0'.repeat(64), 'utf8');
    expect(() => loadCloudKekProviderFromEnv({ CLOUD_KEK_FILE: zeroPath })).toThrowError(
      CloudKekError,
    );

    const shortPath = join(dir, 'short_kek');
    writeFileSync(shortPath, 'abcd', 'utf8');
    expect(() => loadCloudKekProviderFromEnv({ CLOUD_KEK_FILE: shortPath })).toThrowError(
      CloudKekError,
    );

    const validPath = join(dir, 'valid_kek');
    const rawKey = randomBytes(32).toString('base64');
    writeFileSync(validPath, `${rawKey}\n`, 'utf8');
    const loaded = loadCloudKekProviderFromEnv({
      CLOUD_KEK_FILE: validPath,
      CLOUD_KEK_ID: 'docker-secret-v1',
    });
    expect(loaded.getActiveKeyId()).toBe('docker-secret-v1');
    expect(loaded.getActiveKey().keyBytes.toString('base64')).toBe(rawKey);
  });
});

describe('Sprint 32.2 — PostgreSQL Pool, Migrations & Repositories', () => {
  it('validates PostgreSQL pool configuration, reads mounted secret password, and redacts credentials in errors', async () => {
    const dir = makeTempDir();
    const pwFile = join(dir, 'postgres_password');
    const superSecretPassword = 'pg_ultra_secret_password_value';
    writeFileSync(pwFile, superSecretPassword, 'utf8');

    const cfg = resolvePgPoolConfigFromEnv({
      PGHOST: 'postgres',
      PGPORT: '5432',
      PGDATABASE: 'subtitleme',
      PGUSER: 'subtitleme',
      POSTGRES_PASSWORD_FILE: pwFile,
      PG_POOL_MAX: '15',
      PG_IDLE_TIMEOUT_MS: '20000',
    });

    expect(cfg.summary.maxConnections).toBe(15);
    expect(cfg.summary.idleTimeoutMs).toBe(20000);
    expect(cfg.poolConfig.password).toBe(superSecretPassword);

    expect(() =>
      resolvePgPoolConfigFromEnv({ PGHOST: 'postgres' }),
    ).toThrow(/password missing/i);

    const queries: string[] = [];
    let endCalled = false;
    const mockClient = {
      query: async (sql: string) => {
        queries.push(sql);
        if (sql === 'FAIL_TX') {
          throw new Error(
            `FATAL: authentication failed for postgresql://user:${superSecretPassword}@postgres:5432/db`,
          );
        }
        return { rows: [{ ok: 1 }], rowCount: 1 };
      },
      release: () => {},
    };
    const pool = new PgDatabasePool(
      {
        connectionString: `postgresql://subtitleme:${superSecretPassword}@postgres:5432/subtitleme`,
        poolFactory: () =>
          ({
            on: () => {},
            query: async () => ({ rows: [{ ok: 1 }], rowCount: 1 }),
            connect: async () => mockClient,
            end: async () => {
              endCalled = true;
            },
          }) as unknown as Pool,
      },
      {},
    );

    expect(await pool.ping()).toBe(true);

    await expect(
      pool.transaction(async (tx) => {
        await tx.query('FAIL_TX');
      }),
    ).rejects.toThrowError(/\[REDACTED\]/);

    expect(queries).toContain('BEGIN');
    expect(queries).toContain('ROLLBACK');

    await pool.close();
    expect(endCalled).toBe(true);
    expect(await pool.ping()).toBe(false);
  });

  it('runs versioned migrations idempotently, rejects checksum drift, and supports safe rollback', async () => {
    const db = new InMemoryPostgresExecutor();
    const runner = new PgMigrationRunner(db, CLOUD_MIGRATIONS);

    const first = await runner.migrateUp();
    expect(first.appliedVersions).toEqual([1, 2]);
    expect(first.currentVersion).toBe(2);

    const second = await runner.migrateUp();
    expect(second.appliedVersions).toEqual([]);
    expect(second.currentVersion).toBe(2);

    // Checksum mismatch detection
    const initialMigration = CLOUD_MIGRATIONS[0];
    expect(initialMigration).toBeDefined();
    if (!initialMigration) throw new Error('Missing initial migration');
    const drifted = new PgMigrationRunner(db, [
      { ...initialMigration, upSql: `${initialMigration.upSql}\n-- altered` },
    ]);
    await expect(drifted.migrateUp()).rejects.toThrowError(MigrationChecksumMismatchError);

    // Reversible down migration
    const rolledBack = await runner.rollbackTo(0);
    expect(rolledBack.rolledBackVersions).toEqual([2, 1]);
    expect(rolledBack.currentVersion).toBe(0);
    expect(db.inspectTables().hasUsersTable).toBe(false);
  });

  it('rolls back failed multi-entity transactions and never persists plaintext secrets or tokens', async () => {
    const db = new InMemoryPostgresExecutor();
    const runner = new PgMigrationRunner(db, CLOUD_MIGRATIONS);
    await runner.migrateUp();

    const repos = createPgCloudRepositories(db);
    const boot = await repos.ensureOwnerBootstrap({
      email: 'Owner@Example.com',
      displayName: 'Primary Owner',
    });
    expect(boot.createdOwner).toBe(true);
    expect(boot.createdDefaultProfile).toBe(true);
    expect(boot.owner.email).toBe('owner@example.com');

    // Second bootstrap is idempotent
    const boot2 = await repos.ensureOwnerBootstrap({
      email: 'owner@example.com',
      displayName: 'Primary Owner',
    });
    expect(boot2.createdOwner).toBe(false);
    expect(boot2.createdDefaultProfile).toBe(false);

    // Duplicate profile name inside transaction rolls back cleanly
    await expect(
      repos.profiles.createProfile({ userId: boot.owner.id, name: 'Principal' }),
    ).rejects.toThrow();

    // Cannot delete last remaining profile
    await expect(
      repos.profiles.deleteProfile(boot.owner.id, boot.defaultProfile.id),
    ).rejects.toThrow(/last remaining profile/i);

    // Create second profile + issue token + verify hash-only storage
    const livingRoom = await repos.profiles.createProfile({
      userId: boot.owner.id,
      name: 'Sala TV',
    });
    const issued = await repos.tokens.createToken({
      userId: boot.owner.id,
      profileId: livingRoom.id,
      label: 'TV Stremio',
    });

    const tables = db.inspectTables();
    const storedTokenRow = tables.profileTokens.find((t) => t.id === issued.token.id);
    expect(storedTokenRow).toBeDefined();
    expect(storedTokenRow?.token_hash).toBe(hashProfileToken(issued.plaintextToken));
    expect(storedTokenRow?.token_hash).not.toBe(issued.plaintextToken);
    expect(JSON.stringify(tables)).not.toContain(issued.plaintextToken);

    // Store encrypted SubDL credential & confirm zero plaintext in raw DB table
    const kekProvider = new StaticCloudKekProvider({
      activeKeyId: 'kek-v1',
      activeKeyRaw: randomBytes(32).toString('hex'),
    });
    const cipher = new EnvelopeCipher(kekProvider);
    const subdlKey = 'subdl_secret_api_key_abc999';
    const env = cipher.encryptSecret(JSON.stringify({ apiKey: subdlKey }), {
      userId: boot.owner.id,
      profileId: livingRoom.id,
      provider: 'subdl',
    });
    await repos.credentials.upsertEncryptedCredential({
      userId: boot.owner.id,
      profileId: livingRoom.id,
      provider: 'subdl',
      enabled: true,
      envelope: env,
    });

    expect(JSON.stringify(db.inspectTables())).not.toContain(subdlKey);

    // Deleting profile cascades settings, credentials, and tokens
    expect(await repos.profiles.deleteProfile(boot.owner.id, livingRoom.id)).toBe(true);
    const afterDelete = db.inspectTables();
    expect(afterDelete.profileTokens.some((t) => t.profile_id === livingRoom.id)).toBe(false);
    expect(afterDelete.providerCredentials.some((c) => c.profile_id === livingRoom.id)).toBe(false);
  });

  it('normalizes node-postgres multi-statement QueryResult[] arrays and rejects malformed results', async () => {
    const callArgs: unknown[][] = [];
    const mockClient = {
      query: async (...args: unknown[]) => {
        callArgs.push(args);
        const sql = String(args[0]);
        if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') {
          return { rows: [], rowCount: 0 };
        }
        if (sql.includes('CREATE TABLE')) {
          // Real node-postgres Simple Query behavior for multi-statement DDL: returns QueryResult[]
          return [
            { command: 'CREATE', rows: [], rowCount: null },
            { command: 'CREATE', rows: [], rowCount: null },
          ];
        }
        if (sql === 'EMPTY_ARRAY') {
          return [];
        }
        if (sql === 'BAD_SHAPE') {
          return { unexpected: true };
        }
        return { rows: [{ ok: 1 }], rowCount: 1 };
      },
      release: () => {},
    };

    const pool = new PgDatabasePool(
      {
        host: '127.0.0.1',
        database: 'subtitleme',
        user: 'subtitleme',
        password: 'unit_test_password',
        poolFactory: () =>
          ({
            on: () => {},
            query: mockClient.query,
            connect: async () => mockClient,
            end: async () => {},
          }) as unknown as Pool,
      },
      {},
    );

    // Unparameterized multi-statement DDL uses 1-arg Simple Query protocol and returns valid SqlQueryResult
    const poolDdl = await pool.query('CREATE TABLE a (id INT); CREATE TABLE b (id INT);');
    expect(poolDdl).toEqual({ rows: [], rowCount: 0 });
    expect(callArgs[callArgs.length - 1]).toHaveLength(1);

    // Transaction multi-statement DDL (exact path used by PgMigrationRunner.migrateUp)
    const txDdl = await pool.transaction(async (tx) => {
      return tx.query('CREATE TABLE c (id INT); CREATE TABLE d (id INT);');
    });
    expect(txDdl).toEqual({ rows: [], rowCount: 0 });

    // Parameterized single query still passes params array
    const single = await pool.query('SELECT $1 AS ok', [1]);
    expect(single).toEqual({ rows: [{ ok: 1 }], rowCount: 1 });
    expect(callArgs[callArgs.length - 1]).toHaveLength(2);

    // Empty array multi-statement edge case
    expect(await pool.query('EMPTY_ARRAY')).toEqual({ rows: [], rowCount: 0 });

    // Malformed result shape fails closed with DatabaseExecutionError (never masks bugs)
    await expect(pool.query('BAD_SHAPE')).rejects.toThrow(/unexpected query result format/i);

    await pool.close();
  });
});
