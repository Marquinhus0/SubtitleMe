import { randomUUID } from 'node:crypto';
import { ALLOWED_SETTING_KEYS } from '../config/runtime-settings.js';
import {
  type CloudProviderId,
  type EncryptedCredentialEnvelope,
} from '../security/envelope-cipher.js';
import { type SqlClient, type SqlExecutor } from './db-types.js';
import {
  buildProfileTokenHint,
  generateOpaqueProfileToken,
  hashProfileToken,
  isValidOpaqueProfileTokenFormat,
} from './profile-tokens.js';
import {
  type CloudPersistenceRepositories,
  type CloudProfile,
  type CloudProfileSettingsRecord,
  type CloudUser,
  type CredentialKeyVersionSummary,
  type IssuedProfileToken,
  type OwnerBootstrapResult,
  type ProfileRepository,
  type ProfileSettingsRepository,
  type ProfileTokenRecord,
  type ProfileTokenRepository,
  type ProviderCredentialRepository,
  type ResolvedProfileTokenIdentity,
  type StoredProviderCredentialRecord,
  type UserRepository,
  type UserRole,
  type UserStatus,
} from './repositories.js';

const ALLOWED_SETTINGS_SET: ReadonlySet<string> = new Set(ALLOWED_SETTING_KEYS);

function requireFirstRow<T>(rows: readonly T[], context: string): T {
  const first = rows[0];
  if (first === undefined) {
    throw new Error(`Expected SQL result row for ${context}, got 0 rows.`);
  }
  return first;
}

function toIsoTimestamp(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string') return value;
  return new Date().toISOString();
}

function normalizeEmail(raw: string): string {
  const email = raw.trim().toLowerCase();
  if (!email || !email.includes('@') || email.length > 254) {
    throw new Error('Invalid owner/user email address.');
  }
  return email;
}

function normalizeProfileName(raw: string): string {
  const name = raw.trim();
  if (!name || name.length > 64) {
    throw new Error('Profile name must be between 1 and 64 characters.');
  }
  return name;
}

export function sanitizeProfileSettingsObject(
  input: Readonly<Record<string, unknown>>,
): Record<string, string> {
  const clean: Record<string, string> = {};
  for (const [key, val] of Object.entries(input)) {
    if (!ALLOWED_SETTINGS_SET.has(key)) continue;
    if (typeof val === 'string') clean[key] = val;
    else if (typeof val === 'number' || typeof val === 'boolean') clean[key] = String(val);
  }
  return clean;
}

function mapUserRow(row: Record<string, unknown>): CloudUser {
  return {
    id: String(row.id),
    email: String(row.email),
    displayName: String(row.display_name),
    role: (row.role === 'owner' ? 'owner' : 'user') as UserRole,
    status: (row.status === 'disabled' ? 'disabled' : 'active') as UserStatus,
    createdAt: toIsoTimestamp(row.created_at),
    updatedAt: toIsoTimestamp(row.updated_at),
  };
}

function mapProfileRow(row: Record<string, unknown>): CloudProfile {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    name: String(row.name),
    isDefault: Boolean(row.is_default),
    createdAt: toIsoTimestamp(row.created_at),
    updatedAt: toIsoTimestamp(row.updated_at),
  };
}

function mapCredentialRow(row: Record<string, unknown>): StoredProviderCredentialRecord {
  const hasEnvelope =
    row.envelope_version !== null &&
    row.envelope_version !== undefined &&
    typeof row.key_id === 'string' &&
    typeof row.encrypted_dek === 'string' &&
    typeof row.dek_iv === 'string' &&
    typeof row.dek_tag === 'string' &&
    typeof row.ciphertext === 'string' &&
    typeof row.iv === 'string' &&
    typeof row.auth_tag === 'string';

  const envelope: EncryptedCredentialEnvelope | null = hasEnvelope
    ? {
        envelopeVersion: Number(row.envelope_version),
        keyId: String(row.key_id),
        encryptedDek: String(row.encrypted_dek),
        dekIv: String(row.dek_iv),
        dekTag: String(row.dek_tag),
        ciphertext: String(row.ciphertext),
        iv: String(row.iv),
        authTag: String(row.auth_tag),
      }
    : null;

  return {
    id: String(row.id),
    userId: String(row.user_id),
    profileId: String(row.profile_id),
    provider: String(row.provider) as CloudProviderId,
    enabled: Boolean(row.enabled),
    envelope,
    createdAt: toIsoTimestamp(row.created_at),
    updatedAt: toIsoTimestamp(row.updated_at),
  };
}

function mapProfileTokenRow(row: Record<string, unknown>): ProfileTokenRecord {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    profileId: String(row.profile_id),
    tokenHint: String(row.token_hint),
    label: String(row.label),
    createdAt: toIsoTimestamp(row.created_at),
    lastUsedAt: row.last_used_at ? toIsoTimestamp(row.last_used_at) : null,
    revokedAt: row.revoked_at ? toIsoTimestamp(row.revoked_at) : null,
    rotatedFromTokenId: row.rotated_from_token_id ? String(row.rotated_from_token_id) : null,
  };
}

class PgUserRepository implements UserRepository {
  public constructor(private readonly db: SqlClient) {}

  public async findById(userId: string): Promise<CloudUser | null> {
    const res = await this.db.query(
      'SELECT id, email, display_name, role, status, created_at, updated_at FROM users WHERE id = $1',
      [userId],
    );
    return res.rows[0] ? mapUserRow(res.rows[0]) : null;
  }

  public async findByEmail(email: string): Promise<CloudUser | null> {
    const normalized = normalizeEmail(email);
    const res = await this.db.query(
      'SELECT id, email, display_name, role, status, created_at, updated_at FROM users WHERE email = $1',
      [normalized],
    );
    return res.rows[0] ? mapUserRow(res.rows[0]) : null;
  }

  public async createUser(input: {
    email: string;
    displayName: string;
    role: UserRole;
  }): Promise<CloudUser> {
    const id = randomUUID();
    const email = normalizeEmail(input.email);
    const displayName = input.displayName.trim() || 'Owner';
    const res = await this.db.query(
      `INSERT INTO users (id, email, display_name, role, status)
       VALUES ($1, $2, $3, $4, 'active')
       RETURNING id, email, display_name, role, status, created_at, updated_at`,
      [id, email, displayName, input.role],
    );
    return mapUserRow(requireFirstRow(res.rows, 'INSERT users'));
  }
}

class PgProfileRepository implements ProfileRepository {
  public constructor(private readonly db: SqlExecutor) {}

  public async listByUser(userId: string): Promise<readonly CloudProfile[]> {
    const res = await this.db.query(
      `SELECT id, user_id, name, is_default, created_at, updated_at
       FROM profiles
       WHERE user_id = $1
       ORDER BY is_default DESC, created_at ASC`,
      [userId],
    );
    return res.rows.map(mapProfileRow);
  }

  public async findByIdForUser(userId: string, profileId: string): Promise<CloudProfile | null> {
    const res = await this.db.query(
      `SELECT id, user_id, name, is_default, created_at, updated_at
       FROM profiles
       WHERE id = $1 AND user_id = $2`,
      [profileId, userId],
    );
    return res.rows[0] ? mapProfileRow(res.rows[0]) : null;
  }

  public async createProfile(input: {
    userId: string;
    name: string;
    isDefault?: boolean;
  }): Promise<CloudProfile> {
    const cleanName = normalizeProfileName(input.name);
    return this.db.transaction(async (tx) => {
      const existingRes = await tx.query(
        'SELECT id FROM profiles WHERE user_id = $1 ORDER BY created_at ASC',
        [input.userId],
      );
      const shouldBeDefault = input.isDefault === true || existingRes.rows.length === 0;
      if (shouldBeDefault && existingRes.rows.length > 0) {
        await tx.query('UPDATE profiles SET is_default = FALSE WHERE user_id = $1 AND is_default = TRUE', [
          input.userId,
        ]);
      }

      const profileId = randomUUID();
      const inserted = await tx.query(
        `INSERT INTO profiles (id, user_id, name, is_default)
         VALUES ($1, $2, $3, $4)
         RETURNING id, user_id, name, is_default, created_at, updated_at`,
        [profileId, input.userId, cleanName, shouldBeDefault],
      );
      await tx.query(
        `INSERT INTO profile_settings (profile_id, settings_json)
         VALUES ($1, '{}'::jsonb)
         ON CONFLICT (profile_id) DO NOTHING`,
        [profileId],
      );
      await tx.query(
        `INSERT INTO provider_credentials (id, user_id, profile_id, provider, enabled)
         VALUES ($1, $2, $3, 'opensubtitles_v3', TRUE)
         ON CONFLICT (profile_id, provider) DO NOTHING`,
        [randomUUID(), input.userId, profileId],
      );
      return mapProfileRow(requireFirstRow(inserted.rows, 'INSERT profiles'));
    });
  }

  public async renameProfile(
    userId: string,
    profileId: string,
    name: string,
  ): Promise<CloudProfile | null> {
    const cleanName = normalizeProfileName(name);
    const res = await this.db.query(
      `UPDATE profiles
       SET name = $3, updated_at = NOW()
       WHERE id = $1 AND user_id = $2
       RETURNING id, user_id, name, is_default, created_at, updated_at`,
      [profileId, userId, cleanName],
    );
    return res.rows[0] ? mapProfileRow(res.rows[0]) : null;
  }

  public async setDefaultProfile(userId: string, profileId: string): Promise<CloudProfile | null> {
    return this.db.transaction(async (tx) => {
      const target = await tx.query(
        'SELECT id FROM profiles WHERE id = $1 AND user_id = $2',
        [profileId, userId],
      );
      if (target.rows.length === 0) return null;

      await tx.query(
        'UPDATE profiles SET is_default = FALSE, updated_at = NOW() WHERE user_id = $1 AND is_default = TRUE',
        [userId],
      );
      const updated = await tx.query(
        `UPDATE profiles SET is_default = TRUE, updated_at = NOW()
         WHERE id = $1 AND user_id = $2
         RETURNING id, user_id, name, is_default, created_at, updated_at`,
        [profileId, userId],
      );
      return updated.rows[0] ? mapProfileRow(updated.rows[0]) : null;
    });
  }

  public async deleteProfile(userId: string, profileId: string): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      const allRes = await tx.query(
        'SELECT id, is_default FROM profiles WHERE user_id = $1 ORDER BY created_at ASC',
        [userId],
      );
      if (allRes.rows.length <= 1) {
        throw new Error('Cannot delete the last remaining profile for a user.');
      }
      const victim = allRes.rows.find((r) => String(r.id) === profileId);
      if (!victim) return false;

      await tx.query('DELETE FROM profiles WHERE id = $1 AND user_id = $2', [profileId, userId]);
      if (victim.is_default) {
        const replacement = allRes.rows.find((r) => String(r.id) !== profileId);
        if (replacement) {
          await tx.query(
            'UPDATE profiles SET is_default = TRUE, updated_at = NOW() WHERE id = $1 AND user_id = $2',
            [String(replacement.id), userId],
          );
        }
      }
      return true;
    });
  }
}

class PgProfileSettingsRepository implements ProfileSettingsRepository {
  public constructor(private readonly db: SqlClient) {}

  public async getSettings(profileId: string): Promise<CloudProfileSettingsRecord | null> {
    const res = await this.db.query(
      'SELECT profile_id, settings_json, updated_at FROM profile_settings WHERE profile_id = $1',
      [profileId],
    );
    const row = res.rows[0];
    if (!row) return null;
    const rawJson =
      typeof row.settings_json === 'string'
        ? (JSON.parse(row.settings_json) as Record<string, unknown>)
        : ((row.settings_json ?? {}) as Record<string, unknown>);
    return {
      profileId: String(row.profile_id),
      settings: sanitizeProfileSettingsObject(rawJson),
      updatedAt: toIsoTimestamp(row.updated_at),
    };
  }

  public async getSettingsForUser(
    userId: string,
    profileId: string,
  ): Promise<CloudProfileSettingsRecord | null> {
    const res = await this.db.query(
      `SELECT ps.profile_id, ps.settings_json, ps.updated_at
       FROM profile_settings ps
       INNER JOIN profiles p ON p.id = ps.profile_id
       WHERE ps.profile_id = $1 AND p.user_id = $2`,
      [profileId, userId],
    );
    const row = res.rows[0];
    if (!row) return null;
    const rawJson =
      typeof row.settings_json === 'string'
        ? (JSON.parse(row.settings_json) as Record<string, unknown>)
        : ((row.settings_json ?? {}) as Record<string, unknown>);
    return {
      profileId: String(row.profile_id),
      settings: sanitizeProfileSettingsObject(rawJson),
      updatedAt: toIsoTimestamp(row.updated_at),
    };
  }

  public async upsertSettings(
    profileId: string,
    settings: Readonly<Record<string, string>>,
  ): Promise<CloudProfileSettingsRecord> {
    const clean = sanitizeProfileSettingsObject(settings);
    const res = await this.db.query(
      `INSERT INTO profile_settings (profile_id, settings_json, updated_at)
       VALUES ($1, $2::jsonb, NOW())
       ON CONFLICT (profile_id)
       DO UPDATE SET settings_json = EXCLUDED.settings_json, updated_at = NOW()
       RETURNING profile_id, settings_json, updated_at`,
      [profileId, JSON.stringify(clean)],
    );
    const row = requireFirstRow(res.rows, 'UPSERT profile_settings');
    const rawJson =
      typeof row.settings_json === 'string'
        ? (JSON.parse(row.settings_json) as Record<string, unknown>)
        : ((row.settings_json ?? {}) as Record<string, unknown>);
    return {
      profileId: String(row.profile_id),
      settings: sanitizeProfileSettingsObject(rawJson),
      updatedAt: toIsoTimestamp(row.updated_at),
    };
  }

  public async upsertSettingsForUser(
    userId: string,
    profileId: string,
    settings: Readonly<Record<string, string>>,
  ): Promise<CloudProfileSettingsRecord | null> {
    const owned = await this.db.query(
      'SELECT id FROM profiles WHERE id = $1 AND user_id = $2',
      [profileId, userId],
    );
    if (owned.rows.length === 0) return null;
    return this.upsertSettings(profileId, settings);
  }
}

class PgProviderCredentialRepository implements ProviderCredentialRepository {
  public constructor(private readonly db: SqlExecutor) {}

  public async listByProfile(
    userId: string,
    profileId: string,
  ): Promise<readonly StoredProviderCredentialRecord[]> {
    const res = await this.db.query(
      `SELECT id, user_id, profile_id, provider, enabled,
              envelope_version, key_id, encrypted_dek, dek_iv, dek_tag, ciphertext, iv, auth_tag,
              created_at, updated_at
       FROM provider_credentials
       WHERE user_id = $1 AND profile_id = $2
       ORDER BY provider ASC`,
      [userId, profileId],
    );
    return res.rows.map(mapCredentialRow);
  }

  public async getByProfileAndProvider(
    userId: string,
    profileId: string,
    provider: CloudProviderId,
  ): Promise<StoredProviderCredentialRecord | null> {
    const res = await this.db.query(
      `SELECT id, user_id, profile_id, provider, enabled,
              envelope_version, key_id, encrypted_dek, dek_iv, dek_tag, ciphertext, iv, auth_tag,
              created_at, updated_at
       FROM provider_credentials
       WHERE user_id = $1 AND profile_id = $2 AND provider = $3`,
      [userId, profileId, provider],
    );
    return res.rows[0] ? mapCredentialRow(res.rows[0]) : null;
  }

  public async upsertEncryptedCredential(input: {
    userId: string;
    profileId: string;
    provider: CloudProviderId;
    enabled: boolean;
    envelope: EncryptedCredentialEnvelope | null;
  }): Promise<StoredProviderCredentialRecord> {
    const id = randomUUID();
    const env = input.envelope;
    const res = await this.db.query(
      `INSERT INTO provider_credentials (
         id, user_id, profile_id, provider, enabled,
         envelope_version, key_id, encrypted_dek, dek_iv, dek_tag, ciphertext, iv, auth_tag,
         updated_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, NOW())
       ON CONFLICT (profile_id, provider)
       DO UPDATE SET
         enabled = EXCLUDED.enabled,
         envelope_version = EXCLUDED.envelope_version,
         key_id = EXCLUDED.key_id,
         encrypted_dek = EXCLUDED.encrypted_dek,
         dek_iv = EXCLUDED.dek_iv,
         dek_tag = EXCLUDED.dek_tag,
         ciphertext = EXCLUDED.ciphertext,
         iv = EXCLUDED.iv,
         auth_tag = EXCLUDED.auth_tag,
         updated_at = NOW()
       WHERE provider_credentials.user_id = EXCLUDED.user_id
       RETURNING id, user_id, profile_id, provider, enabled,
                 envelope_version, key_id, encrypted_dek, dek_iv, dek_tag, ciphertext, iv, auth_tag,
                 created_at, updated_at`,
      [
        id,
        input.userId,
        input.profileId,
        input.provider,
        input.enabled,
        env ? env.envelopeVersion : null,
        env ? env.keyId : null,
        env ? env.encryptedDek : null,
        env ? env.dekIv : null,
        env ? env.dekTag : null,
        env ? env.ciphertext : null,
        env ? env.iv : null,
        env ? env.authTag : null,
      ],
    );
    return mapCredentialRow(requireFirstRow(res.rows, 'UPSERT provider_credentials'));
  }

  public async setProviderEnabled(
    userId: string,
    profileId: string,
    provider: CloudProviderId,
    enabled: boolean,
  ): Promise<StoredProviderCredentialRecord | null> {
    const existing = await this.getByProfileAndProvider(userId, profileId, provider);
    if (!existing) {
      return this.upsertEncryptedCredential({
        userId,
        profileId,
        provider,
        enabled: provider === 'opensubtitles_v3' ? enabled : false,
        envelope: null,
      });
    }

    const effectiveEnabled =
      provider === 'opensubtitles_v3' ? enabled : enabled && existing.envelope !== null;

    const res = await this.db.query(
      `UPDATE provider_credentials
       SET enabled = $4, updated_at = NOW()
       WHERE user_id = $1 AND profile_id = $2 AND provider = $3
       RETURNING id, user_id, profile_id, provider, enabled,
                 envelope_version, key_id, encrypted_dek, dek_iv, dek_tag, ciphertext, iv, auth_tag,
                 created_at, updated_at`,
      [userId, profileId, provider, effectiveEnabled],
    );
    return res.rows[0] ? mapCredentialRow(res.rows[0]) : null;
  }

  public async clearCredentialSecret(
    userId: string,
    profileId: string,
    provider: CloudProviderId,
  ): Promise<StoredProviderCredentialRecord | null> {
    const res = await this.db.query(
      `UPDATE provider_credentials
       SET enabled = FALSE,
           envelope_version = NULL,
           key_id = NULL,
           encrypted_dek = NULL,
           dek_iv = NULL,
           dek_tag = NULL,
           ciphertext = NULL,
           iv = NULL,
           auth_tag = NULL,
           updated_at = NOW()
       WHERE user_id = $1 AND profile_id = $2 AND provider = $3
       RETURNING id, user_id, profile_id, provider, enabled,
                 envelope_version, key_id, encrypted_dek, dek_iv, dek_tag, ciphertext, iv, auth_tag,
                 created_at, updated_at`,
      [userId, profileId, provider],
    );
    return res.rows[0] ? mapCredentialRow(res.rows[0]) : null;
  }

  public async listEncryptedKeyVersions(): Promise<readonly CredentialKeyVersionSummary[]> {
    const res = await this.db.query(
      `SELECT key_id, envelope_version, COUNT(*)::int AS row_count
       FROM provider_credentials
       WHERE envelope_version IS NOT NULL AND ciphertext IS NOT NULL
       GROUP BY key_id, envelope_version
       ORDER BY key_id ASC, envelope_version ASC`,
    );
    return res.rows.map((r) => ({
      keyId: String(r.key_id),
      envelopeVersion: Number(r.envelope_version),
      count: Number(r.row_count),
    }));
  }

  public async rotateCredentialEnvelopes(input: {
    targetKeyId: string;
    targetEnvelopeVersion: number;
    batchSize?: number;
    rewrap: (record: StoredProviderCredentialRecord) => EncryptedCredentialEnvelope;
  }): Promise<{ rotatedCount: number; rotatedProfileIds: readonly string[] }> {
    const batchSize = Math.min(Math.max(Math.trunc(input.batchSize ?? 100), 1), 500);
    let rotatedCount = 0;
    const rotatedProfileIds = new Set<string>();

    while (true) {
      const batchResult = await this.db.transaction(async (tx) => {
        const res = await tx.query(
          `SELECT id, user_id, profile_id, provider, enabled,
                  envelope_version, key_id, encrypted_dek, dek_iv, dek_tag, ciphertext, iv, auth_tag,
                  created_at, updated_at
           FROM provider_credentials
           WHERE envelope_version IS NOT NULL
             AND ciphertext IS NOT NULL
             AND (key_id <> $1 OR envelope_version <> $2)
           ORDER BY id ASC
           LIMIT $3
           FOR UPDATE`,
          [input.targetKeyId, input.targetEnvelopeVersion, batchSize],
        );

        const records = res.rows.map(mapCredentialRow);
        if (records.length === 0) {
          return { processed: 0, profileIds: [] as string[] };
        }

        const profileIds: string[] = [];
        for (const rec of records) {
          const nextEnvelope = input.rewrap(rec);
          await tx.query(
            `UPDATE provider_credentials
             SET envelope_version = $1,
                 key_id = $2,
                 encrypted_dek = $3,
                 dek_iv = $4,
                 dek_tag = $5,
                 ciphertext = $6,
                 iv = $7,
                 auth_tag = $8,
                 updated_at = NOW()
             WHERE id = $9`,
            [
              nextEnvelope.envelopeVersion,
              nextEnvelope.keyId,
              nextEnvelope.encryptedDek,
              nextEnvelope.dekIv,
              nextEnvelope.dekTag,
              nextEnvelope.ciphertext,
              nextEnvelope.iv,
              nextEnvelope.authTag,
              rec.id,
            ],
          );
          profileIds.push(rec.profileId);
        }

        return { processed: records.length, profileIds };
      });

      if (batchResult.processed === 0) break;
      rotatedCount += batchResult.processed;
      for (const pid of batchResult.profileIds) {
        rotatedProfileIds.add(pid);
      }
    }

    return {
      rotatedCount,
      rotatedProfileIds: Array.from(rotatedProfileIds),
    };
  }
}

class PgProfileTokenRepository implements ProfileTokenRepository {
  public constructor(private readonly db: SqlExecutor) {}

  public async listByProfile(
    userId: string,
    profileId: string,
  ): Promise<readonly ProfileTokenRecord[]> {
    const res = await this.db.query(
      `SELECT id, user_id, profile_id, token_hint, label, created_at, last_used_at, revoked_at, rotated_from_token_id
       FROM profile_tokens
       WHERE user_id = $1 AND profile_id = $2
       ORDER BY created_at DESC`,
      [userId, profileId],
    );
    return res.rows.map(mapProfileTokenRow);
  }

  public async createToken(input: {
    userId: string;
    profileId: string;
    label?: string;
  }): Promise<IssuedProfileToken> {
    const plaintextToken = generateOpaqueProfileToken();
    const tokenHash = hashProfileToken(plaintextToken);
    const tokenHint = buildProfileTokenHint(plaintextToken);
    const id = randomUUID();
    const label = input.label?.trim().slice(0, 64) || 'stremio';

    const res = await this.db.query(
      `INSERT INTO profile_tokens (id, user_id, profile_id, token_hash, token_hint, label)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, user_id, profile_id, token_hint, label, created_at, last_used_at, revoked_at, rotated_from_token_id`,
      [id, input.userId, input.profileId, tokenHash, tokenHint, label],
    );

    return {
      token: mapProfileTokenRow(requireFirstRow(res.rows, 'INSERT profile_tokens')),
      plaintextToken,
    };
  }

  public async createInitialTokenIfNoneActive(input: {
    userId: string;
    profileId: string;
    label?: string;
  }): Promise<IssuedProfileToken | null> {
    const plaintextToken = generateOpaqueProfileToken();
    const tokenHash = hashProfileToken(plaintextToken);
    const tokenHint = buildProfileTokenHint(plaintextToken);
    const id = randomUUID();
    const label = input.label?.trim().slice(0, 64) || 'stremio';

    return this.db.transaction(async (tx) => {
      // Serialize concurrent initial token issuance per profile on the parent row.
      const locked = await tx.query(
        'SELECT id FROM profiles WHERE id = $1 AND user_id = $2 FOR UPDATE',
        [input.profileId, input.userId],
      );
      if (locked.rows.length === 0) {
        throw new Error('Profile not found.');
      }

      const active = await tx.query(
        `SELECT id FROM profile_tokens
         WHERE user_id = $1 AND profile_id = $2 AND revoked_at IS NULL
         LIMIT 1`,
        [input.userId, input.profileId],
      );
      if (active.rows.length > 0) {
        return null;
      }

      const inserted = await tx.query(
        `INSERT INTO profile_tokens (id, user_id, profile_id, token_hash, token_hint, label)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id, user_id, profile_id, token_hint, label, created_at, last_used_at, revoked_at, rotated_from_token_id`,
        [id, input.userId, input.profileId, tokenHash, tokenHint, label],
      );

      return {
        token: mapProfileTokenRow(requireFirstRow(inserted.rows, 'INSERT initial profile_tokens')),
        plaintextToken,
      };
    });
  }

  public async rotateActiveTokens(input: {
    userId: string;
    profileId: string;
    label?: string;
    tokenIdToRotate?: string;
  }): Promise<IssuedProfileToken> {
    const plaintextToken = generateOpaqueProfileToken();
    const tokenHash = hashProfileToken(plaintextToken);
    const tokenHint = buildProfileTokenHint(plaintextToken);
    const newId = randomUUID();
    const label = input.label?.trim().slice(0, 64) || 'stremio';

    return this.db.transaction(async (tx) => {
      // Serialize concurrent rotations on the parent profile row so stale tokens cannot remain active.
      const locked = await tx.query(
        'SELECT id FROM profiles WHERE id = $1 AND user_id = $2 FOR UPDATE',
        [input.profileId, input.userId],
      );
      if (locked.rows.length === 0) {
        throw new Error('Profile not found.');
      }

      let rotatedFromId: string | null = null;
      if (input.tokenIdToRotate) {
        const rev = await tx.query(
          `UPDATE profile_tokens
           SET revoked_at = COALESCE(revoked_at, NOW())
           WHERE id = $1 AND user_id = $2 AND profile_id = $3
           RETURNING id`,
          [input.tokenIdToRotate, input.userId, input.profileId],
        );
        if (rev.rows[0]) rotatedFromId = String(rev.rows[0].id);
      } else {
        const rev = await tx.query(
          `UPDATE profile_tokens
           SET revoked_at = NOW()
           WHERE user_id = $1 AND profile_id = $2 AND revoked_at IS NULL
           RETURNING id`,
          [input.userId, input.profileId],
        );
        if (rev.rows[0]) rotatedFromId = String(rev.rows[0].id);
      }

      const inserted = await tx.query(
        `INSERT INTO profile_tokens (
           id, user_id, profile_id, token_hash, token_hint, label, rotated_from_token_id
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING id, user_id, profile_id, token_hint, label, created_at, last_used_at, revoked_at, rotated_from_token_id`,
        [newId, input.userId, input.profileId, tokenHash, tokenHint, label, rotatedFromId],
      );

      return {
        token: mapProfileTokenRow(requireFirstRow(inserted.rows, 'ROTATE INSERT profile_tokens')),
        plaintextToken,
      };
    });
  }

  public async revokeToken(
    userId: string,
    profileId: string,
    tokenId: string,
  ): Promise<boolean> {
    const res = await this.db.query(
      `UPDATE profile_tokens
       SET revoked_at = COALESCE(revoked_at, NOW())
       WHERE id = $1 AND user_id = $2 AND profile_id = $3 AND revoked_at IS NULL
       RETURNING id`,
      [tokenId, userId, profileId],
    );
    return res.rows.length > 0;
  }

  public async revokeAllProfileTokens(userId: string, profileId: string): Promise<number> {
    const res = await this.db.query(
      `UPDATE profile_tokens
       SET revoked_at = COALESCE(revoked_at, NOW())
       WHERE user_id = $1 AND profile_id = $2 AND revoked_at IS NULL
       RETURNING id`,
      [userId, profileId],
    );
    return res.rows.length;
  }

  public async resolveActiveByPlaintextToken(
    plaintextToken: string,
  ): Promise<ResolvedProfileTokenIdentity | null> {
    if (!isValidOpaqueProfileTokenFormat(plaintextToken)) {
      return null;
    }
    const tokenHash = hashProfileToken(plaintextToken);
    const res = await this.db.query(
      `SELECT t.id AS token_id,
              t.user_id AS user_id,
              t.profile_id AS profile_id,
              p.name AS profile_name,
              u.role AS user_role
       FROM profile_tokens t
       INNER JOIN profiles p ON p.id = t.profile_id AND p.user_id = t.user_id
       INNER JOIN users u ON u.id = t.user_id
       WHERE t.token_hash = $1
         AND t.revoked_at IS NULL
         AND u.status = 'active'`,
      [tokenHash],
    );
    const row = res.rows[0];
    if (!row) return null;

    const tokenId = String(row.token_id);
    // Update last_used_at non-fatally for auditability
    await this.db
      .query('UPDATE profile_tokens SET last_used_at = NOW() WHERE id = $1', [tokenId])
      .catch(() => {});

    return {
      tokenId,
      userId: String(row.user_id),
      profileId: String(row.profile_id),
      profileName: String(row.profile_name),
      userRole: (row.user_role === 'owner' ? 'owner' : 'user') as UserRole,
    };
  }
}

export function createPgCloudRepositories(executor: SqlExecutor): CloudPersistenceRepositories {
  const users = new PgUserRepository(executor);
  const profiles = new PgProfileRepository(executor);
  const settings = new PgProfileSettingsRepository(executor);
  const credentials = new PgProviderCredentialRepository(executor);
  const tokens = new PgProfileTokenRepository(executor);

  return {
    users,
    profiles,
    settings,
    credentials,
    tokens,
    async ensureOwnerBootstrap(input: {
      email: string;
      displayName: string;
      defaultProfileName?: string;
    }): Promise<OwnerBootstrapResult> {
      const email = normalizeEmail(input.email);
      const displayName = input.displayName.trim() || 'Owner';
      const defaultProfileName = normalizeProfileName(input.defaultProfileName || 'Principal');

      return executor.transaction(async (tx) => {
        const txUsers = new PgUserRepository(tx);
        let owner = await txUsers.findByEmail(email);
        let createdOwner = false;

        if (!owner) {
          owner = await txUsers.createUser({ email, displayName, role: 'owner' });
          createdOwner = true;
        }

        const profRes = await tx.query(
          `SELECT id, user_id, name, is_default, created_at, updated_at
           FROM profiles
           WHERE user_id = $1
           ORDER BY is_default DESC, created_at ASC`,
          [owner.id],
        );
        let userProfiles = profRes.rows.map(mapProfileRow);
        let createdDefaultProfile = false;

        if (userProfiles.length === 0) {
          const profileId = randomUUID();
          const insertedProf = await tx.query(
            `INSERT INTO profiles (id, user_id, name, is_default)
             VALUES ($1, $2, $3, TRUE)
             RETURNING id, user_id, name, is_default, created_at, updated_at`,
            [profileId, owner.id, defaultProfileName],
          );
          await tx.query(
            `INSERT INTO profile_settings (profile_id, settings_json)
             VALUES ($1, '{}'::jsonb)
             ON CONFLICT (profile_id) DO NOTHING`,
            [profileId],
          );
          await tx.query(
            `INSERT INTO provider_credentials (id, user_id, profile_id, provider, enabled)
             VALUES ($1, $2, $3, 'opensubtitles_v3', TRUE)
             ON CONFLICT (profile_id, provider) DO NOTHING`,
            [randomUUID(), owner.id, profileId],
          );
          userProfiles = [mapProfileRow(requireFirstRow(insertedProf.rows, 'BOOTSTRAP INSERT profile'))];
          createdDefaultProfile = true;
        }

        const defaultProfile =
          userProfiles.find((p) => p.isDefault) ??
          requireFirstRow(userProfiles, 'bootstrap defaultProfile');

        return {
          owner,
          profiles: userProfiles,
          defaultProfile,
          createdOwner,
          createdDefaultProfile,
        };
      });
    },
  };
}
