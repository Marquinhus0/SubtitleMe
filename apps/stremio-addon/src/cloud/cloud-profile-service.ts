import { type GeneratedSubtitleCache } from '../delivery/generated-subtitle-cache.js';
import { type SubtitleFileService } from '../delivery/subtitle-file-service.js';
import { type StremioContentIdentity } from '../discovery/content-identifier.js';
import { SubtitleDiscoveryOrchestrator } from '../discovery/discovery-orchestrator.js';
import {
  type SubtitleDiscoveryCandidate,
  type SubtitleDiscoveryProvider,
} from '../discovery/discovery-types.js';
import {
  OpenSubtitlesDiscoveryProvider,
  type OpenSubtitlesDiscoveryOptions,
} from '../discovery/opensubtitles-discovery-provider.js';
import {
  StremioOpenSubtitlesV3Provider,
  type StremioOpenSubtitlesV3Options,
} from '../discovery/stremio-opensubtitles-v3-provider.js';
import {
  SubdlDiscoveryProvider,
  type SubdlDiscoveryOptions,
} from '../discovery/subdl-discovery-provider.js';
import {
  SubtitleSyncAddonProvider,
  type SubtitleSyncProviderOptions,
} from '../discovery/subtitle-sync-provider.js';
import {
  CURRENT_ENVELOPE_VERSION,
  type CloudProviderId,
  type EnvelopeCipher,
} from '../security/envelope-cipher.js';
import { sanitizeProfileSettingsObject } from './pg-repositories.js';
import {
  type CloudPersistenceRepositories,
  type CloudProfile,
  type CloudUser,
  type IssuedProfileToken,
  type KekRotationSummary,
  type ProfileTokenRecord,
  type StoredProviderCredentialRecord,
} from './repositories.js';

export interface CloudProfileProvidersSnapshot {
  readonly subtitleSync: {
    readonly enabled: boolean;
    readonly hasUrl: boolean;
  };
  readonly v1: {
    readonly enabled: boolean;
    readonly hasApiKey: boolean;
    readonly diagnostics: ReturnType<OpenSubtitlesDiscoveryProvider['getDiagnostics']>;
  };
  readonly v3: {
    readonly enabled: boolean;
  };
  readonly subdl: {
    readonly enabled: boolean;
    readonly hasApiKey: boolean;
    readonly diagnostics: ReturnType<SubdlDiscoveryProvider['getDiagnostics']>;
  };
}

export interface ProfileProviderUpdateInput {
  subtitleSyncEnabled?: boolean;
  subtitleSyncUrl?: string;
  v1Enabled?: boolean;
  apiKey?: string;
  v3Enabled?: boolean;
  subdlEnabled?: boolean;
  subdlApiKey?: string;
}

export interface ProfileProviderRuntime {
  readonly userId: string;
  readonly profileId: string;
  readonly profileName: string;
  readonly subtitleSyncAddon: SubtitleSyncAddonProvider;
  readonly openSubtitlesV1: OpenSubtitlesDiscoveryProvider;
  readonly subdlProvider: SubdlDiscoveryProvider;
  readonly v3Enabled: boolean;
  readonly orchestrator: SubtitleDiscoveryOrchestrator;
}

export interface ResolvedProfileExecutionContext {
  readonly userId: string;
  readonly profileId: string;
  readonly profileName: string;
  readonly settings: Record<string, string>;
  readonly runtime: ProfileProviderRuntime;
}

export interface CloudProfileServiceOptions {
  readonly repositories: CloudPersistenceRepositories;
  readonly cipher: EnvelopeCipher;
  readonly cache?: GeneratedSubtitleCache;
  readonly fileService?: SubtitleFileService;
  readonly ownerEmail?: string;
  readonly ownerDisplayName?: string;
  readonly sharedV3Options?: Omit<StremioOpenSubtitlesV3Options, 'enabled'>;
  readonly providerDefaults?: {
    openSubtitlesV1?: Omit<OpenSubtitlesDiscoveryOptions, 'enabled' | 'apiKey'>;
    subdl?: Omit<SubdlDiscoveryOptions, 'enabled' | 'apiKey'>;
    subtitleSync?: Omit<SubtitleSyncProviderOptions, 'enabled' | 'manifestUrl'>;
  };
  readonly maxCachedProfileRuntimes?: number;
}

/**
 * Per-profile gate around the shared keyless `StremioOpenSubtitlesV3Provider`.
 * Public search/download caches contain zero secrets and are safe to reuse across profiles,
 * while each profile retains an independent `enabled` toggle.
 */
class ProfileScopedV3Provider implements SubtitleDiscoveryProvider {
  public readonly name = 'stremio-opensubtitles-v3';
  public readonly origin = 'external' as const;

  public constructor(
    private readonly shared: StremioOpenSubtitlesV3Provider,
    private readonly isProfileEnabled: () => boolean,
  ) {}

  public isEnabled(): boolean {
    return this.isProfileEnabled();
  }

  public discover(
    identity: StremioContentIdentity,
    language: string,
  ): Promise<readonly SubtitleDiscoveryCandidate[]> {
    if (!this.isProfileEnabled()) return Promise.resolve([]);
    return this.shared.discover(identity, language);
  }
}

function decryptPayloadJson(
  cipher: EnvelopeCipher,
  record: StoredProviderCredentialRecord,
): Record<string, unknown> | null {
  if (!record.envelope) return null;
  const jsonStr = cipher.decryptSecret(record.envelope, {
    userId: record.userId,
    profileId: record.profileId,
    provider: record.provider,
  });
  const parsed: unknown = JSON.parse(jsonStr);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`Invalid decrypted credential payload structure for ${record.provider}.`);
  }
  return parsed as Record<string, unknown>;
}

/**
 * Coordinates cloud users, profiles, profile settings, encrypted provider credentials,
 * opaque profile tokens, and strictly isolated per-profile runtime providers/caches.
 */
export class CloudProfileService {
  private readonly repos: CloudPersistenceRepositories;
  private readonly cipher: EnvelopeCipher;
  private readonly cache: GeneratedSubtitleCache | undefined;
  private readonly fileService: SubtitleFileService | undefined;
  private readonly sharedV3: StremioOpenSubtitlesV3Provider;
  private readonly providerDefaults: NonNullable<CloudProfileServiceOptions['providerDefaults']>;
  private readonly maxCachedProfileRuntimes: number;
  private readonly runtimes = new Map<string, ProfileProviderRuntime>();

  private owner: CloudUser | null = null;
  private readonly ownerEmail: string;
  private readonly ownerDisplayName: string;

  public constructor(options: CloudProfileServiceOptions) {
    this.repos = options.repositories;
    this.cipher = options.cipher;
    this.cache = options.cache;
    this.fileService = options.fileService;
    this.ownerEmail = options.ownerEmail?.trim().toLowerCase() || 'owner@subtitleme.local';
    this.ownerDisplayName = options.ownerDisplayName?.trim() || 'Owner';
    this.sharedV3 = new StremioOpenSubtitlesV3Provider({
      ...(options.sharedV3Options ?? {}),
      enabled: true,
    });
    this.providerDefaults = options.providerDefaults ?? {};
    this.maxCachedProfileRuntimes = Math.max(10, options.maxCachedProfileRuntimes ?? 500);
  }

  /**
   * Provisions the private initial owner and default profile if missing.
   * Never exposes public signup or password reset flows.
   */
  public async initializeOwner(): Promise<{
    owner: CloudUser;
    defaultProfile: CloudProfile;
    profiles: readonly CloudProfile[];
  }> {
    const boot = await this.repos.ensureOwnerBootstrap({
      email: this.ownerEmail,
      displayName: this.ownerDisplayName,
      defaultProfileName: 'Principal',
    });
    this.owner = boot.owner;
    return {
      owner: boot.owner,
      defaultProfile: boot.defaultProfile,
      profiles: boot.profiles,
    };
  }

  public async getOwner(): Promise<CloudUser> {
    if (this.owner) return this.owner;
    const boot = await this.initializeOwner();
    return boot.owner;
  }

  public getSharedV3Provider(): StremioOpenSubtitlesV3Provider {
    return this.sharedV3;
  }

  public getCachedOwnerId(): string | null {
    return this.owner?.id ?? null;
  }

  public async findProfileForUser(userId: string, profileId: string): Promise<CloudProfile | null> {
    return this.repos.profiles.findByIdForUser(userId, profileId);
  }

  /**
   * Authorizes an authenticated session token against PostgreSQL user & profile ownership.
   * Client-supplied `requestedProfileId` (`X-SubtitleMe-Profile-Id` / query / body) is NEVER
   * trusted on its own and NEVER silently falls back to `defaultProfile` when invalid/foreign.
   */
  public async resolveProfileForSession(input: {
    authenticatedUserId: string;
    sessionPinnedProfileId?: string;
    requestedProfileId?: string;
  }): Promise<
    | { ok: true; user: CloudUser; profile: CloudProfile }
    | { ok: false; statusCode: 403 | 404; error: string }
  > {
    const user = await this.repos.users.findById(input.authenticatedUserId);
    if (!user || user.status !== 'active') {
      return {
        ok: false,
        statusCode: 403,
        error: 'Authenticated user account is missing or disabled.',
      };
    }

    if (input.sessionPinnedProfileId) {
      if (
        input.requestedProfileId !== undefined &&
        input.requestedProfileId !== input.sessionPinnedProfileId
      ) {
        return {
          ok: false,
          statusCode: 403,
          error: 'Profile access denied for this session token.',
        };
      }
      const pinned = await this.repos.profiles.findByIdForUser(
        user.id,
        input.sessionPinnedProfileId,
      );
      if (!pinned) {
        return {
          ok: false,
          statusCode: 404,
          error: 'Pinned profile not found.',
        };
      }
      return { ok: true, user, profile: pinned };
    }

    if (input.requestedProfileId !== undefined) {
      const owned = await this.repos.profiles.findByIdForUser(user.id, input.requestedProfileId);
      if (!owned) {
        return {
          ok: false,
          statusCode: 403,
          error: 'Profile access denied or not found.',
        };
      }
      return { ok: true, user, profile: owned };
    }

    const profiles = await this.repos.profiles.listByUser(user.id);
    const defaultOrFirst = profiles.find((p) => p.isDefault) ?? profiles[0];
    if (!defaultOrFirst) {
      return {
        ok: false,
        statusCode: 404,
        error: 'No profiles configured for authenticated user.',
      };
    }
    return { ok: true, user, profile: defaultOrFirst };
  }

  public async resolveOwnerActiveProfile(requestedProfileId?: string): Promise<CloudProfile> {
    const owner = await this.getOwner();
    const resolved = await this.resolveProfileForSession({
      authenticatedUserId: owner.id,
      ...(requestedProfileId !== undefined ? { requestedProfileId } : {}),
    });
    if (!resolved.ok) {
      throw new Error(resolved.error);
    }
    return resolved.profile;
  }

  public async listProfilesForUser(userId: string): Promise<readonly CloudProfile[]> {
    return this.repos.profiles.listByUser(userId);
  }

  public async createProfileForUser(
    userId: string,
    name: string,
  ): Promise<{
    profile: CloudProfile;
    initialToken: IssuedProfileToken;
  }> {
    const profile = await this.repos.profiles.createProfile({
      userId,
      name,
      isDefault: false,
    });
    const initialToken = await this.repos.tokens.createToken({
      userId,
      profileId: profile.id,
      label: `${profile.name} (Stremio)`,
    });
    return { profile, initialToken };
  }

  public async renameProfileForUser(
    userId: string,
    profileId: string,
    name: string,
  ): Promise<CloudProfile | null> {
    const updated = await this.repos.profiles.renameProfile(userId, profileId, name);
    if (updated) {
      this.invalidateProfileRuntime(profileId);
    }
    return updated;
  }

  public async setDefaultProfileForUser(
    userId: string,
    profileId: string,
  ): Promise<CloudProfile | null> {
    return this.repos.profiles.setDefaultProfile(userId, profileId);
  }

  public async deleteProfileForUser(userId: string, profileId: string): Promise<boolean> {
    const deleted = await this.repos.profiles.deleteProfile(userId, profileId);
    if (deleted) {
      this.invalidateProfileRuntime(profileId);
      this.cache?.invalidateBySession(profileId);
      this.fileService?.invalidateBySession(profileId);
    }
    return deleted;
  }

  public async listProfileTokensForUser(
    userId: string,
    profileId: string,
  ): Promise<readonly ProfileTokenRecord[]> {
    return this.repos.tokens.listByProfile(userId, profileId);
  }

  public async rotateProfileTokenForUser(
    userId: string,
    profileId: string,
    label?: string,
  ): Promise<IssuedProfileToken> {
    const profile = await this.repos.profiles.findByIdForUser(userId, profileId);
    if (!profile) {
      throw new Error('Profile not found.');
    }
    const issued = await this.repos.tokens.rotateActiveTokens({
      userId,
      profileId,
      ...(label !== undefined ? { label } : {}),
    });
    this.cache?.invalidateBySession(profileId);
    this.fileService?.invalidateBySession(profileId);
    return issued;
  }

  public async revokeProfileTokenForUser(
    userId: string,
    profileId: string,
    tokenId: string,
  ): Promise<boolean> {
    const revoked = await this.repos.tokens.revokeToken(userId, profileId, tokenId);
    if (revoked) {
      this.cache?.invalidateBySession(profileId);
      this.fileService?.invalidateBySession(profileId);
    }
    return revoked;
  }

  public async getProfileSettingsForUser(
    userId: string,
    profileId: string,
  ): Promise<{
    configured: boolean;
    settings: Record<string, string>;
  }> {
    const profile = await this.repos.profiles.findByIdForUser(userId, profileId);
    if (!profile) {
      throw new Error('Profile not found.');
    }
    const record = await this.repos.settings.getSettingsForUser(userId, profile.id);
    const settings = record?.settings ?? {};
    return {
      configured: Object.keys(settings).length > 0,
      settings,
    };
  }

  public async saveProfileSettingsForUser(
    userId: string,
    profileId: string,
    rawSettings: Readonly<Record<string, unknown>>,
  ): Promise<Record<string, string>> {
    const clean = sanitizeProfileSettingsObject(rawSettings);
    const saved = await this.repos.settings.upsertSettingsForUser(userId, profileId, clean);
    if (!saved) {
      throw new Error('Profile not found.');
    }
    return saved.settings;
  }

  public async getProfileProvidersSnapshotForUser(
    userId: string,
    profileId: string,
  ): Promise<CloudProfileProvidersSnapshot> {
    const profile = await this.repos.profiles.findByIdForUser(userId, profileId);
    if (!profile) {
      throw new Error('Profile not found.');
    }
    const runtime = await this.getOrBuildProfileRuntime(userId, profile.id, profile.name);
    return this.snapshotFromRuntime(runtime);
  }

  public async updateProfileProvidersForUser(
    userId: string,
    profileId: string,
    update: ProfileProviderUpdateInput,
  ): Promise<{ ok: true; snapshot: CloudProfileProvidersSnapshot } | { ok: false; error: string }> {
    const profile = await this.repos.profiles.findByIdForUser(userId, profileId);
    if (!profile) {
      return { ok: false, error: 'Profile not found.' };
    }

    if (typeof update.subtitleSyncUrl === 'string') {
      const trimmedSync = update.subtitleSyncUrl.trim();
      if (trimmedSync.length === 0) {
        await this.repos.credentials.clearCredentialSecret(userId, profile.id, 'subtitle_sync');
      } else {
        const probeInstance = new SubtitleSyncAddonProvider({
          ...(this.providerDefaults.subtitleSync ?? {}),
          enabled: true,
        });
        const valid = probeInstance.configure({ enabled: true, manifestUrl: trimmedSync });
        if (!valid.validUrl) {
          return {
            ok: false,
            error: 'Invalid Subtitle Sync URL. Provide an https://.../manifest.json URL.',
          };
        }
        const canonicalUrl = probeInstance.getManifestUrlForPersistence() ?? trimmedSync;
        const envelope = this.cipher.encryptSecret(
          JSON.stringify({ manifestUrl: canonicalUrl }),
          { userId, profileId: profile.id, provider: 'subtitle_sync' },
        );
        await this.repos.credentials.upsertEncryptedCredential({
          userId,
          profileId: profile.id,
          provider: 'subtitle_sync',
          enabled: update.subtitleSyncEnabled ?? true,
          envelope,
        });
      }
    } else if (typeof update.subtitleSyncEnabled === 'boolean') {
      await this.repos.credentials.setProviderEnabled(
        userId,
        profile.id,
        'subtitle_sync',
        update.subtitleSyncEnabled,
      );
    }

    if (typeof update.apiKey === 'string') {
      const cleanKey = update.apiKey.trim();
      if (cleanKey.length === 0) {
        await this.repos.credentials.clearCredentialSecret(userId, profile.id, 'opensubtitles_v1');
      } else {
        const envelope = this.cipher.encryptSecret(JSON.stringify({ apiKey: cleanKey }), {
          userId,
          profileId: profile.id,
          provider: 'opensubtitles_v1',
        });
        await this.repos.credentials.upsertEncryptedCredential({
          userId,
          profileId: profile.id,
          provider: 'opensubtitles_v1',
          enabled: update.v1Enabled ?? true,
          envelope,
        });
      }
    } else if (typeof update.v1Enabled === 'boolean') {
      await this.repos.credentials.setProviderEnabled(
        userId,
        profile.id,
        'opensubtitles_v1',
        update.v1Enabled,
      );
    }

    if (typeof update.subdlApiKey === 'string') {
      const cleanSubdlKey = update.subdlApiKey.trim();
      if (cleanSubdlKey.length === 0) {
        await this.repos.credentials.clearCredentialSecret(userId, profile.id, 'subdl');
      } else {
        const envelope = this.cipher.encryptSecret(JSON.stringify({ apiKey: cleanSubdlKey }), {
          userId,
          profileId: profile.id,
          provider: 'subdl',
        });
        await this.repos.credentials.upsertEncryptedCredential({
          userId,
          profileId: profile.id,
          provider: 'subdl',
          enabled: update.subdlEnabled ?? true,
          envelope,
        });
      }
    } else if (typeof update.subdlEnabled === 'boolean') {
      await this.repos.credentials.setProviderEnabled(
        userId,
        profile.id,
        'subdl',
        update.subdlEnabled,
      );
    }

    if (typeof update.v3Enabled === 'boolean') {
      await this.repos.credentials.setProviderEnabled(
        userId,
        profile.id,
        'opensubtitles_v3',
        update.v3Enabled,
      );
    }

    this.invalidateProfileRuntime(profile.id);
    const runtime = await this.getOrBuildProfileRuntime(userId, profile.id, profile.name);
    return {
      ok: true,
      snapshot: this.snapshotFromRuntime(runtime),
    };
  }

  /**
   * Atomically migrates persisted credential envelopes from retired KEKs to the active KEK.
   * Performs a preflight key-availability check so missing retired keys never partially overwrite rows.
   */
  public async rotateAllStoredCredentials(options: {
    batchSize?: number;
    dryRun?: boolean;
  } = {}): Promise<KekRotationSummary> {
    const activeKeyId = this.cipher.getActiveKeyId();
    const versions = await this.repos.credentials.listEncryptedKeyVersions();

    let totalEncryptedRows = 0;
    let pendingBeforeRotation = 0;
    const missingKeyIdSet = new Set<string>();

    for (const v of versions) {
      totalEncryptedRows += v.count;
      if (v.keyId !== activeKeyId || v.envelopeVersion !== CURRENT_ENVELOPE_VERSION) {
        pendingBeforeRotation += v.count;
        if (!this.cipher.canDecryptKeyId(v.keyId)) {
          missingKeyIdSet.add(v.keyId);
        }
      }
    }

    const missingKeyIds = Array.from(missingKeyIdSet).sort();

    if (options.dryRun === true) {
      return {
        dryRun: true,
        activeKeyId,
        totalEncryptedRows,
        pendingBeforeRotation,
        rotatedCount: 0,
        alreadyCurrentCount: totalEncryptedRows - pendingBeforeRotation,
        rotatedProfileIds: [],
        versions,
        missingKeyIds,
      };
    }

    if (missingKeyIds.length > 0) {
      throw new Error(
        `Cannot execute KEK rotation: missing retired KEK material for keyId(s): ${missingKeyIds.join(', ')}.`,
      );
    }

    const rotated = await this.repos.credentials.rotateCredentialEnvelopes({
      targetKeyId: activeKeyId,
      targetEnvelopeVersion: CURRENT_ENVELOPE_VERSION,
      ...(options.batchSize !== undefined ? { batchSize: options.batchSize } : {}),
      rewrap: (record) => {
        if (!record.envelope) {
          throw new Error(`Credential record ${record.id} has no encrypted envelope.`);
        }
        return this.cipher.rotateEnvelope(record.envelope, {
          userId: record.userId,
          profileId: record.profileId,
          provider: record.provider,
        });
      },
    });

    for (const pid of rotated.rotatedProfileIds) {
      this.invalidateProfileRuntime(pid);
    }

    return {
      dryRun: false,
      activeKeyId,
      totalEncryptedRows,
      pendingBeforeRotation,
      rotatedCount: rotated.rotatedCount,
      alreadyCurrentCount: totalEncryptedRows - pendingBeforeRotation,
      rotatedProfileIds: rotated.rotatedProfileIds,
      versions: await this.repos.credentials.listEncryptedKeyVersions(),
      missingKeyIds: [],
    };
  }

  public async listOwnerProfiles(): Promise<readonly CloudProfile[]> {
    const owner = await this.getOwner();
    return this.listProfilesForUser(owner.id);
  }

  public async createOwnerProfile(name: string): Promise<{
    profile: CloudProfile;
    initialToken: IssuedProfileToken;
  }> {
    const owner = await this.getOwner();
    return this.createProfileForUser(owner.id, name);
  }

  public async renameOwnerProfile(profileId: string, name: string): Promise<CloudProfile | null> {
    const owner = await this.getOwner();
    return this.renameProfileForUser(owner.id, profileId, name);
  }

  public async setOwnerDefaultProfile(profileId: string): Promise<CloudProfile | null> {
    const owner = await this.getOwner();
    return this.setDefaultProfileForUser(owner.id, profileId);
  }

  public async deleteOwnerProfile(profileId: string): Promise<boolean> {
    const owner = await this.getOwner();
    return this.deleteProfileForUser(owner.id, profileId);
  }

  public async listProfileTokens(profileId: string): Promise<readonly ProfileTokenRecord[]> {
    const owner = await this.getOwner();
    return this.listProfileTokensForUser(owner.id, profileId);
  }

  public async issueInitialTokenIfNoneActiveForUser(
    userId: string,
    profileId: string,
    label?: string,
  ): Promise<IssuedProfileToken | null> {
    const profile = await this.repos.profiles.findByIdForUser(userId, profileId);
    if (!profile) {
      throw new Error('Profile not found.');
    }
    const existing = await this.repos.tokens.listByProfile(userId, profileId);
    const hasActive = existing.some((t) => t.revokedAt === null);
    if (hasActive) return null;
    return this.repos.tokens.createToken({
      userId,
      profileId,
      ...(label !== undefined ? { label } : {}),
    });
  }

  public async issueInitialTokenIfNoneActive(
    profileId: string,
    label?: string,
  ): Promise<IssuedProfileToken | null> {
    const owner = await this.getOwner();
    return this.issueInitialTokenIfNoneActiveForUser(owner.id, profileId, label);
  }

  public async rotateProfileToken(
    profileId: string,
    label?: string,
  ): Promise<IssuedProfileToken> {
    const owner = await this.getOwner();
    return this.rotateProfileTokenForUser(owner.id, profileId, label);
  }

  public async revokeProfileToken(profileId: string, tokenId: string): Promise<boolean> {
    const owner = await this.getOwner();
    return this.revokeProfileTokenForUser(owner.id, profileId, tokenId);
  }

  public async getProfileSettings(profileId: string): Promise<{
    configured: boolean;
    settings: Record<string, string>;
  }> {
    const owner = await this.getOwner();
    return this.getProfileSettingsForUser(owner.id, profileId);
  }

  public async saveProfileSettings(
    profileId: string,
    rawSettings: Readonly<Record<string, unknown>>,
  ): Promise<Record<string, string>> {
    const owner = await this.getOwner();
    return this.saveProfileSettingsForUser(owner.id, profileId, rawSettings);
  }

  public async getProfileProvidersSnapshot(
    profileId: string,
  ): Promise<CloudProfileProvidersSnapshot> {
    const owner = await this.getOwner();
    return this.getProfileProvidersSnapshotForUser(owner.id, profileId);
  }

  public async updateProfileProviders(
    profileId: string,
    update: ProfileProviderUpdateInput,
  ): Promise<{ ok: true; snapshot: CloudProfileProvidersSnapshot } | { ok: false; error: string }> {
    const owner = await this.getOwner();
    return this.updateProfileProvidersForUser(owner.id, profileId, update);
  }

  public async probeProfileProvidersForUser(
    userId: string,
    profileId: string,
  ): Promise<{
    subtitleSync: { enabled: boolean; ok: boolean; addonName?: string; version?: string };
    v1: { enabled: boolean; ok: boolean; status: number | string };
    v3: { enabled: boolean; ok: boolean };
    subdl: { enabled: boolean; ok: boolean; status: number | string };
  }> {
    const profile = await this.repos.profiles.findByIdForUser(userId, profileId);
    if (!profile) {
      throw new Error('Profile not found.');
    }
    const runtime = await this.getOrBuildProfileRuntime(userId, profile.id, profile.name);
    const [subSyncProbe, v1Probe, subdlProbe] = await Promise.all([
      runtime.subtitleSyncAddon.isEnabled()
        ? runtime.subtitleSyncAddon.probeManifest()
        : Promise.resolve({ ok: false }),
      runtime.openSubtitlesV1.isEnabled()
        ? runtime.openSubtitlesV1.probeConnection()
        : Promise.resolve({ ok: false, status: 'DISABLED' }),
      runtime.subdlProvider.isEnabled()
        ? runtime.subdlProvider.probeConnection()
        : Promise.resolve({ ok: false, status: 'DISABLED' }),
    ]);

    return {
      subtitleSync: {
        enabled: runtime.subtitleSyncAddon.isEnabled(),
        ...subSyncProbe,
      },
      v1: {
        enabled: runtime.openSubtitlesV1.isEnabled(),
        ...v1Probe,
      },
      v3: {
        enabled: runtime.v3Enabled,
        ok: runtime.v3Enabled,
      },
      subdl: {
        enabled: runtime.subdlProvider.isEnabled(),
        ...subdlProbe,
      },
    };
  }

  public async probeProfileProviders(profileId: string): Promise<{
    subtitleSync: { enabled: boolean; ok: boolean; addonName?: string; version?: string };
    v1: { enabled: boolean; ok: boolean; status: number | string };
    v3: { enabled: boolean; ok: boolean };
    subdl: { enabled: boolean; ok: boolean; status: number | string };
  }> {
    const owner = await this.getOwner();
    return this.probeProfileProvidersForUser(owner.id, profileId);
  }

  /**
   * Resolves an opaque Stremio `/u/:profileToken/...` request into a strictly isolated
   * profile context containing ONLY that profile's decrypted providers, circuit breakers,
   * settings, and `profileId` cache scope.
   */
  public async resolveExecutionContextByToken(
    plaintextToken: string,
  ): Promise<ResolvedProfileExecutionContext | null> {
    const identity = await this.repos.tokens.resolveActiveByPlaintextToken(plaintextToken);
    if (!identity) return null;

    const [settingsRecord, runtime] = await Promise.all([
      this.repos.settings.getSettingsForUser(identity.userId, identity.profileId),
      this.getOrBuildProfileRuntime(identity.userId, identity.profileId, identity.profileName),
    ]);

    return {
      userId: identity.userId,
      profileId: identity.profileId,
      profileName: identity.profileName,
      settings: settingsRecord?.settings ?? {},
      runtime,
    };
  }

  public invalidateProfileRuntime(profileId: string): void {
    const existing = this.runtimes.get(profileId);
    if (existing) {
      existing.openSubtitlesV1.clearDownloadCache();
      existing.openSubtitlesV1.clearSearchCache();
      existing.subdlProvider.clearDownloadCache();
      existing.subdlProvider.clearSearchCache();
      existing.subtitleSyncAddon.clearSearchCache();
      this.runtimes.delete(profileId);
    }
  }

  public clearAllRuntimes(): void {
    for (const profileId of [...this.runtimes.keys()]) {
      this.invalidateProfileRuntime(profileId);
    }
  }

  private snapshotFromRuntime(runtime: ProfileProviderRuntime): CloudProfileProvidersSnapshot {
    return {
      subtitleSync: {
        enabled: runtime.subtitleSyncAddon.isEnabled(),
        hasUrl: runtime.subtitleSyncAddon.hasConfiguredUrl(),
      },
      v1: {
        enabled: runtime.openSubtitlesV1.isEnabled(),
        hasApiKey: runtime.openSubtitlesV1.hasApiKey(),
        diagnostics: runtime.openSubtitlesV1.getDiagnostics(),
      },
      v3: {
        enabled: runtime.v3Enabled,
      },
      subdl: {
        enabled: runtime.subdlProvider.isEnabled(),
        hasApiKey: runtime.subdlProvider.hasApiKey(),
        diagnostics: runtime.subdlProvider.getDiagnostics(),
      },
    };
  }

  private async getOrBuildProfileRuntime(
    userId: string,
    profileId: string,
    profileName: string,
  ): Promise<ProfileProviderRuntime> {
    const cached = this.runtimes.get(profileId);
    if (cached && cached.userId === userId) {
      return cached;
    }

    const credentials = await this.repos.credentials.listByProfile(userId, profileId);
    const byProvider = new Map<CloudProviderId, StoredProviderCredentialRecord>(
      credentials.map((c) => [c.provider, c]),
    );

    const v3Cred = byProvider.get('opensubtitles_v3');
    const v3Enabled = v3Cred ? v3Cred.enabled : true;

    const v1Cred = byProvider.get('opensubtitles_v1');
    const v1Payload = v1Cred ? decryptPayloadJson(this.cipher, v1Cred) : null;
    const v1ApiKey = typeof v1Payload?.apiKey === 'string' ? v1Payload.apiKey : '';
    const v1BearerToken =
      typeof v1Payload?.bearerToken === 'string' ? v1Payload.bearerToken : undefined;
    const openSubtitlesV1 = new OpenSubtitlesDiscoveryProvider({
      ...(this.providerDefaults.openSubtitlesV1 ?? {}),
      enabled: Boolean(v1Cred?.enabled) && v1ApiKey.length > 0,
      ...(v1ApiKey ? { apiKey: v1ApiKey } : {}),
      ...(v1BearerToken ? { bearerToken: v1BearerToken } : {}),
    });

    const subdlCred = byProvider.get('subdl');
    const subdlPayload = subdlCred ? decryptPayloadJson(this.cipher, subdlCred) : null;
    const subdlApiKey = typeof subdlPayload?.apiKey === 'string' ? subdlPayload.apiKey : '';
    const subdlProvider = new SubdlDiscoveryProvider({
      ...(this.providerDefaults.subdl ?? {}),
      enabled: Boolean(subdlCred?.enabled) && subdlApiKey.length > 0,
      ...(subdlApiKey ? { apiKey: subdlApiKey } : {}),
    });

    const syncCred = byProvider.get('subtitle_sync');
    const syncPayload = syncCred ? decryptPayloadJson(this.cipher, syncCred) : null;
    const syncUrl = typeof syncPayload?.manifestUrl === 'string' ? syncPayload.manifestUrl : '';
    const subtitleSyncAddon = new SubtitleSyncAddonProvider({
      ...(this.providerDefaults.subtitleSync ?? {}),
      enabled: Boolean(syncCred?.enabled) && syncUrl.length > 0,
      ...(syncUrl ? { manifestUrl: syncUrl } : {}),
    });

    const scopedV3 = new ProfileScopedV3Provider(this.sharedV3, () => v3Enabled);
    const orchestrator = new SubtitleDiscoveryOrchestrator([
      subtitleSyncAddon,
      openSubtitlesV1,
      scopedV3,
      subdlProvider,
    ]);

    const runtime: ProfileProviderRuntime = {
      userId,
      profileId,
      profileName,
      subtitleSyncAddon,
      openSubtitlesV1,
      subdlProvider,
      v3Enabled,
      orchestrator,
    };

    if (this.runtimes.size >= this.maxCachedProfileRuntimes) {
      const oldestKey = this.runtimes.keys().next().value;
      if (oldestKey !== undefined) {
        this.invalidateProfileRuntime(oldestKey);
      }
    }
    this.runtimes.set(profileId, runtime);
    return runtime;
  }
}
