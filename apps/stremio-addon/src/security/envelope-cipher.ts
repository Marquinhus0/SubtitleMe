import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { type CloudKekProvider } from './cloud-kek-provider.js';
import { CryptoIntegrityError } from './data-cipher.js';

export const CURRENT_ENVELOPE_VERSION = 1;
const DEK_BYTES = 32;
const GCM_IV_BYTES = 12;
const GCM_TAG_BYTES = 16;

export type CloudProviderId =
  | 'opensubtitles_v1'
  | 'subdl'
  | 'subtitle_sync'
  | 'opensubtitles_v3';

export interface CredentialAadContext {
  readonly userId: string;
  readonly profileId: string;
  readonly provider: CloudProviderId;
}

export interface EncryptedCredentialEnvelope {
  readonly envelopeVersion: number;
  readonly keyId: string;
  readonly encryptedDek: string;
  readonly dekIv: string;
  readonly dekTag: string;
  readonly ciphertext: string;
  readonly iv: string;
  readonly authTag: string;
}

function validateContextSegment(value: string, label: string): string {
  const clean = value.trim();
  if (!clean || clean.includes(':')) {
    throw new CryptoIntegrityError(
      'PURPOSE_MISMATCH',
      `Invalid AAD context ${label}: must be non-empty and must not contain ":".`,
    );
  }
  return clean;
}

/**
 * Canonical AAD binding encrypted provider credentials to exact `(userId, profileId, provider)`.
 * Prevents cross-profile or cross-user ciphertext transplantation even with direct DB access.
 */
export function buildCredentialAad(context: CredentialAadContext): string {
  const userId = validateContextSegment(context.userId, 'userId');
  const profileId = validateContextSegment(context.profileId, 'profileId');
  const provider = validateContextSegment(context.provider, 'provider');
  return `${userId}:${profileId}:${provider}`;
}

function buildDekWrappingAad(
  envelopeVersion: number,
  keyId: string,
  credentialAad: string,
): Buffer {
  return Buffer.from(`dek:v${envelopeVersion}:${keyId}:${credentialAad}`, 'utf8');
}

function decodeBase64Exact(b64: string, expectedBytes: number, fieldName: string): Buffer {
  const buf = Buffer.from(b64, 'base64');
  if (buf.length !== expectedBytes) {
    throw new CryptoIntegrityError(
      'INVALID_ENVELOPE',
      `Invalid ${fieldName} length in envelope: expected ${expectedBytes} bytes, got ${buf.length}.`,
    );
  }
  return buf;
}

/**
 * AES-256-GCM Envelope Encryption service:
 * - Generates a fresh 256-bit DEK per encryption with unique 96-bit IVs and 128-bit tags.
 * - Binds both payload encryption and DEK wrapping to AAD `userId:profileId:provider`.
 * - Wraps each DEK with an external KEK supplied by `CloudKekProvider`.
 * - Zeroizes temporary key buffers in memory after every operation.
 */
export class EnvelopeCipher {
  private readonly kekProvider: CloudKekProvider;

  public constructor(kekProvider: CloudKekProvider) {
    this.kekProvider = kekProvider;
  }

  public getActiveKeyId(): string {
    return this.kekProvider.getActiveKeyId();
  }

  public encryptSecret(
    plaintext: string,
    context: CredentialAadContext,
  ): EncryptedCredentialEnvelope {
    if (typeof plaintext !== 'string' || plaintext.length === 0) {
      throw new CryptoIntegrityError(
        'INVALID_ENVELOPE',
        'Cannot encrypt empty credential plaintext.',
      );
    }

    const credentialAadStr = buildCredentialAad(context);
    const credentialAad = Buffer.from(credentialAadStr, 'utf8');
    const kek = this.kekProvider.getActiveKey();
    const dek = randomBytes(DEK_BYTES);

    try {
      const iv = randomBytes(GCM_IV_BYTES);
      const payloadCipher = createCipheriv('aes-256-gcm', dek, iv, {
        authTagLength: GCM_TAG_BYTES,
      });
      payloadCipher.setAAD(credentialAad);
      const ciphertext = Buffer.concat([
        payloadCipher.update(plaintext, 'utf8'),
        payloadCipher.final(),
      ]);
      const authTag = payloadCipher.getAuthTag();

      const dekIv = randomBytes(GCM_IV_BYTES);
      const dekCipher = createCipheriv('aes-256-gcm', kek.keyBytes, dekIv, {
        authTagLength: GCM_TAG_BYTES,
      });
      dekCipher.setAAD(
        buildDekWrappingAad(CURRENT_ENVELOPE_VERSION, kek.keyId, credentialAadStr),
      );
      const encryptedDek = Buffer.concat([dekCipher.update(dek), dekCipher.final()]);
      const dekTag = dekCipher.getAuthTag();

      return {
        envelopeVersion: CURRENT_ENVELOPE_VERSION,
        keyId: kek.keyId,
        encryptedDek: encryptedDek.toString('base64'),
        dekIv: dekIv.toString('base64'),
        dekTag: dekTag.toString('base64'),
        ciphertext: ciphertext.toString('base64'),
        iv: iv.toString('base64'),
        authTag: authTag.toString('base64'),
      };
    } finally {
      dek.fill(0);
      kek.keyBytes.fill(0);
    }
  }

  public decryptSecret(
    envelope: EncryptedCredentialEnvelope,
    context: CredentialAadContext,
  ): string {
    if (envelope.envelopeVersion !== CURRENT_ENVELOPE_VERSION) {
      throw new CryptoIntegrityError(
        'INVALID_ENVELOPE',
        `Unsupported envelope version: ${String(envelope.envelopeVersion)}`,
      );
    }

    const credentialAadStr = buildCredentialAad(context);
    const credentialAad = Buffer.from(credentialAadStr, 'utf8');
    const kek = this.kekProvider.getKeyById(envelope.keyId);
    if (!kek) {
      throw new CryptoIntegrityError(
        'INVALID_KEY',
        `Unknown or unavailable KEK "${envelope.keyId}" for credential decryption.`,
      );
    }

    const dek = Buffer.alloc(DEK_BYTES);
    try {
      const dekIv = decodeBase64Exact(envelope.dekIv, GCM_IV_BYTES, 'dekIv');
      const dekTag = decodeBase64Exact(envelope.dekTag, GCM_TAG_BYTES, 'dekTag');
      const encryptedDek = decodeBase64Exact(envelope.encryptedDek, DEK_BYTES, 'encryptedDek');

      const dekDecipher = createDecipheriv('aes-256-gcm', kek.keyBytes, dekIv, {
        authTagLength: GCM_TAG_BYTES,
      });
      dekDecipher.setAAD(buildDekWrappingAad(envelope.envelopeVersion, kek.keyId, credentialAadStr));
      dekDecipher.setAuthTag(dekTag);

      let unwrappedDek: Buffer;
      try {
        unwrappedDek = Buffer.concat([dekDecipher.update(encryptedDek), dekDecipher.final()]);
      } catch {
        throw new CryptoIntegrityError(
          'AUTHENTICATION_FAILED',
          'DEK unwrap failed authentication (wrong KEK, wrong AAD context, or tampered envelope).',
        );
      }
      if (unwrappedDek.length !== DEK_BYTES) {
        unwrappedDek.fill(0);
        throw new CryptoIntegrityError('INVALID_KEY', 'Unwrapped DEK length mismatch.');
      }
      unwrappedDek.copy(dek);
      unwrappedDek.fill(0);

      const iv = decodeBase64Exact(envelope.iv, GCM_IV_BYTES, 'iv');
      const authTag = decodeBase64Exact(envelope.authTag, GCM_TAG_BYTES, 'authTag');
      const ciphertext = Buffer.from(envelope.ciphertext, 'base64');

      const payloadDecipher = createDecipheriv('aes-256-gcm', dek, iv, {
        authTagLength: GCM_TAG_BYTES,
      });
      payloadDecipher.setAAD(credentialAad);
      payloadDecipher.setAuthTag(authTag);

      try {
        return Buffer.concat([payloadDecipher.update(ciphertext), payloadDecipher.final()]).toString(
          'utf8',
        );
      } catch {
        throw new CryptoIntegrityError(
          'AUTHENTICATION_FAILED',
          'Credential ciphertext failed authentication (tampered data or AAD mismatch).',
        );
      }
    } finally {
      dek.fill(0);
      kek.keyBytes.fill(0);
    }
  }

  public needsRotation(envelope: EncryptedCredentialEnvelope): boolean {
    return (
      envelope.envelopeVersion !== CURRENT_ENVELOPE_VERSION ||
      envelope.keyId !== this.kekProvider.getActiveKeyId()
    );
  }

  /**
   * Verifies without throwing or leaking key bytes whether a given KEK `keyId`
   * is currently available in the configured `CloudKekProvider` (active or retired).
   */
  public canDecryptKeyId(keyId: string): boolean {
    const key = this.kekProvider.getKeyById(keyId);
    if (!key) return false;
    key.keyBytes.fill(0);
    return true;
  }

  public rotateEnvelope(
    envelope: EncryptedCredentialEnvelope,
    context: CredentialAadContext,
  ): EncryptedCredentialEnvelope {
    const plaintext = this.decryptSecret(envelope, context);
    return this.encryptSecret(plaintext, context);
  }
}
