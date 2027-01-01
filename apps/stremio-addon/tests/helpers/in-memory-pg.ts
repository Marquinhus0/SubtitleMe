import {
  DatabaseExecutionError,
  type SqlClient,
  type SqlExecutor,
  type SqlQueryResult,
} from '../../src/cloud/db-types.js';

interface MigrationRow extends Record<string, unknown> {
  version: number;
  name: string;
  checksum: string;
  applied_at: Date;
}

interface UserRow extends Record<string, unknown> {
  id: string;
  email: string;
  display_name: string;
  role: string;
  status: string;
  created_at: Date;
  updated_at: Date;
}

interface ProfileRow extends Record<string, unknown> {
  id: string;
  user_id: string;
  name: string;
  is_default: boolean;
  created_at: Date;
  updated_at: Date;
}

interface ProfileSettingsRow extends Record<string, unknown> {
  profile_id: string;
  settings_json: Record<string, unknown>;
  updated_at: Date;
}

interface ProviderCredentialRow extends Record<string, unknown> {
  id: string;
  user_id: string;
  profile_id: string;
  provider: string;
  enabled: boolean;
  envelope_version: number | null;
  key_id: string | null;
  encrypted_dek: string | null;
  dek_iv: string | null;
  dek_tag: string | null;
  ciphertext: string | null;
  iv: string | null;
  auth_tag: string | null;
  created_at: Date;
  updated_at: Date;
}

interface ProfileTokenRow extends Record<string, unknown> {
  id: string;
  user_id: string;
  profile_id: string;
  token_hash: string;
  token_hint: string;
  label: string;
  created_at: Date;
  last_used_at: Date | null;
  revoked_at: Date | null;
  rotated_from_token_id: string | null;
}

interface SchemaState {
  hasMigrationsTable: boolean;
  hasUsersTable: boolean;
  hasProfilesTable: boolean;
  hasProfileSettingsTable: boolean;
  hasProviderCredentialsTable: boolean;
  hasProfileTokensTable: boolean;
  hasCompositeUserProfileFks: boolean;
  migrations: MigrationRow[];
  users: UserRow[];
  profiles: ProfileRow[];
  profileSettings: ProfileSettingsRow[];
  providerCredentials: ProviderCredentialRow[];
  profileTokens: ProfileTokenRow[];
}

function cloneState(s: SchemaState): SchemaState {
  return {
    ...s,
    migrations: s.migrations.map((r) => ({ ...r, applied_at: new Date(r.applied_at) })),
    users: s.users.map((r) => ({
      ...r,
      created_at: new Date(r.created_at),
      updated_at: new Date(r.updated_at),
    })),
    profiles: s.profiles.map((r) => ({
      ...r,
      created_at: new Date(r.created_at),
      updated_at: new Date(r.updated_at),
    })),
    profileSettings: s.profileSettings.map((r) => ({
      ...r,
      settings_json: { ...r.settings_json },
      updated_at: new Date(r.updated_at),
    })),
    providerCredentials: s.providerCredentials.map((r) => ({
      ...r,
      created_at: new Date(r.created_at),
      updated_at: new Date(r.updated_at),
    })),
    profileTokens: s.profileTokens.map((r) => ({
      ...r,
      created_at: new Date(r.created_at),
      last_used_at: r.last_used_at ? new Date(r.last_used_at) : null,
      revoked_at: r.revoked_at ? new Date(r.revoked_at) : null,
    })),
  };
}

/**
 * Deterministic transactional in-memory PostgreSQL SQL executor for Sprint 32.2 unit &
 * integration tests when no local PostgreSQL daemon or Docker runtime is available.
 * Enforces constraints, cascades, transactions, and rollbacks on real repository SQL queries.
 */
export class InMemoryPostgresExecutor implements SqlExecutor {
  private state: SchemaState = {
    hasMigrationsTable: false,
    hasUsersTable: false,
    hasProfilesTable: false,
    hasProfileSettingsTable: false,
    hasProviderCredentialsTable: false,
    hasProfileTokensTable: false,
    hasCompositeUserProfileFks: false,
    migrations: [],
    users: [],
    profiles: [],
    profileSettings: [],
    providerCredentials: [],
    profileTokens: [],
  };

  private available = true;
  private closed = false;

  public setAvailable(next: boolean): void {
    this.available = next;
  }

  /** Test inspection helper to assert zero plaintext secrets/tokens are stored. */
  public inspectTables(): Readonly<SchemaState> {
    return cloneState(this.state);
  }

  public getPoolConfigSummary(): ReturnType<SqlExecutor['getPoolConfigSummary']> {
    return {
      maxConnections: 10,
      idleTimeoutMs: 30_000,
      connectionTimeoutMs: 5_000,
      statementTimeoutMs: 10_000,
      sslEnabled: false,
    };
  }

  public async ping(): Promise<boolean> {
    return !this.closed && this.available;
  }

  public async close(): Promise<void> {
    this.closed = true;
  }

  public async transaction<T>(fn: (tx: SqlClient) => Promise<T>): Promise<T> {
    if (this.closed || !this.available) {
      throw new DatabaseExecutionError('Database unavailable for transaction.', 'ECONNREFUSED');
    }
    const snapshot = cloneState(this.state);
    try {
      return await fn({
        query: <R extends Record<string, unknown>>(sql: string, params?: readonly unknown[]) =>
          this.executeOnState<R>(this.state, sql, params ?? []),
      });
    } catch (err) {
      this.state = snapshot;
      throw err;
    }
  }

  public async query<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params: readonly unknown[] = [],
  ): Promise<SqlQueryResult<T>> {
    if (this.closed || !this.available) {
      throw new DatabaseExecutionError('Database unavailable.', 'ECONNREFUSED');
    }
    return this.executeOnState<T>(this.state, sql, params);
  }

  private async executeOnState<T extends Record<string, unknown>>(
    st: SchemaState,
    rawSql: string,
    params: readonly unknown[],
  ): Promise<SqlQueryResult<T>> {
    const sql = rawSql.replace(/\s+/g, ' ').trim();
    const ok = <R extends Record<string, unknown>>(rows: R[]): SqlQueryResult<T> => ({
      rows: rows as unknown as readonly T[],
      rowCount: rows.length,
    });

    if (sql === 'SELECT 1 AS ok') {
      return ok([{ ok: 1 }]);
    }

    // DDL: schema_migrations
    if (sql.startsWith('CREATE TABLE IF NOT EXISTS schema_migrations')) {
      st.hasMigrationsTable = true;
      return ok([]);
    }

    // DDL: initial migration up
    if (
      sql.includes('CREATE TABLE IF NOT EXISTS users') &&
      sql.includes('CREATE TABLE IF NOT EXISTS profile_tokens')
    ) {
      st.hasUsersTable = true;
      st.hasProfilesTable = true;
      st.hasProfileSettingsTable = true;
      st.hasProviderCredentialsTable = true;
      st.hasProfileTokensTable = true;
      return ok([]);
    }

    // DDL: migration 002 composite FKs up
    if (
      sql.includes('ADD CONSTRAINT uq_profiles_id_user_id') &&
      sql.includes('ADD CONSTRAINT fk_provider_credentials_profile_user')
    ) {
      st.hasCompositeUserProfileFks = true;
      return ok([]);
    }

    // DDL: migration 002 composite FKs down
    if (
      sql.includes('DROP CONSTRAINT IF EXISTS fk_profile_tokens_profile_user') &&
      sql.includes('DROP CONSTRAINT IF EXISTS uq_profiles_id_user_id')
    ) {
      st.hasCompositeUserProfileFks = false;
      return ok([]);
    }

    // DDL: initial migration down
    if (sql.includes('DROP TABLE IF EXISTS profile_tokens')) {
      st.hasProfileTokensTable = false;
      st.hasProviderCredentialsTable = false;
      st.hasProfileSettingsTable = false;
      st.hasProfilesTable = false;
      st.hasUsersTable = false;
      st.profileTokens = [];
      st.providerCredentials = [];
      st.profileSettings = [];
      st.profiles = [];
      st.users = [];
      return ok([]);
    }

    // Migrations queries
    if (sql.startsWith('SELECT version, name, checksum, applied_at FROM schema_migrations')) {
      if (!st.hasMigrationsTable) throw new DatabaseExecutionError('schema_migrations missing', '42P01');
      return ok([...st.migrations].sort((a, b) => a.version - b.version));
    }
    if (sql.startsWith('INSERT INTO schema_migrations')) {
      const version = Number(params[0]);
      if (st.migrations.some((m) => m.version === version)) {
        throw new DatabaseExecutionError('duplicate migration version', '23505');
      }
      st.migrations.push({
        version,
        name: String(params[1]),
        checksum: String(params[2]),
        applied_at: new Date(),
      });
      return ok([]);
    }
    if (sql.startsWith('DELETE FROM schema_migrations WHERE version = $1')) {
      const v = Number(params[0]);
      st.migrations = st.migrations.filter((m) => m.version !== v);
      return ok([]);
    }

    if (!st.hasUsersTable) {
      throw new DatabaseExecutionError('relation does not exist', '42P01');
    }

    // Users queries
    if (sql.startsWith('SELECT id, email, display_name, role, status, created_at, updated_at FROM users WHERE id = $1')) {
      return ok(st.users.filter((u) => u.id === String(params[0])));
    }
    if (sql.startsWith('SELECT id, email, display_name, role, status, created_at, updated_at FROM users WHERE email = $1')) {
      return ok(st.users.filter((u) => u.email === String(params[0])));
    }
    if (sql.startsWith('INSERT INTO users (id, email, display_name, role, status)')) {
      const email = String(params[1]);
      if (st.users.some((u) => u.email === email)) {
        throw new DatabaseExecutionError('duplicate key violates unique constraint users_email_key', '23505');
      }
      const now = new Date();
      const row: UserRow = {
        id: String(params[0]),
        email,
        display_name: String(params[2]),
        role: String(params[3]),
        status: 'active',
        created_at: now,
        updated_at: now,
      };
      st.users.push(row);
      return ok([row]);
    }

    // Profiles queries
    if (sql.startsWith('SELECT id, user_id, name, is_default, created_at, updated_at FROM profiles WHERE user_id = $1')) {
      const rows = st.profiles
        .filter((p) => p.user_id === String(params[0]))
        .sort((a, b) => Number(b.is_default) - Number(a.is_default) || a.created_at.getTime() - b.created_at.getTime());
      return ok(rows);
    }
    if (sql.startsWith('SELECT id, user_id, name, is_default, created_at, updated_at FROM profiles WHERE id = $1 AND user_id = $2')) {
      return ok(st.profiles.filter((p) => p.id === String(params[0]) && p.user_id === String(params[1])));
    }
    if (sql.startsWith('SELECT id FROM profiles WHERE user_id = $1 ORDER BY created_at ASC')) {
      return ok(
        st.profiles
          .filter((p) => p.user_id === String(params[0]))
          .sort((a, b) => a.created_at.getTime() - b.created_at.getTime())
          .map((p) => ({ id: p.id })),
      );
    }
    if (sql.startsWith('SELECT id, is_default FROM profiles WHERE user_id = $1 ORDER BY created_at ASC')) {
      return ok(
        st.profiles
          .filter((p) => p.user_id === String(params[0]))
          .sort((a, b) => a.created_at.getTime() - b.created_at.getTime())
          .map((p) => ({ id: p.id, is_default: p.is_default })),
      );
    }
    if (sql.startsWith('SELECT id FROM profiles WHERE id = $1 AND user_id = $2')) {
      return ok(
        st.profiles
          .filter((p) => p.id === String(params[0]) && p.user_id === String(params[1]))
          .map((p) => ({ id: p.id })),
      );
    }
    if (
      sql.startsWith(
        'SELECT id FROM profile_tokens WHERE user_id = $1 AND profile_id = $2 AND revoked_at IS NULL LIMIT 1',
      )
    ) {
      const hit = st.profileTokens.find(
        (t) =>
          t.user_id === String(params[0]) &&
          t.profile_id === String(params[1]) &&
          t.revoked_at === null,
      );
      return ok(hit ? [{ id: hit.id }] : []);
    }
    if (sql.startsWith('UPDATE profiles SET is_default = FALSE')) {
      const userId = String(params[0]);
      for (const p of st.profiles) {
        if (p.user_id === userId && p.is_default) {
          p.is_default = false;
          p.updated_at = new Date();
        }
      }
      return ok([]);
    }
    if (sql.startsWith('INSERT INTO profiles (id, user_id, name, is_default)')) {
      const id = String(params[0]);
      const userId = String(params[1]);
      const name = String(params[2]);
      const isDefault = Boolean(params[3]);
      if (!st.users.some((u) => u.id === userId)) {
        throw new DatabaseExecutionError('foreign key violation on user_id', '23503');
      }
      if (st.profiles.some((p) => p.user_id === userId && p.name === name)) {
        throw new DatabaseExecutionError('duplicate key uq_profiles_user_name', '23505');
      }
      if (isDefault && st.profiles.some((p) => p.user_id === userId && p.is_default)) {
        throw new DatabaseExecutionError('duplicate key uq_profiles_default_per_user', '23505');
      }
      const now = new Date();
      const row: ProfileRow = {
        id,
        user_id: userId,
        name,
        is_default: isDefault,
        created_at: now,
        updated_at: now,
      };
      st.profiles.push(row);
      return ok([row]);
    }
    if (sql.startsWith('UPDATE profiles SET name = $3')) {
      const id = String(params[0]);
      const userId = String(params[1]);
      const name = String(params[2]);
      const p = st.profiles.find((r) => r.id === id && r.user_id === userId);
      if (!p) return ok([]);
      if (st.profiles.some((r) => r.user_id === userId && r.name === name && r.id !== id)) {
        throw new DatabaseExecutionError('duplicate key uq_profiles_user_name', '23505');
      }
      p.name = name;
      p.updated_at = new Date();
      return ok([p]);
    }
    if (sql.startsWith('UPDATE profiles SET is_default = TRUE')) {
      const id = String(params[0]);
      const userId = String(params[1]);
      const p = st.profiles.find((r) => r.id === id && r.user_id === userId);
      if (!p) return ok([]);
      if (st.profiles.some((r) => r.user_id === userId && r.is_default && r.id !== id)) {
        throw new DatabaseExecutionError('duplicate key uq_profiles_default_per_user', '23505');
      }
      p.is_default = true;
      p.updated_at = new Date();
      return ok([p]);
    }
    if (sql.startsWith('DELETE FROM profiles WHERE id = $1 AND user_id = $2')) {
      const id = String(params[0]);
      const userId = String(params[1]);
      st.profiles = st.profiles.filter((r) => !(r.id === id && r.user_id === userId));
      // ON DELETE CASCADE cleanup
      st.profileSettings = st.profileSettings.filter((r) => r.profile_id !== id);
      st.providerCredentials = st.providerCredentials.filter((r) => r.profile_id !== id);
      st.profileTokens = st.profileTokens.filter((r) => r.profile_id !== id);
      return ok([]);
    }

    // Profile settings queries
    if (sql.startsWith('INSERT INTO profile_settings (profile_id, settings_json) VALUES ($1, \'{}\'::jsonb)')) {
      const profileId = String(params[0]);
      if (!st.profileSettings.some((s) => s.profile_id === profileId)) {
        st.profileSettings.push({ profile_id: profileId, settings_json: {}, updated_at: new Date() });
      }
      return ok([]);
    }
    if (sql.startsWith('SELECT profile_id, settings_json, updated_at FROM profile_settings WHERE profile_id = $1')) {
      return ok(st.profileSettings.filter((s) => s.profile_id === String(params[0])));
    }
    if (sql.includes('FROM profile_settings ps INNER JOIN profiles p ON p.id = ps.profile_id WHERE ps.profile_id = $1 AND p.user_id = $2')) {
      const profileId = String(params[0]);
      const userId = String(params[1]);
      if (!st.profiles.some((p) => p.id === profileId && p.user_id === userId)) {
        return ok([]);
      }
      return ok(st.profileSettings.filter((s) => s.profile_id === profileId));
    }
    if (sql.startsWith('INSERT INTO profile_settings (profile_id, settings_json, updated_at)')) {
      const profileId = String(params[0]);
      if (!st.profiles.some((p) => p.id === profileId)) {
        throw new DatabaseExecutionError('foreign key violation on profile_id', '23503');
      }
      const parsed = JSON.parse(String(params[1])) as Record<string, unknown>;
      const existing = st.profileSettings.find((s) => s.profile_id === profileId);
      if (existing) {
        existing.settings_json = parsed;
        existing.updated_at = new Date();
        return ok([existing]);
      }
      const row: ProfileSettingsRow = {
        profile_id: profileId,
        settings_json: parsed,
        updated_at: new Date(),
      };
      st.profileSettings.push(row);
      return ok([row]);
    }

    // Provider credentials queries
    if (sql.includes("INSERT INTO provider_credentials (id, user_id, profile_id, provider, enabled) VALUES ($1, $2, $3, 'opensubtitles_v3', TRUE)")) {
      const profileId = String(params[2]);
      if (!st.providerCredentials.some((c) => c.profile_id === profileId && c.provider === 'opensubtitles_v3')) {
        const now = new Date();
        st.providerCredentials.push({
          id: String(params[0]),
          user_id: String(params[1]),
          profile_id: profileId,
          provider: 'opensubtitles_v3',
          enabled: true,
          envelope_version: null,
          key_id: null,
          encrypted_dek: null,
          dek_iv: null,
          dek_tag: null,
          ciphertext: null,
          iv: null,
          auth_tag: null,
          created_at: now,
          updated_at: now,
        });
      }
      return ok([]);
    }
    if (sql.includes('FROM provider_credentials WHERE user_id = $1 AND profile_id = $2 AND provider = $3')) {
      return ok(
        st.providerCredentials.filter(
          (c) =>
            c.user_id === String(params[0]) &&
            c.profile_id === String(params[1]) &&
            c.provider === String(params[2]),
        ),
      );
    }
    if (sql.includes('FROM provider_credentials WHERE user_id = $1 AND profile_id = $2 ORDER BY provider ASC')) {
      return ok(
        st.providerCredentials
          .filter((c) => c.user_id === String(params[0]) && c.profile_id === String(params[1]))
          .sort((a, b) => a.provider.localeCompare(b.provider)),
      );
    }
    if (sql.startsWith('INSERT INTO provider_credentials ( id, user_id, profile_id, provider, enabled,')) {
      const [
        id,
        userId,
        profileId,
        provider,
        enabled,
        envelopeVersion,
        keyId,
        encryptedDek,
        dekIv,
        dekTag,
        ciphertext,
        iv,
        authTag,
      ] = params;
      const now = new Date();
      if (
        st.hasCompositeUserProfileFks &&
        !st.profiles.some((p) => p.id === String(profileId) && p.user_id === String(userId))
      ) {
        throw new DatabaseExecutionError(
          'foreign key violation fk_provider_credentials_profile_user',
          '23503',
        );
      }
      const existing = st.providerCredentials.find(
        (c) => c.profile_id === String(profileId) && c.provider === String(provider),
      );
      if (existing) {
        if (existing.user_id !== String(userId)) {
          return ok([]);
        }
        existing.enabled = Boolean(enabled);
        existing.envelope_version = envelopeVersion !== null ? Number(envelopeVersion) : null;
        existing.key_id = keyId !== null ? String(keyId) : null;
        existing.encrypted_dek = encryptedDek !== null ? String(encryptedDek) : null;
        existing.dek_iv = dekIv !== null ? String(dekIv) : null;
        existing.dek_tag = dekTag !== null ? String(dekTag) : null;
        existing.ciphertext = ciphertext !== null ? String(ciphertext) : null;
        existing.iv = iv !== null ? String(iv) : null;
        existing.auth_tag = authTag !== null ? String(authTag) : null;
        existing.updated_at = now;
        return ok([existing]);
      }
      const row: ProviderCredentialRow = {
        id: String(id),
        user_id: String(userId),
        profile_id: String(profileId),
        provider: String(provider),
        enabled: Boolean(enabled),
        envelope_version: envelopeVersion !== null ? Number(envelopeVersion) : null,
        key_id: keyId !== null ? String(keyId) : null,
        encrypted_dek: encryptedDek !== null ? String(encryptedDek) : null,
        dek_iv: dekIv !== null ? String(dekIv) : null,
        dek_tag: dekTag !== null ? String(dekTag) : null,
        ciphertext: ciphertext !== null ? String(ciphertext) : null,
        iv: iv !== null ? String(iv) : null,
        auth_tag: authTag !== null ? String(authTag) : null,
        created_at: now,
        updated_at: now,
      };
      st.providerCredentials.push(row);
      return ok([row]);
    }
    if (sql.startsWith('UPDATE provider_credentials SET enabled = $4')) {
      const c = st.providerCredentials.find(
        (r) =>
          r.user_id === String(params[0]) &&
          r.profile_id === String(params[1]) &&
          r.provider === String(params[2]),
      );
      if (!c) return ok([]);
      c.enabled = Boolean(params[3]);
      c.updated_at = new Date();
      return ok([c]);
    }
    if (sql.includes('GROUP BY key_id, envelope_version')) {
      const counts = new Map<string, { key_id: string; envelope_version: number; row_count: number }>();
      for (const c of st.providerCredentials) {
        if (c.envelope_version !== null && c.ciphertext !== null && c.key_id !== null) {
          const mapKey = `${c.key_id}:${c.envelope_version}`;
          const prev = counts.get(mapKey);
          if (prev) {
            prev.row_count += 1;
          } else {
            counts.set(mapKey, {
              key_id: c.key_id,
              envelope_version: c.envelope_version,
              row_count: 1,
            });
          }
        }
      }
      const grouped = Array.from(counts.values()).sort(
        (a, b) => a.key_id.localeCompare(b.key_id) || a.envelope_version - b.envelope_version,
      );
      return ok(grouped);
    }
    if (sql.includes('WHERE envelope_version IS NOT NULL AND ciphertext IS NOT NULL AND (key_id <> $1 OR envelope_version <> $2)')) {
      const targetKeyId = String(params[0]);
      const targetEnvVersion = Number(params[1]);
      const limit = Number(params[2]);
      const rows = st.providerCredentials
        .filter(
          (c) =>
            c.envelope_version !== null &&
            c.ciphertext !== null &&
            (c.key_id !== targetKeyId || c.envelope_version !== targetEnvVersion),
        )
        .sort((a, b) => a.id.localeCompare(b.id))
        .slice(0, limit);
      return ok(rows);
    }
    if (sql.startsWith('UPDATE provider_credentials SET envelope_version = $1, key_id = $2,')) {
      const recId = String(params[8]);
      const c = st.providerCredentials.find((r) => r.id === recId);
      if (!c) return ok([]);
      c.envelope_version = Number(params[0]);
      c.key_id = String(params[1]);
      c.encrypted_dek = String(params[2]);
      c.dek_iv = String(params[3]);
      c.dek_tag = String(params[4]);
      c.ciphertext = String(params[5]);
      c.iv = String(params[6]);
      c.auth_tag = String(params[7]);
      c.updated_at = new Date();
      return ok([]);
    }
    if (sql.startsWith('UPDATE provider_credentials SET enabled = FALSE, envelope_version = NULL')) {
      const c = st.providerCredentials.find(
        (r) =>
          r.user_id === String(params[0]) &&
          r.profile_id === String(params[1]) &&
          r.provider === String(params[2]),
      );
      if (!c) return ok([]);
      c.enabled = false;
      c.envelope_version = null;
      c.key_id = null;
      c.encrypted_dek = null;
      c.dek_iv = null;
      c.dek_tag = null;
      c.ciphertext = null;
      c.iv = null;
      c.auth_tag = null;
      c.updated_at = new Date();
      return ok([c]);
    }
    if (sql.includes('GROUP BY key_id, envelope_version')) {
      const counts = new Map<string, { key_id: string; envelope_version: number; row_count: number }>();
      for (const c of st.providerCredentials) {
        if (c.envelope_version !== null && c.ciphertext !== null && c.key_id !== null) {
          const mapKey = `${c.key_id}:${c.envelope_version}`;
          const prev = counts.get(mapKey);
          if (prev) {
            prev.row_count += 1;
          } else {
            counts.set(mapKey, {
              key_id: c.key_id,
              envelope_version: c.envelope_version,
              row_count: 1,
            });
          }
        }
      }
      const grouped = Array.from(counts.values()).sort(
        (a, b) => a.key_id.localeCompare(b.key_id) || a.envelope_version - b.envelope_version,
      );
      return ok(grouped);
    }
    if (sql.includes('WHERE envelope_version IS NOT NULL AND ciphertext IS NOT NULL AND (key_id <> $1 OR envelope_version <> $2)')) {
      const targetKeyId = String(params[0]);
      const targetEnvVersion = Number(params[1]);
      const limit = Number(params[2]);
      const rows = st.providerCredentials
        .filter(
          (c) =>
            c.envelope_version !== null &&
            c.ciphertext !== null &&
            (c.key_id !== targetKeyId || c.envelope_version !== targetEnvVersion),
        )
        .sort((a, b) => a.id.localeCompare(b.id))
        .slice(0, limit);
      return ok(rows);
    }
    if (sql.startsWith('UPDATE provider_credentials SET envelope_version = $1, key_id = $2,')) {
      const recId = String(params[8]);
      const c = st.providerCredentials.find((r) => r.id === recId);
      if (!c) return ok([]);
      c.envelope_version = Number(params[0]);
      c.key_id = String(params[1]);
      c.encrypted_dek = String(params[2]);
      c.dek_iv = String(params[3]);
      c.dek_tag = String(params[4]);
      c.ciphertext = String(params[5]);
      c.iv = String(params[6]);
      c.auth_tag = String(params[7]);
      c.updated_at = new Date();
      return ok([]);
    }

    // Profile tokens queries
    if (sql.startsWith('SELECT id, user_id, profile_id, token_hint, label, created_at, last_used_at, revoked_at, rotated_from_token_id FROM profile_tokens')) {
      return ok(
        st.profileTokens
          .filter((t) => t.user_id === String(params[0]) && t.profile_id === String(params[1]))
          .sort((a, b) => b.created_at.getTime() - a.created_at.getTime()),
      );
    }
    if (sql.startsWith('INSERT INTO profile_tokens (id, user_id, profile_id, token_hash, token_hint, label)')) {
      const userId = String(params[1]);
      const profileId = String(params[2]);
      const tokenHash = String(params[3]);
      if (
        st.hasCompositeUserProfileFks &&
        !st.profiles.some((p) => p.id === profileId && p.user_id === userId)
      ) {
        throw new DatabaseExecutionError(
          'foreign key violation fk_profile_tokens_profile_user',
          '23503',
        );
      }
      if (st.profileTokens.some((t) => t.token_hash === tokenHash)) {
        throw new DatabaseExecutionError('duplicate token_hash', '23505');
      }
      const row: ProfileTokenRow = {
        id: String(params[0]),
        user_id: String(params[1]),
        profile_id: String(params[2]),
        token_hash: tokenHash,
        token_hint: String(params[4]),
        label: String(params[5]),
        created_at: new Date(),
        last_used_at: null,
        revoked_at: null,
        rotated_from_token_id: null,
      };
      st.profileTokens.push(row);
      return ok([row]);
    }
    if (sql.startsWith('UPDATE profile_tokens SET revoked_at = COALESCE(revoked_at, NOW()) WHERE id = $1')) {
      const t = st.profileTokens.find(
        (r) => r.id === String(params[0]) && r.user_id === String(params[1]) && r.profile_id === String(params[2]) && r.revoked_at === null,
      );
      if (!t) return ok([]);
      t.revoked_at = new Date();
      return ok([{ id: t.id }]);
    }
    if (sql.startsWith('UPDATE profile_tokens SET revoked_at = COALESCE(revoked_at, NOW()) WHERE user_id = $1 AND profile_id = $2')) {
      const out: Array<{ id: string }> = [];
      for (const t of st.profileTokens) {
        if (t.user_id === String(params[0]) && t.profile_id === String(params[1]) && t.revoked_at === null) {
          t.revoked_at = new Date();
          out.push({ id: t.id });
        }
      }
      return ok(out);
    }
    if (sql.startsWith('UPDATE profile_tokens SET revoked_at = NOW() WHERE user_id = $1 AND profile_id = $2 AND revoked_at IS NULL')) {
      const out: Array<{ id: string }> = [];
      for (const t of st.profileTokens) {
        if (t.user_id === String(params[0]) && t.profile_id === String(params[1]) && t.revoked_at === null) {
          t.revoked_at = new Date();
          out.push({ id: t.id });
        }
      }
      return ok(out);
    }
    if (sql.startsWith('INSERT INTO profile_tokens ( id, user_id, profile_id, token_hash, token_hint, label, rotated_from_token_id )')) {
      const tokenHash = String(params[3]);
      if (st.profileTokens.some((t) => t.token_hash === tokenHash)) {
        throw new DatabaseExecutionError('duplicate token_hash', '23505');
      }
      const row: ProfileTokenRow = {
        id: String(params[0]),
        user_id: String(params[1]),
        profile_id: String(params[2]),
        token_hash: tokenHash,
        token_hint: String(params[4]),
        label: String(params[5]),
        created_at: new Date(),
        last_used_at: null,
        revoked_at: null,
        rotated_from_token_id: params[6] ? String(params[6]) : null,
      };
      st.profileTokens.push(row);
      return ok([row]);
    }
    if (sql.includes('FROM profile_tokens t INNER JOIN profiles p ON p.id = t.profile_id AND p.user_id = t.user_id INNER JOIN users u ON u.id = t.user_id')) {
      const tokenHash = String(params[0]);
      const tok = st.profileTokens.find((t) => t.token_hash === tokenHash && t.revoked_at === null);
      if (!tok) return ok([]);
      const prof = st.profiles.find((p) => p.id === tok.profile_id && p.user_id === tok.user_id);
      const user = st.users.find((u) => u.id === tok.user_id);
      if (!prof || !user || user.status !== 'active') return ok([]);
      return ok([
        {
          token_id: tok.id,
          user_id: tok.user_id,
          profile_id: tok.profile_id,
          profile_name: prof.name,
          user_role: user.role,
        },
      ]);
    }
    if (sql.startsWith('UPDATE profile_tokens SET last_used_at = NOW() WHERE id = $1')) {
      const t = st.profileTokens.find((r) => r.id === String(params[0]));
      if (t) t.last_used_at = new Date();
      return ok([]);
    }

    throw new DatabaseExecutionError(`InMemoryPostgresExecutor unsupported SQL: ${sql}`);
  }
}
