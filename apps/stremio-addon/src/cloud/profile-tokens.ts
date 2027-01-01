import { createHash, randomBytes } from 'node:crypto';

export const PROFILE_TOKEN_PREFIX = 'st_';
const OPAQUE_PROFILE_TOKEN_RE = /^st_[A-Za-z0-9_-]{24,64}$/;

/**
 * Generates an unpredictable, URL-safe opaque profile token (192 bits entropy).
 * Plaintext tokens must NEVER be stored in PostgreSQL or written to logs.
 */
export function generateOpaqueProfileToken(): string {
  return `${PROFILE_TOKEN_PREFIX}${randomBytes(24).toString('base64url')}`;
}

export function isValidOpaqueProfileTokenFormat(token: string): boolean {
  return OPAQUE_PROFILE_TOKEN_RE.test(token.trim());
}

/**
 * Computes the deterministic SHA-256 hex digest persisted in `profile_tokens.token_hash`.
 */
export function hashProfileToken(plaintextToken: string): string {
  const clean = plaintextToken.trim();
  if (!clean) {
    throw new Error('Cannot hash an empty profile token.');
  }
  return createHash('sha256').update(clean, 'utf8').digest('hex');
}

/**
 * Produces a non-secret display hint (e.g. `st_a1b2c...wxyz`) for admin UI listings.
 */
export function buildProfileTokenHint(plaintextToken: string): string {
  const clean = plaintextToken.trim();
  if (clean.length <= 12) return 'st_***';
  return `${clean.slice(0, 7)}...${clean.slice(-4)}`;
}
