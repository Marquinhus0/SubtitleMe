import { attachGracefulShutdown, checkPortAvailable } from './companion/companion-lifecycle';
import { isDirectExecution } from './companion/entrypoint';
import { CloudProfileService } from './cloud/cloud-profile-service';
import { CLOUD_MIGRATIONS, PgMigrationRunner } from './cloud/migrations';
import { PgDatabasePool } from './cloud/pg-pool';
import { createPgCloudRepositories } from './cloud/pg-repositories';
import { resolveBindHost, resolveServerMode } from './config/server-runtime';
import { GeneratedSubtitleCache } from './delivery/generated-subtitle-cache';
import { loadCloudKekProviderFromEnv } from './security/cloud-kek-provider';
import { EnvelopeCipher } from './security/envelope-cipher';
import { redactSensitiveData } from './security/log-redaction';
import { resolveSecretFromFileOrEnv } from './security/mounted-secrets';
import { startStremioAddonServer } from './server/server';

export { createAddonManifest } from './addon/manifest';
export { createSubtitlesHandler } from './addon/subtitles-handler';
export { isDirectExecution } from './companion/entrypoint';
export {
  COMPANION_CSRF_HEADER,
  COMPANION_TOKEN_HEADER,
  DEFAULT_SESSION_TTL_MS,
  CompanionAuth,
  type CompanionAuthOptions,
  type CompanionAuthResult,
  type ScopedSessionSubject,
} from './companion/companion-auth';
export {
  COMPANION_LOOPBACK_HOST,
  DEFAULT_COMPANION_PORT,
  MAX_COMPANION_JSON_BODY_BYTES,
  MAX_COMPANION_STORED_TRACKS,
  MAX_COMPANION_SUBTITLE_BYTES,
  assertLoopbackHost,
  createCompanionConfig,
  type CompanionServerConfig,
} from './companion/companion-config';
export {
  attachGracefulShutdown,
  checkPortAvailable,
  type GracefulShutdownController,
  type PortCheckResult,
} from './companion/companion-lifecycle';
export {
  DEFAULT_MAX_PERSISTENCE_BYTES,
  CompanionPersistence,
  assertNotSymlink,
  assertPathInsideDir,
  type CompanionPersistenceOptions,
  type CompanionStorageStatus,
  type PersistedIndexEntry,
  type PersistenceRecoveryResult,
} from './companion/companion-persistence';
export { handleCompanionRoutes, type CompanionRoutesDeps } from './companion/companion-routes';
export {
  startCompanionServer,
  type RunningCompanionServer,
  type StandaloneCompanionServerOptions,
} from './companion/companion-server';
export { CompanionSubtitleStore, type CompanionStoreOptions } from './companion/companion-store';
export type {
  CompanionHealthResponse,
  CompanionPreviewCue,
  CompanionPreviewRequest,
  CompanionSubtitleRecord,
  CompanionSubtitleSummary,
  CompanionUploadRequest,
  ContentAssociationKind,
} from './companion/companion-types';
export {
  validateCompanionUpload,
  validateContentId,
  validateSubtitleFilename,
  type UploadValidationResult,
  type ValidatedSubtitleUpload,
} from './companion/companion-validation';
export {
  DEFAULT_ADDON_CONFIG,
  STREMIO_SUPPORTED_LANGUAGES,
  findLanguageDescriptor,
  getAcceptedStremioCodes,
  getPrimaryStremioMenuLang,
  type StremioAddonConfig,
  type StremioLanguageDescriptor,
  type SubtitleSourcePreference,
} from './config/addon-config';
export { validateAddonConfig, type ConfigValidationResult } from './config/config-validator';
export {
  buildStremioInstallUrls,
  getDefaultConfigureState,
  serializeStremioConfigForUrl,
  type StremioInstallUrls,
} from './configure/configure-model';
export { renderConfigurePage, type ConfigurePageOptions } from './configure/configure-page';
export {
  GeneratedSubtitleCache,
  type CacheEntryMetadata,
  type CachedVttEntry,
  type GeneratedSubtitleCacheOptions,
} from './delivery/generated-subtitle-cache';
export {
  MAX_SOURCE_SUBTITLE_BYTES,
  OPAQUE_TOKEN_REGEX,
  SubtitleFileService,
  splitSecondaryCuesForReveal,
  type GeneratedSubtitleDelivery,
} from './delivery/subtitle-file-service';
export {
  CompositeSubtitleSource,
  type CompositeSourceOptions,
  type LastResolutionInfo,
  type SubtitleResolutionOrigin,
} from './sources/composite-subtitle-source';
export { LocalFileSubtitleSource } from './sources/local-file-subtitle-source';
export { MockFixtureSubtitleSource } from './sources/mock-subtitle-source';
export {
  OPENSUBTITLES_DEFAULT_BASE_URL,
  OPENSUBTITLES_DEFAULT_TIMEOUT_MS,
  OpenSubtitlesSourceProvider,
  type OpenSubtitlesErrorCode,
  type OpenSubtitlesFetchDiagnostics,
  type OpenSubtitlesSourceOptions,
} from './sources/opensubtitles-source';
export type {
  RawSubtitleAsset,
  SubtitleSourceProvider,
  SubtitleSourceQuery,
} from './sources/subtitle-source.interface';
export {
  doesContentIdentityMatch,
  parseStremioContentId,
  type ContentIdNamespace,
  type StremioContentIdentity,
} from './discovery/content-identifier';
export {
  SubtitleDiscoveryOrchestrator,
  type DiscoveryResolutionResult,
} from './discovery/discovery-orchestrator';
export type {
  DiscoverySourceOrigin,
  MatchConfidence,
  SubtitleDiscoveryCandidate,
  SubtitleDiscoveryProvider,
} from './discovery/discovery-types';
export { LocalDiscoveryProvider } from './discovery/local-discovery-provider';
export {
  OpenSubtitlesDiscoveryProvider,
  type OpenSubtitlesDiscoveryOptions,
} from './discovery/opensubtitles-discovery-provider';
export {
  STREMIO_OPENSUBTITLES_V3_BASE_URL,
  StremioOpenSubtitlesV3Provider,
  type StremioOpenSubtitlesV3Options,
} from './discovery/stremio-opensubtitles-v3-provider';
export {
  SUBDL_API_ALLOWED_HOSTS,
  SUBDL_API_BASE_URL,
  SUBDL_DEFAULT_TIMEOUT_MS,
  SUBDL_DOWNLOAD_ALLOWED_HOSTS,
  SUBDL_DOWNLOAD_BASE_URL,
  SubdlDiscoveryProvider,
  type SubdlDiagnostics,
  type SubdlDiscoveryOptions,
  type SubdlErrorCode,
} from './discovery/subdl-discovery-provider';
export {
  SubtitleSyncAddonProvider,
  type SubtitleSyncProviderOptions,
} from './discovery/subtitle-sync-provider';
export {
  GENERIC_GROUP_TOKENS,
  KNOWN_GROUPS,
  computeReleaseSimilarity,
  explainReleaseSimilarity,
  extractReleaseAttributes,
  extractReleaseGroup,
  type ReleaseAttributes,
  type ReleaseDistributionFormat,
  type ReleasePlatform,
  type ReleaseResolution,
  type ReleaseScoreFactor,
  type ReleaseSimilarityExplanation,
  type ReleaseSourceFamily,
} from './discovery/release-similarity';
export {
  EXTREME_TRUNCATION_CUE_RATIO,
  EXTREME_TRUNCATION_SPAN_RATIO,
  LOW_SYNC_PERCENT_THRESHOLD,
  SHORT_TRACK_CUE_THRESHOLD,
  evaluateBilingualPairQuality,
  type BilingualPairQualityReport,
  type BilingualPairQualityStatus,
} from './discovery/pair-quality';
export {
  alignSecondaryCuesToPrimary,
  computeCueSyncPercent,
  type AutoSyncAlignmentResult,
} from './delivery/auto-sync';
export {
  JOINT_HASH_COMPATIBILITY_BONUS,
  SOFT_HI_TIEBREAKER_PENALTY,
  explainCandidateScore,
  filterCandidatesBySourcePreference,
  matchBilingualPair,
  selectBestCandidate,
  selectRankedCandidatePairs,
  type BilingualMatchIncomplete,
  type BilingualMatchResult,
  type BilingualMatchSuccess,
  type CandidateScoreExplanation,
  type RankedCandidatePair,
} from './discovery/subtitle-matcher';
export {
  HttpCancelledError,
  HttpConnectionError,
  HttpTimeoutError,
  PayloadTooLargeError,
  buildSortedQueryString,
  fetchWithTimeout,
  readDecodedSubtitleResponse,
  readResponseBytesWithLimit,
  type FetchWithTimeoutOptions,
  type HttpNetworkErrorCode,
  type ReadBytesLimitOptions,
} from './network/http-client';
export {
  BoundedByteTtlCache,
  BoundedTtlCache,
  DEFAULT_PROVIDER_DOWNLOAD_CACHE_MAX_BYTES,
  DEFAULT_PROVIDER_DOWNLOAD_CACHE_MAX_ENTRY_BYTES,
  DeadUrlCache,
  ProviderCircuitBreaker,
  SingleflightGroup,
  estimateValueByteLength,
  parseRetryAfterMs,
  type BoundedByteTtlCacheOptions,
  type BoundedByteTtlCacheStats,
  type BoundedTtlCacheOptions,
  type CircuitBreakerReason,
  type CircuitBreakerState,
  type DeadUrlCacheOptions,
  type ProviderCircuitBreakerOptions,
} from './network/resilience';
export {
  ALLOWED_ZIP_SUBTITLE_EXTENSIONS,
  MAX_ZIP_COMPRESSED_BYTES,
  MAX_ZIP_COMPRESSION_RATIO,
  MAX_ZIP_ENTRIES,
  MAX_ZIP_UNCOMPRESSED_BYTES,
  SafeZipError,
  computeCrc32,
  extractSubtitlesFromZip,
  isZipMagicBytes,
  type AllowedZipSubtitleExtension,
  type ExtractedZipSubtitleEntry,
  type SafeZipErrorCode,
  type SafeZipExtractionResult,
  type SafeZipExtractorOptions,
} from './network/safe-zip-extractor';
export {
  OPENSUBTITLES_API_ALLOWED_HOSTS,
  OPENSUBTITLES_DOWNLOAD_ALLOWED_HOSTS,
  STREMIO_OPENSUBTITLES_V3_ALLOWED_HOSTS,
  UnsafeUrlError,
  extractAllowedHttpsHost,
  fetchWithStrictAllowlist,
  redactSecrets,
  validateAllowedHttpsUrl,
  type StrictAllowlistFetchOptions,
  type UnsafeUrlErrorCode,
} from './network/url-security';
export {
  CLOUD_BORDER_AUTH_HEADER,
  MIN_BORDER_SECRET_BYTES,
  authorizeCloudAdminBorderRequest,
  createCloudAdminPolicy,
  resolveBindHost,
  resolveServerMode,
  validateBorderAuthSecret,
  validatePublicBaseUrl,
  type CloudAdminAccessPolicy,
  type CloudAdminAuthorizationResult,
  type ServerMode,
  type ServerRuntimeConfig,
  type ValidatePublicBaseUrlOptions,
} from './config/server-runtime';
export {
  MAX_MOUNTED_SECRET_BYTES,
  readMountedSecretFile,
  resolveSecretFromFileOrEnv,
  type MountedSecretOptions,
} from './security/mounted-secrets';
export {
  startStremioAddonServer,
  type RunningStremioAddonServer,
  type StremioAddonServerOptions,
} from './server/server';
export {
  AES_256_KEY_BYTES,
  CryptoIntegrityError,
  ENVELOPE_ALG,
  ENVELOPE_FORMAT,
  GCM_IV_BYTES,
  GCM_TAG_BYTES,
  decryptJson,
  decryptText,
  encryptJson,
  encryptText,
  isEncryptedEnvelope,
  type EncryptedEnvelopeV1,
} from './security/data-cipher';
export {
  DEFAULT_VAULT_ACCOUNT,
  DEFAULT_VAULT_SERVICE,
  PersistenceKeyManager,
  type PersistenceKeyManagerOptions,
} from './security/key-manager';
export {
  LinuxSecretServiceVault,
  MacOsKeychainVault,
  UnsupportedOsKeyVault,
  WindowsCredentialVault,
  createOsKeyVault,
  type CreateOsKeyVaultOptions,
  type OsVaultExecFileFn,
  type OsVaultExecOptions,
} from './security/os-key-vault';
export {
  InMemoryKeyVault,
  VaultOperationError,
  VaultPermissionError,
  VaultUnavailableError,
  type KeyVault,
} from './security/secret-vault';
export {
  CloudKekError,
  DEFAULT_CLOUD_KEK_SECRET_PATH,
  StaticCloudKekProvider,
  loadCloudKekProviderFromEnv,
  parseKekMaterial,
  type CloudKekProvider,
  type KekKeyMaterial,
  type StaticCloudKekProviderOptions,
} from './security/cloud-kek-provider';
export {
  CURRENT_ENVELOPE_VERSION,
  EnvelopeCipher,
  buildCredentialAad,
  type CloudProviderId,
  type CredentialAadContext,
  type EncryptedCredentialEnvelope,
} from './security/envelope-cipher';
export {
  DatabaseConfigurationError,
  DatabaseExecutionError,
  type SqlClient,
  type SqlExecutor,
  type SqlQueryResult,
} from './cloud/db-types';
export { PgDatabasePool, resolvePgPoolConfigFromEnv, type PgPoolOptions } from './cloud/pg-pool';
export {
  CLOUD_MIGRATIONS,
  MigrationChecksumMismatchError,
  PgMigrationRunner,
  computeMigrationChecksum,
  type AppliedMigrationRecord,
  type CloudMigration,
} from './cloud/migrations';
export {
  PROFILE_TOKEN_PREFIX,
  buildProfileTokenHint,
  generateOpaqueProfileToken,
  hashProfileToken,
  isValidOpaqueProfileTokenFormat,
} from './cloud/profile-tokens';
export {
  createPgCloudRepositories,
  sanitizeProfileSettingsObject,
} from './cloud/pg-repositories';
export {
  CloudProfileService,
  type CloudProfileProvidersSnapshot,
  type CloudProfileServiceOptions,
  type ProfileProviderRuntime,
  type ProfileProviderUpdateInput,
  type ResolvedProfileExecutionContext,
} from './cloud/cloud-profile-service';
export { redactSensitiveData } from './security/log-redaction';
export type {
  CloudPersistenceRepositories,
  CloudProfile,
  CloudProfileSettingsRecord,
  CloudUser,
  CredentialKeyVersionSummary,
  DecryptedProviderConfig,
  IssuedProfileToken,
  KekRotationSummary,
  OwnerBootstrapResult,
  ProfileRepository,
  ProfileSettingsRepository,
  ProfileTokenRecord,
  ProfileTokenRepository,
  ProviderCredentialRepository,
  ResolvedProfileTokenIdentity,
  StoredProviderCredentialRecord,
  UserRepository,
  UserRole,
  UserStatus,
} from './cloud/repositories';

const isDirectRun =
  typeof process !== 'undefined' && isDirectExecution(import.meta.url, process.argv[1]);

if (isDirectRun) {
  const rawPort = process.env.PORT ?? '7000';
  const port = Number(rawPort);
  const persistenceEnabled = process.env.SUBTITLEME_PERSISTENCE === '1';

  void (async () => {
    const mode = resolveServerMode(process.env.SERVER_MODE);
    const bindHost = resolveBindHost(mode, process.env.BIND_HOST ?? process.env.HOST);

    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      console.error(
        `[SubtitleMe] Invalid PORT "${rawPort}". Expected an integer between 1 and 65535.`,
      );
      process.exitCode = 1;
      return;
    }

    const cloudDbConfigured = Boolean(
      mode === 'cloud' &&
        (persistenceEnabled ||
          process.env.PGHOST?.trim() ||
          process.env.DATABASE_URL?.trim() ||
          process.env.DATABASE_URL_FILE?.trim()),
    );

    if (mode === 'cloud' && persistenceEnabled && !cloudDbConfigured) {
      console.error(
        '[SubtitleMe] Cloud persistence requires PostgreSQL (PGHOST / DATABASE_URL) and KEK secret configuration.',
      );
      process.exitCode = 1;
      return;
    }

    let dbPool: PgDatabasePool | undefined;
    let kekProvider: ReturnType<typeof loadCloudKekProviderFromEnv> | undefined;
    let cloudProfileService: CloudProfileService | undefined;
    let cloudCache: GeneratedSubtitleCache | undefined;
    let dbHealthy = true;
    let dbHealthTimer: ReturnType<typeof setInterval> | undefined;

    if (cloudDbConfigured) {
      kekProvider = loadCloudKekProviderFromEnv(process.env);
      const cipher = new EnvelopeCipher(kekProvider);
      dbPool = await PgDatabasePool.create({}, process.env);
      const connected = await dbPool.ping();
      if (!connected) {
        await dbPool.close().catch(() => {});
        kekProvider.zeroize();
        throw new Error('PostgreSQL ping failed on cloud startup.');
      }
      const runner = new PgMigrationRunner(dbPool, CLOUD_MIGRATIONS);
      const migResult = await runner.migrateUp();
      console.log(
        `[SubtitleMe] Cloud PostgreSQL migrations up to v${migResult.currentVersion} (${migResult.appliedVersions.length} newly applied).`,
      );

      cloudCache = new GeneratedSubtitleCache();
      const repos = createPgCloudRepositories(dbPool);
      cloudProfileService = new CloudProfileService({
        repositories: repos,
        cipher,
        cache: cloudCache,
        ...(process.env.CLOUD_OWNER_EMAIL ? { ownerEmail: process.env.CLOUD_OWNER_EMAIL } : {}),
        ...(process.env.CLOUD_OWNER_NAME ? { ownerDisplayName: process.env.CLOUD_OWNER_NAME } : {}),
      });

      if (process.env.CLOUD_ROTATE_KEK_ON_BOOT === '1') {
        const rot = await cloudProfileService.rotateAllStoredCredentials();
        console.log(
          `[SubtitleMe] Cloud KEK rotation completed: activeKeyId=${rot.activeKeyId} rotated=${rot.rotatedCount} alreadyCurrent=${rot.alreadyCurrentCount}`,
        );
      }

      dbHealthTimer = setInterval(() => {
        void dbPool?.ping().then((ok) => {
          dbHealthy = ok;
        });
      }, 15_000);
      dbHealthTimer.unref?.();
    }

    const readSecret = (fileEnvName: string, valueEnvName: string, dockerSecretName: string) =>
      resolveSecretFromFileOrEnv({
        fileEnvName,
        valueEnvName,
        ...(mode === 'cloud' ? { defaultSecretFilePath: `/run/secrets/${dockerSecretName}` } : {}),
      });

    const openSubtitlesOptIn = process.env.OPENSUBTITLES_ENABLED === '1';
    const openSubtitlesApiKey = readSecret(
      'OPENSUBTITLES_API_KEY_FILE',
      'OPENSUBTITLES_API_KEY',
      'opensubtitles_api_key',
    );
    const openSubtitlesBearerToken = readSecret(
      'OPENSUBTITLES_BEARER_TOKEN_FILE',
      'OPENSUBTITLES_BEARER_TOKEN',
      'opensubtitles_bearer_token',
    );
    const openSubtitlesV3OptIn = process.env.OPENSUBTITLES_V3_ENABLED !== '0';
    const subdlOptIn = process.env.SUBDL_ENABLED === '1';
    const subdlApiKey = readSecret('SUBDL_API_KEY_FILE', 'SUBDL_API_KEY', 'subdl_api_key');
    const subtitleSyncUrl = readSecret(
      'SUBTITLE_SYNC_URL_FILE',
      'SUBTITLE_SYNC_URL',
      'subtitle_sync_url',
    );
    const cloudBorderSecret =
      mode === 'cloud'
        ? resolveSecretFromFileOrEnv({
            fileEnvName: 'CLOUD_ADMIN_BORDER_SECRET_FILE',
            valueEnvName: 'CLOUD_ADMIN_BORDER_SECRET',
            defaultSecretFilePath: '/run/secrets/cloud_admin_border_secret',
          })
        : '';

    const portCheck = await checkPortAvailable(port, bindHost, mode);
    if (!portCheck.available) {
      console.error(`[SubtitleMe] ${portCheck.reason}`);
      process.exitCode = 1;
      return;
    }

    const running = await startStremioAddonServer({
      mode,
      host: bindHost,
      port,
      ...(cloudCache !== undefined ? { cache: cloudCache } : {}),
      ...(cloudProfileService !== undefined
        ? {
            cloudProfileService,
            readinessCheck: () =>
              dbHealthy
                ? { ok: true }
                : { ok: false, reason: 'PostgreSQL connection unavailable.' },
            onClose: async () => {
              if (dbHealthTimer) clearInterval(dbHealthTimer);
              await dbPool?.close();
              kekProvider?.zeroize();
            },
          }
        : {}),
      ...(mode === 'cloud'
        ? {
            ...(process.env.PUBLIC_BASE_URL !== undefined
              ? { publicBaseUrl: process.env.PUBLIC_BASE_URL }
              : {}),
            allowInsecureLocalPublicUrl: process.env.ALLOW_INSECURE_LOCAL_PUBLIC_URL === '1',
            ...(cloudBorderSecret ? { cloudAdminBorderSecret: cloudBorderSecret } : {}),
          }
        : {}),
      persistenceOptions: {
        enabled: mode === 'companion' && persistenceEnabled,
        ...(process.env.SUBTITLEME_DATA_DIR ? { dataDir: process.env.SUBTITLEME_DATA_DIR } : {}),
      },
      ...(openSubtitlesOptIn && openSubtitlesApiKey.length > 0
        ? {
            openSubtitlesOptions: {
              enabled: true,
              apiKey: openSubtitlesApiKey,
              ...(openSubtitlesBearerToken ? { bearerToken: openSubtitlesBearerToken } : {}),
            },
          }
        : {}),
      ...(openSubtitlesV3OptIn
        ? {
            openSubtitlesV3Options: {
              enabled: true,
            },
          }
        : {}),
      ...(subdlOptIn && subdlApiKey.length > 0
        ? {
            subdlOptions: {
              enabled: true,
              apiKey: subdlApiKey,
            },
          }
        : {}),
      ...(subtitleSyncUrl.length > 0
        ? {
            subtitleSyncOptions: {
              enabled: true,
              manifestUrl: subtitleSyncUrl,
            },
          }
        : {}),
      onSubtitleRequest: ({ type, id, returnedCount }) => {
        console.log(
          `[SubtitleMe] Stremio subtitle query: type=${redactSensitiveData(type)} id=${redactSensitiveData(id)} -> ${returnedCount} track(s)`,
        );
      },
    });

    attachGracefulShutdown(running, (signal) => {
      console.log(`[SubtitleMe] Graceful shutdown completed (${signal}).`);
    });

    console.log(
      `SubtitleMe Stremio Addon (${mode}) listening at http://${running.host}:${running.port} -> ${running.baseUrl} (PID ${process.pid})`,
    );
    console.log(`Manifest URL: ${running.baseUrl}/manifest.json`);
    if (mode === 'companion') {
      console.log(`Configure UI: ${running.baseUrl}/configure`);
      console.log(
        `Local Persistence: ${running.persistence.isEnabled() ? `ENABLED (${running.persistence.getDataDir()})` : 'DISABLED (memory-only; set SUBTITLEME_PERSISTENCE=1 or enable in /configure)'}`,
      );
    } else {
      console.log(
        `Cloud Admin Guard: ${cloudBorderSecret ? 'BORDER_PROTECTED (/configure requires reverse-proxy auth)' : 'DISABLED (fail-closed 403 on /configure)'}`,
      );
      console.log(
        `Cloud Persistence: ${cloudProfileService ? 'POSTGRESQL + AES-256-GCM ENVELOPE ENCRYPTION' : 'DISABLED (ephemeral stateless cloud mode)'}`,
      );
    }
    console.log(
      `Providers: v3=${openSubtitlesV3OptIn ? 'ENABLED' : 'DISABLED'}, v1=${openSubtitlesOptIn && openSubtitlesApiKey.length > 0 ? 'ENABLED' : 'DISABLED'}, subdl=${subdlOptIn && subdlApiKey.length > 0 ? 'ENABLED' : 'DISABLED'}, sync=${subtitleSyncUrl.length > 0 ? 'ENABLED' : 'DISABLED'}`,
    );
  })().catch((err: unknown) => {
    const message = redactSensitiveData(err instanceof Error ? err.message : String(err));
    console.error(`[SubtitleMe] Fatal startup error: ${message}`);
    process.exitCode = 1;
  });
}
