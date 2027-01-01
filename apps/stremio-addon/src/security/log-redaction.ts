import { redactSecrets } from '../network/url-security.js';

const PROFILE_TOKEN_PATTERN = /\bst_[A-Za-z0-9_-]{4,}\b/g;
const PROFILE_ROUTE_PATTERN = /(\/u\/)([^/\s?#"']+)/gi;
const GENERATED_ROUTE_PATTERN = /(\/generated\/)([A-Za-z0-9_-]{8,})(\.(?:vtt|srt|ass))\b/gi;
const DB_URL_CREDENTIAL_PATTERN = /(postgres(?:ql)?:\/\/)([^@\s/]+)@/gi;
const QUERY_SECRET_PATTERN =
  /([?&](?:api_key|apiKey|subdlApiKey|bearerToken|token|secret|password|kek)=)([^&\s"']+)/gi;
const BEARER_HEADER_PATTERN = /(Bearer\s+)([A-Za-z0-9._~+/=-]{8,})/gi;

/**
 * Redacts profile tokens (`st_...` complete or partial), `/u/:token` paths,
 * `/generated/:token.(vtt|srt|ass)` opaque track tokens,
 * PostgreSQL credentials, Bearer headers, and query secrets from strings prior
 * to logging, error serialization, or diagnostic output.
 */
export function redactSensitiveData(
  input: string,
  extraSecrets: readonly string[] = [],
): string {
  if (!input) return '';

  let sanitized = redactSecrets(input, extraSecrets);
  sanitized = sanitized.replace(DB_URL_CREDENTIAL_PATTERN, '$1[REDACTED]@');
  sanitized = sanitized.replace(PROFILE_ROUTE_PATTERN, '$1[REDACTED_PROFILE_TOKEN]');
  sanitized = sanitized.replace(GENERATED_ROUTE_PATTERN, '$1[REDACTED_GENERATED_TOKEN]$3');
  sanitized = sanitized.replace(PROFILE_TOKEN_PATTERN, '[REDACTED_PROFILE_TOKEN]');
  sanitized = sanitized.replace(QUERY_SECRET_PATTERN, '$1[REDACTED]');
  sanitized = sanitized.replace(BEARER_HEADER_PATTERN, '$1[REDACTED]');
  return sanitized;
}
