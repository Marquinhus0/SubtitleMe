import {
  type CloudProviderId,
  type EncryptedCredentialEnvelope,
} from '../security/envelope-cipher.js';

export type UserRole = 'owner' | 'user';
export type UserStatus = 'active' | 'disabled';

export interface CloudUser {
  readonly id: string;
  readonly email: string;
  readonly displayName: string;
  readonly role: UserRole;
  readonly status: UserStatus;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface CloudProfile {
  readonly id: string;
  readonly userId: string;
  readonly name: string;
  readonly isDefault: boolean;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface CloudProfileSettingsRecord {
  readonly profileId: string;
  readonly settings: Record<string, string>;
  readonly updatedAt: string;
}

export interface StoredProviderCredentialRecord {
  readonly id: string;
  readonly userId: string;
  readonly profileId: string;
  readonly provider: CloudProviderId;
  readonly enabled: boolean;
  readonly envelope: EncryptedCredentialEnvelope | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface DecryptedProviderConfig {
  readonly provider: CloudProviderId;
  readonly enabled: boolean;
  readonly hasSecret: boolean;
  readonly payload: Readonly<Record<string, unknown>> | null;
}

export interface ProfileTokenRecord {
  readonly id: string;
  readonly userId: string;
  readonly profileId: string;
  readonly tokenHint: string;
  readonly label: string;
  readonly createdAt: string;
  readonly lastUsedAt: string | null;
  readonly revokedAt: string | null;
  readonly rotatedFromTokenId: string | null;
}

export interface IssuedProfileToken {
  readonly token: ProfileTokenRecord;
  /** Returned ONLY once at creation or rotation time; never persisted in plaintext. */
  readonly plaintextToken: string;
}

export interface ResolvedProfileTokenIdentity {
  readonly tokenId: string;
  readonly userId: string;
  readonly profileId: string;
  readonly profileName: string;
  readonly userRole: UserRole;
}

export interface OwnerBootstrapResult {
  readonly owner: CloudUser;
  readonly profiles: readonly CloudProfile[];
  readonly defaultProfile: CloudProfile;
  readonly createdOwner: boolean;
  readonly createdDefaultProfile: boolean;
}

export interface UserRepository {
  findById(userId: string): Promise<CloudUser | null>;
  findByEmail(email: string): Promise<CloudUser | null>;
  createUser(input: {
    email: string;
    displayName: string;
    role: UserRole;
  }): Promise<CloudUser>;
}

export interface ProfileRepository {
  listByUser(userId: string): Promise<readonly CloudProfile[]>;
  findByIdForUser(userId: string, profileId: string): Promise<CloudProfile | null>;
  createProfile(input: {
    userId: string;
    name: string;
    isDefault?: boolean;
  }): Promise<CloudProfile>;
  renameProfile(userId: string, profileId: string, name: string): Promise<CloudProfile | null>;
  setDefaultProfile(userId: string, profileId: string): Promise<CloudProfile | null>;
  deleteProfile(userId: string, profileId: string): Promise<boolean>;
}

export interface ProfileSettingsRepository {
  getSettings(profileId: string): Promise<CloudProfileSettingsRecord | null>;
  getSettingsForUser(userId: string, profileId: string): Promise<CloudProfileSettingsRecord | null>;
  upsertSettings(
    profileId: string,
    settings: Readonly<Record<string, string>>,
  ): Promise<CloudProfileSettingsRecord>;
  upsertSettingsForUser(
    userId: string,
    profileId: string,
    settings: Readonly<Record<string, string>>,
  ): Promise<CloudProfileSettingsRecord | null>;
}

export interface CredentialKeyVersionSummary {
  readonly keyId: string;
  readonly envelopeVersion: number;
  readonly count: number;
}

export interface KekRotationSummary {
  readonly dryRun: boolean;
  readonly activeKeyId: string;
  readonly totalEncryptedRows: number;
  readonly pendingBeforeRotation: number;
  readonly rotatedCount: number;
  readonly alreadyCurrentCount: number;
  readonly rotatedProfileIds: readonly string[];
  readonly versions: readonly CredentialKeyVersionSummary[];
  readonly missingKeyIds: readonly string[];
}

export interface ProviderCredentialRepository {
  listByProfile(userId: string, profileId: string): Promise<readonly StoredProviderCredentialRecord[]>;
  getByProfileAndProvider(
    userId: string,
    profileId: string,
    provider: CloudProviderId,
  ): Promise<StoredProviderCredentialRecord | null>;
  upsertEncryptedCredential(input: {
    userId: string;
    profileId: string;
    provider: CloudProviderId;
    enabled: boolean;
    envelope: EncryptedCredentialEnvelope | null;
  }): Promise<StoredProviderCredentialRecord>;
  setProviderEnabled(
    userId: string,
    profileId: string,
    provider: CloudProviderId,
    enabled: boolean,
  ): Promise<StoredProviderCredentialRecord | null>;
  clearCredentialSecret(
    userId: string,
    profileId: string,
    provider: CloudProviderId,
  ): Promise<StoredProviderCredentialRecord | null>;
  listEncryptedKeyVersions(): Promise<readonly CredentialKeyVersionSummary[]>;
  rotateCredentialEnvelopes(input: {
    targetKeyId: string;
    targetEnvelopeVersion: number;
    batchSize?: number;
    rewrap: (record: StoredProviderCredentialRecord) => EncryptedCredentialEnvelope;
  }): Promise<{ rotatedCount: number; rotatedProfileIds: readonly string[] }>;
}

export interface ProfileTokenRepository {
  listByProfile(userId: string, profileId: string): Promise<readonly ProfileTokenRecord[]>;
  createToken(input: {
    userId: string;
    profileId: string;
    label?: string;
  }): Promise<IssuedProfileToken>;
  createInitialTokenIfNoneActive(input: {
    userId: string;
    profileId: string;
    label?: string;
  }): Promise<IssuedProfileToken | null>;
  rotateActiveTokens(input: {
    userId: string;
    profileId: string;
    label?: string;
    tokenIdToRotate?: string;
  }): Promise<IssuedProfileToken>;
  revokeToken(userId: string, profileId: string, tokenId: string): Promise<boolean>;
  revokeAllProfileTokens(userId: string, profileId: string): Promise<number>;
  resolveActiveByPlaintextToken(plaintextToken: string): Promise<ResolvedProfileTokenIdentity | null>;
}

export interface CloudPersistenceRepositories {
  readonly users: UserRepository;
  readonly profiles: ProfileRepository;
  readonly settings: ProfileSettingsRepository;
  readonly credentials: ProviderCredentialRepository;
  readonly tokens: ProfileTokenRepository;
  ensureOwnerBootstrap(input: {
    email: string;
    displayName: string;
    defaultProfileName?: string;
  }): Promise<OwnerBootstrapResult>;
}
