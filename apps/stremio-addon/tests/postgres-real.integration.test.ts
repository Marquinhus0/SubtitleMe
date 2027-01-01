import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CloudProfileService } from '../src/cloud/cloud-profile-service.js';
import { type SqlClient } from '../src/cloud/db-types.js';
import {
  CLOUD_MIGRATIONS,
  MigrationChecksumMismatchError,
  PgMigrationRunner,
} from '../src/cloud/migrations.js';
import { PgDatabasePool } from '../src/cloud/pg-pool.js';
import { createPgCloudRepositories } from '../src/cloud/pg-repositories.js';
import { hashProfileToken } from '../src/cloud/profile-tokens.js';
import { StaticCloudKekProvider } from '../src/security/cloud-kek-provider.js';
import { CryptoIntegrityError } from '../src/security/data-cipher.js';
import { EnvelopeCipher } from '../src/security/envelope-cipher.js';

/**
 * Real PostgreSQL 17 integration validation suite (Sprint 32.3 / Sprint 32.4).
 * NEVER falls back to `in-memory-pg.ts`. Skips cleanly (`NOT_EXECUTED`) unless
 * `SUBTITLEME_TEST_DATABASE_URL` points to an accessible PostgreSQL 17 instance.
 */
const REAL_PG_URL = process.env.SUBTITLEME_TEST_DATABASE_URL?.trim();

describe.skipIf(!REAL_PG_URL)('Sprint 32.4 — Real PostgreSQL 17 Integration Validation', () => {
  let pool: PgDatabasePool;

  beforeAll(async () => {
    pool = await PgDatabasePool.create(
      REAL_PG_URL ? { connectionString: REAL_PG_URL } : {},
    );
    const runner = new PgMigrationRunner(pool, CLOUD_MIGRATIONS);
    await runner.rollbackTo(0).catch(() => {});
  });

  afterAll(async () => {
    if (pool) {
      await pool.close();
    }
  });

  it('validates clean boot on empty DB, version check, migrations, indexes, checksums, and idempotent restart', async () => {
    const versionRes = await pool.query<{ version: string }>('SELECT version() AS version');
    expect(versionRes.rows[0]?.version).toMatch(/PostgreSQL\s+1[7-9]/i);

    const runner = new PgMigrationRunner(pool, CLOUD_MIGRATIONS);
    const first = await runner.migrateUp();
    expect(first.appliedVersions).toEqual([1, 2]);
    expect(first.currentVersion).toBe(2);

    // Verify expected indexes exist in pg_indexes
    const idxRes = await pool.query<{ indexname: string }>(
      `SELECT indexname FROM pg_indexes WHERE schemaname = 'public' ORDER BY indexname ASC`,
    );
    const idxNames = idxRes.rows.map((r) => r.indexname);
    expect(idxNames).toContain('uq_profiles_default_per_user');
    expect(idxNames).toContain('uq_profiles_id_user_id');
    expect(idxNames).toContain('idx_profiles_user_id');
    expect(idxNames).toContain('idx_provider_credentials_user_profile');
    expect(idxNames).toContain('idx_profile_tokens_profile_active');
    expect(idxNames).toContain('idx_profile_tokens_user_id');

    // Restart against already-migrated schema
    const second = await runner.migrateUp();
    expect(second.appliedVersions).toEqual([]);
    expect(second.currentVersion).toBe(2);

    // Checksum mismatch detection
    const baseMig = CLOUD_MIGRATIONS[0];
    expect(baseMig).toBeDefined();
    if (!baseMig) throw new Error('Missing migration 1');
    const drifted = new PgMigrationRunner(pool, [
      { ...baseMig, upSql: `${baseMig.upSql}\n-- checksum drift check` },
    ]);
    await expect(drifted.migrateUp()).rejects.toThrowError(MigrationChecksumMismatchError);
  });

  it('validates constraints, transactions, rollback, owner bootstrap, 2x2 multi-user isolation, KEK rotation, restart persistence, and recovery on real PostgreSQL 17', async () => {
    const repos = createPgCloudRepositories(pool);

    const ownerEmail = 'realpg-owner@subtitleme.local';
    const ownerDisplayName = 'Real PG Owner';

    // Idempotent owner provisioning
    const boot1 = await repos.ensureOwnerBootstrap({
      email: ownerEmail,
      displayName: ownerDisplayName,
    });
    const boot2 = await repos.ensureOwnerBootstrap({
      email: ownerEmail,
      displayName: ownerDisplayName,
    });
    expect(boot1.owner.id).toBe(boot2.owner.id);
    expect(boot2.createdOwner).toBe(false);

    // Duplicate profile constraint (uq_profiles_user_name)
    await expect(
      repos.profiles.createProfile({ userId: boot1.owner.id, name: 'Principal' }),
    ).rejects.toThrow();

    // Check constraint chk_provider_credentials_envelope_complete rejects partial envelope directly in SQL
    await expect(
      pool.query(
        `INSERT INTO provider_credentials (id, user_id, profile_id, provider, enabled, envelope_version)
         VALUES ($1, $2, $3, 'subdl', TRUE, 1)`,
        ['bad-partial-row', boot1.owner.id, boot1.defaultProfile.id],
      ),
    ).rejects.toThrow();

    // Transactional rollback test
    await expect(
      pool.transaction(async (tx) => {
        await tx.query(
          `INSERT INTO profiles (id, user_id, name, is_default) VALUES ($1, $2, 'Rollback Profile', FALSE)`,
          ['tx-rollback-profile', boot1.owner.id],
        );
        throw new Error('Force transaction rollback');
      }),
    ).rejects.toThrow(/Force transaction rollback/);

    expect(
      await repos.profiles.findByIdForUser(boot1.owner.id, 'tx-rollback-profile'),
    ).toBeNull();

    // Two distinct users x two profiles each + cross-tenant protection in real PostgreSQL
    const userB = await repos.users.createUser({
      email: 'realpg-userb@subtitleme.local',
      displayName: 'User B',
      role: 'user',
    });
    const pOwner2 = await repos.profiles.createProfile({ userId: boot1.owner.id, name: 'PG Suite' });
    const pB1 = await repos.profiles.createProfile({ userId: userB.id, name: 'UserB-Main', isDefault: true });
    const pB2 = await repos.profiles.createProfile({ userId: userB.id, name: 'UserB-Kids' });

    const kekV1 = randomBytes(32).toString('hex');
    const kekV2 = randomBytes(32).toString('hex');
    const svc1 = new CloudProfileService({
      repositories: repos,
      ownerEmail,
      ownerDisplayName,
      cipher: new EnvelopeCipher(
        new StaticCloudKekProvider({ activeKeyId: 'kek-v1', activeKeyRaw: kekV1 }),
      ),
    });

    // Zero cross-user access in SQL / CloudProfileService
    const forgedCheck = await svc1.resolveProfileForSession({
      authenticatedUserId: boot1.owner.id,
      requestedProfileId: pB1.id,
    });
    expect(forgedCheck.ok).toBe(false);
    if (!forgedCheck.ok) {
      expect(forgedCheck.statusCode).toBe(403);
    }
    expect(await repos.settings.getSettingsForUser(boot1.owner.id, pB1.id)).toBeNull();

    const tokOwner2 = await svc1.rotateProfileToken(pOwner2.id);
    const tokB1 = await svc1.rotateProfileTokenForUser(userB.id, pB1.id);
    await svc1.updateProfileProviders(pOwner2.id, {
      subdlEnabled: true,
      subdlApiKey: 'real_pg_owner_subdl_secret',
    });
    await svc1.updateProfileProvidersForUser(userB.id, pB1.id, {
      subdlEnabled: true,
      subdlApiKey: 'real_pg_userb_subdl_secret',
    });
    await svc1.saveProfileSettingsForUser(userB.id, pB2.id, {
      primaryLanguage: 'es',
      secondaryLanguage: 'pt-BR',
    });

    // Confirm hash-only token storage in real DB
    const rawTokenRes = await pool.query<{ token_hash: string }>(
      'SELECT token_hash FROM profile_tokens WHERE id = $1',
      [tokOwner2.token.id],
    );
    expect(rawTokenRes.rows[0]?.token_hash).toBe(hashProfileToken(tokOwner2.plaintextToken));

    // KEK rotation: preflight failure without retired key + mid-batch interruption + resume on real PG 17
    const svcMissingOld = new CloudProfileService({
      repositories: repos,
      ownerEmail,
      ownerDisplayName,
      cipher: new EnvelopeCipher(
        new StaticCloudKekProvider({ activeKeyId: 'kek-v2', activeKeyRaw: kekV2 }),
      ),
    });
    const dryMissing = await svcMissingOld.rotateAllStoredCredentials({ dryRun: true });
    expect(dryMissing.missingKeyIds).toContain('kek-v1');
    await expect(svcMissingOld.rotateAllStoredCredentials()).rejects.toThrow(/kek-v1/);

    // Interrupted batch 2 rotation on real PG (batchSize=1) -> rolls back batch 2, keeps batch 1 committed
    let txCount = 0;
    const flakyPool: typeof pool = Object.create(pool);
    flakyPool.transaction = async <T>(fn: (tx: SqlClient) => Promise<T>): Promise<T> => {
      return pool.transaction(async (tx) => {
        const res = await fn(tx);
        txCount += 1;
        if (txCount === 2) {
          throw new Error('Simulated interruption mid-KEK-rotation');
        }
        return res;
      });
    };
    const svcInterrupted = new CloudProfileService({
      repositories: createPgCloudRepositories(flakyPool),
      ownerEmail,
      ownerDisplayName,
      cipher: new EnvelopeCipher(
        new StaticCloudKekProvider({
          activeKeyId: 'kek-v2',
          activeKeyRaw: kekV2,
          retiredKeys: { 'kek-v1': kekV1 },
        }),
      ),
    });
    await expect(svcInterrupted.rotateAllStoredCredentials({ batchSize: 1 })).rejects.toThrow(
      /Simulated interruption/,
    );

    const svcResume = new CloudProfileService({
      repositories: repos,
      ownerEmail,
      ownerDisplayName,
      cipher: new EnvelopeCipher(
        new StaticCloudKekProvider({
          activeKeyId: 'kek-v2',
          activeKeyRaw: kekV2,
          retiredKeys: { 'kek-v1': kekV1 },
        }),
      ),
    });
    const dryAfterCrash = await svcResume.rotateAllStoredCredentials({ dryRun: true });
    expect(dryAfterCrash.alreadyCurrentCount).toBe(1);
    expect(dryAfterCrash.pendingBeforeRotation).toBe(1);

    const rot = await svcResume.rotateAllStoredCredentials({ batchSize: 1 });
    expect(rot.rotatedCount).toBe(1);

    // Reopen fresh connection pool & verify persistence after restart with ONLY kek-v2 loaded
    await pool.close();

    // Simulate temporary DB unavailability on bad port (fails cleanly without crashing process)
    const unreachablePool = await PgDatabasePool.create({
      host: '127.0.0.1',
      port: 1,
      database: 'subtitleme',
      user: 'subtitleme',
      password: 'dummy_password_check',
      connectionTimeoutMs: 500,
    });
    expect(await unreachablePool.ping()).toBe(false);
    await unreachablePool.close();

    pool = await PgDatabasePool.create(
      REAL_PG_URL ? { connectionString: REAL_PG_URL } : {},
    );
    expect(await pool.ping()).toBe(true);

    const svcAfterRestart = new CloudProfileService({
      repositories: createPgCloudRepositories(pool),
      ownerEmail,
      ownerDisplayName,
      cipher: new EnvelopeCipher(
        new StaticCloudKekProvider({ activeKeyId: 'kek-v2', activeKeyRaw: kekV2 }),
      ),
    });
    const resolvedOwner = await svcAfterRestart.resolveExecutionContextByToken(
      tokOwner2.plaintextToken,
    );
    expect(resolvedOwner?.runtime.subdlProvider.isEnabled()).toBe(true);
    expect(resolvedOwner?.runtime.subdlProvider.getApiKeyForPersistence()).toBe(
      'real_pg_owner_subdl_secret',
    );

    const resolvedB = await svcAfterRestart.resolveExecutionContextByToken(tokB1.plaintextToken);
    expect(resolvedB?.runtime.subdlProvider.getApiKeyForPersistence()).toBe(
      'real_pg_userb_subdl_secret',
    );

    // Revoking User B token does not affect Owner token
    expect(
      await svcAfterRestart.revokeProfileTokenForUser(userB.id, pB1.id, tokB1.token.id),
    ).toBe(true);
    expect(await svcAfterRestart.resolveExecutionContextByToken(tokB1.plaintextToken)).toBeNull();
    expect(await svcAfterRestart.resolveExecutionContextByToken(tokOwner2.plaintextToken)).not.toBeNull();

    // Wrong AAD fails closed cleanly even in real DB
    const bCred = await createPgCloudRepositories(pool).credentials.getByProfileAndProvider(
      userB.id,
      pB1.id,
      'subdl',
    );
    expect(bCred?.envelope).toBeTruthy();
    const bCredEnvelope = bCred?.envelope;
    if (bCredEnvelope) {
      const pureV2 = new EnvelopeCipher(
        new StaticCloudKekProvider({ activeKeyId: 'kek-v2', activeKeyRaw: kekV2 }),
      );
      expect(() =>
        pureV2.decryptSecret(bCredEnvelope, {
          userId: boot1.owner.id,
          profileId: pB1.id,
          provider: 'subdl',
        }),
      ).toThrowError(CryptoIntegrityError);
    }

    // Clean reversible rollback test
    const runner = new PgMigrationRunner(pool, CLOUD_MIGRATIONS);
    const down = await runner.rollbackTo(0);
    expect(down.rolledBackVersions).toEqual([2, 1]);
    expect(down.currentVersion).toBe(0);
  });

  it('enforces concurrent token safety (R329-02) and composite user/profile FK integrity (R329-03) on real PostgreSQL 17', async () => {
    const runner = new PgMigrationRunner(pool, CLOUD_MIGRATIONS);
    await runner.migrateUp();
    const repos = createPgCloudRepositories(pool);

    const userA = await repos.users.createUser({
      email: 'r329-a@subtitleme.local',
      displayName: 'R329 User A',
      role: 'owner',
    });
    const userB = await repos.users.createUser({
      email: 'r329-b@subtitleme.local',
      displayName: 'R329 User B',
      role: 'user',
    });
    const profA = await repos.profiles.createProfile({
      userId: userA.id,
      name: 'R329-A-Main',
      isDefault: true,
    });
    await repos.profiles.createProfile({
      userId: userB.id,
      name: 'R329-B-Main',
      isDefault: true,
    });

    // R329-03: Composite FKs reject mismatched (user_id, profile_id) directly in PostgreSQL
    await expect(
      pool.query(
        `INSERT INTO provider_credentials (id, user_id, profile_id, provider, enabled)
         VALUES ($1, $2, $3, 'subdl', FALSE)`,
        ['r329-cross-cred', userB.id, profA.id],
      ),
    ).rejects.toThrow();

    await expect(
      pool.query(
        `INSERT INTO profile_tokens (id, user_id, profile_id, token_hash, token_hint, label)
         VALUES ($1, $2, $3, $4, 'st_****', 'forged')`,
        ['r329-cross-tok', userB.id, profA.id, hashProfileToken('st_ForgedTokenHashCheck123456')],
      ),
    ).rejects.toThrow();

    // Cross-user upsert on existing (profile_id, provider) must fail closed without overwriting
    const kek = randomBytes(32).toString('hex');
    const cipher = new EnvelopeCipher(
      new StaticCloudKekProvider({ activeKeyId: 'kek-v1', activeKeyRaw: kek }),
    );
    const validEnv = cipher.encryptSecret('{"apiKey":"owner_orig"}', {
      userId: userA.id,
      profileId: profA.id,
      provider: 'subdl',
    });
    await repos.credentials.upsertEncryptedCredential({
      userId: userA.id,
      profileId: profA.id,
      provider: 'subdl',
      enabled: true,
      envelope: validEnv,
    });
    await expect(
      repos.credentials.upsertEncryptedCredential({
        userId: userB.id,
        profileId: profA.id,
        provider: 'subdl',
        enabled: true,
        envelope: validEnv,
      }),
    ).rejects.toThrow();

    // R329-02: Concurrent initial token issuance creates EXACTLY 1 active token
    const svc = new CloudProfileService({ repositories: repos, cipher });
    const initialResults = await Promise.all([
      svc.issueInitialTokenIfNoneActiveForUser(userA.id, profA.id, 'init-1'),
      svc.issueInitialTokenIfNoneActiveForUser(userA.id, profA.id, 'init-2'),
      svc.issueInitialTokenIfNoneActiveForUser(userA.id, profA.id, 'init-3'),
    ]);
    expect(initialResults.filter((r) => r !== null)).toHaveLength(1);
    const tokensAfterInit = await repos.tokens.listByProfile(userA.id, profA.id);
    expect(tokensAfterInit.filter((t) => t.revokedAt === null)).toHaveLength(1);

    // R329-02: Concurrent rotations serialize on FOR UPDATE and leave EXACTLY 1 active token
    const rotated = await Promise.all([
      svc.rotateProfileTokenForUser(userA.id, profA.id, 'rot-1'),
      svc.rotateProfileTokenForUser(userA.id, profA.id, 'rot-2'),
      svc.rotateProfileTokenForUser(userA.id, profA.id, 'rot-3'),
    ]);
    expect(rotated).toHaveLength(3);
    const tokensAfterRot = await repos.tokens.listByProfile(userA.id, profA.id);
    const activeAfterRot = tokensAfterRot.filter((t) => t.revokedAt === null);
    expect(activeAfterRot).toHaveLength(1);
    expect(tokensAfterRot.filter((t) => t.revokedAt !== null)).toHaveLength(3);

    const down = await runner.rollbackTo(0);
    expect(down.rolledBackVersions).toEqual([2, 1]);
  });

  it('validates upgrade from migration 001 to 002 and rollback to 001 preserving data on real PostgreSQL 17', async () => {
    const mig1 = CLOUD_MIGRATIONS[0];
    const mig2 = CLOUD_MIGRATIONS[1];
    if (!mig1 || !mig2) throw new Error('Expected migrations 1 and 2');

    const fullRunner = new PgMigrationRunner(pool, CLOUD_MIGRATIONS);
    await fullRunner.rollbackTo(0).catch(() => {});

    // Apply ONLY migration 001 first
    const runnerV1 = new PgMigrationRunner(pool, [mig1]);
    const up1 = await runnerV1.migrateUp();
    expect(up1.appliedVersions).toEqual([1]);
    expect(up1.currentVersion).toBe(1);

    const repos = createPgCloudRepositories(pool);
    const user = await repos.users.createUser({
      email: 'upgrade001@subtitleme.local',
      displayName: 'Upgrade User',
      role: 'owner',
    });
    const prof = await repos.profiles.createProfile({
      userId: user.id,
      name: 'Upgrade Profile',
      isDefault: true,
    });
    const tok = await repos.tokens.createToken({
      userId: user.id,
      profileId: prof.id,
      label: 'pre-upgrade',
    });

    // Upgrade 001 -> 002
    const up2 = await fullRunner.migrateUp();
    expect(up2.appliedVersions).toEqual([2]);
    expect(up2.currentVersion).toBe(2);

    // Existing data remains accessible after upgrade
    expect((await repos.tokens.resolveActiveByPlaintextToken(tok.plaintextToken))?.profileId).toBe(
      prof.id,
    );

    // Rollback 002 -> 001 preserves migration 001 and existing rows
    const downTo1 = await fullRunner.rollbackTo(1);
    expect(downTo1.rolledBackVersions).toEqual([2]);
    expect(downTo1.currentVersion).toBe(1);
    expect((await repos.users.findById(user.id))?.email).toBe('upgrade001@subtitleme.local');
    expect((await repos.tokens.resolveActiveByPlaintextToken(tok.plaintextToken))?.profileId).toBe(
      prof.id,
    );

    // Clean up back to 0
    await fullRunner.rollbackTo(0);
  });
});
