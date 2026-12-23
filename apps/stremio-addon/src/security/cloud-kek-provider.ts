import { resolveSecretFromFileOrEnv } from './mounted-secrets.js';

export const DEFAULT_CLOUD_KEK_SECRET_PATH = '/run/secrets/subtitleme_kek';

export class CloudKekError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = 'CloudKekError';
  }
}

export interface KekKeyMaterial {
  readonly keyId: string;
  readonly keyBytes: Buffer;
}

export interface CloudKekProvider {
  getActiveKey(): KekKeyMaterial;
  getKeyById(keyId: string): KekKeyMaterial | null;
  getActiveKeyId(): string;
}

/**
 * Decodes a 256-bit master KEK encoded as 64-char hex or base64/base64url.
 * Rejects weak all-zero keys and never reflects raw key material in errors.
 */
export function parseKekMaterial(raw: string, sourceLabel = 'KEK'): Buffer {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new CloudKekError(`${sourceLabel} is empty; expected 256-bit KEK material.`);
  }

  let buf: Buffer;
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    buf = Buffer.from(trimmed, 'hex');
  } else {
    const normalizedB64 = trimmed.replace(/-/g, '+').replace(/_/g, '/');
    if (!/^[A-Za-z0-9+/=]{43,44}$/.test(normalizedB64)) {
      throw new CloudKekError(
        `${sourceLabel} format is invalid; provide a 64-char hex or 32-byte base64 key.`,
      );
    }
    buf = Buffer.from(normalizedB64, 'base64');
  }

  if (buf.length !== 32) {
    buf.fill(0);
    throw new CloudKekError(
      `${sourceLabel} must decode to exactly 32 bytes (256 bits), got ${buf.length} bytes.`,
    );
  }

  let nonZero = 0;
  for (const byte of buf) {
    nonZero |= byte;
  }
  if (nonZero === 0) {
    buf.fill(0);
    throw new CloudKekError(`${sourceLabel} cannot be an all-zero key.`);
  }

  return buf;
}

export interface StaticCloudKekProviderOptions {
  activeKeyId: string;
  activeKeyRaw: string;
  retiredKeys?: Readonly<Record<string, string>>;
}

/**
 * In-process KEK provider backed by Docker Secret / mounted file (`/run/secrets/subtitleme_kek`).
 * Future AWS KMS / GCP KMS / Vault KMS providers can implement `CloudKekProvider` without changing callers.
 */
export class StaticCloudKekProvider implements CloudKekProvider {
  private readonly activeKeyId: string;
  private readonly keys = new Map<string, Buffer>();

  public constructor(options: StaticCloudKekProviderOptions) {
    const activeKeyId = options.activeKeyId.trim();
    if (!activeKeyId || activeKeyId.includes(':')) {
      throw new CloudKekError('CLOUD_KEK_ID must be non-empty and must not contain ":".');
    }
    this.activeKeyId = activeKeyId;
    this.keys.set(activeKeyId, parseKekMaterial(options.activeKeyRaw, `KEK (${activeKeyId})`));

    if (options.retiredKeys) {
      for (const [id, raw] of Object.entries(options.retiredKeys)) {
        const cleanId = id.trim();
        if (!cleanId || cleanId.includes(':')) {
          throw new CloudKekError(`Invalid retired KEK id "${id}".`);
        }
        if (cleanId !== activeKeyId) {
          this.keys.set(cleanId, parseKekMaterial(raw, `KEK (${cleanId})`));
        }
      }
    }
  }

  public getActiveKeyId(): string {
    return this.activeKeyId;
  }

  public getActiveKey(): KekKeyMaterial {
    const stored = this.keys.get(this.activeKeyId);
    if (!stored) {
      throw new CloudKekError(`Active KEK "${this.activeKeyId}" is not loaded.`);
    }
    return {
      keyId: this.activeKeyId,
      keyBytes: Buffer.from(stored),
    };
  }

  public getKeyById(keyId: string): KekKeyMaterial | null {
    const stored = this.keys.get(keyId);
    if (!stored) return null;
    return {
      keyId,
      keyBytes: Buffer.from(stored),
    };
  }

  public zeroize(): void {
    for (const buf of this.keys.values()) {
      buf.fill(0);
    }
    this.keys.clear();
  }
}

/**
 * Loads the active cloud KEK strictly from a mounted secret file (`/run/secrets/subtitleme_kek`
 * or `CLOUD_KEK_FILE` / `KEK_FILE`) or controlled env variable, failing closed if missing.
 */
export function loadCloudKekProviderFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): StaticCloudKekProvider {
  const activeKeyRaw =
    resolveSecretFromFileOrEnv({
      fileEnvName: env.CLOUD_KEK_FILE ? 'CLOUD_KEK_FILE' : 'KEK_FILE',
      valueEnvName: 'CLOUD_KEK',
      defaultSecretFilePath: DEFAULT_CLOUD_KEK_SECRET_PATH,
      env,
    }) ||
    resolveSecretFromFileOrEnv({
      fileEnvName: 'SUBTITLEME_KEK_FILE',
      valueEnvName: 'SUBTITLEME_KEK',
      env,
    });

  if (!activeKeyRaw) {
    const expectedPath =
      env.CLOUD_KEK_FILE?.trim() || env.KEK_FILE?.trim() || DEFAULT_CLOUD_KEK_SECRET_PATH;
    throw new CloudKekError(
      `Cloud KEK not available. Mount a 256-bit secret at ${expectedPath} (fail-closed, zero plaintext fallback).`,
    );
  }

  const activeKeyId = env.CLOUD_KEK_ID?.trim() || 'kek-v1';

  const retiredKeysRaw = resolveSecretFromFileOrEnv({
    fileEnvName: 'CLOUD_RETIRED_KEKS_FILE',
    valueEnvName: 'CLOUD_RETIRED_KEKS',
    env,
  });
  let retiredKeys: Record<string, string> | undefined;
  if (retiredKeysRaw) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(retiredKeysRaw);
    } catch {
      throw new CloudKekError('CLOUD_RETIRED_KEKS must be valid JSON mapping keyId -> encodedKey.');
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new CloudKekError('CLOUD_RETIRED_KEKS must be a JSON object mapping keyId -> key.');
    }
    retiredKeys = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v !== 'string') {
        throw new CloudKekError(`Retired KEK entry "${k}" must be a string.`);
      }
      retiredKeys[k] = v;
    }
  }

  return new StaticCloudKekProvider({
    activeKeyId,
    activeKeyRaw,
    ...(retiredKeys ? { retiredKeys } : {}),
  });
}
