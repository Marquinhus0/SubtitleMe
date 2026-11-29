/**
 * Minimal shared utilities for isolated-world OTT track bridges
 * (Netflix, Prime Video, Max). Contains only provably identical helpers
 * without introducing a generic bridge framework (AUD-29.3-04).
 */

export type FetchTextFn = (url: string) => Promise<string>;

export const MAX_SUBTITLE_URL_LENGTH = 4096;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Validates that a candidate URL is strictly HTTPS and within safe length limits.
 * Rejects `http:`, `javascript:`, `file:`, `data:`, and malformed URLs.
 */
export function isSafeHttpsUrl(raw: unknown, maxLength = MAX_SUBTITLE_URL_LENGTH): raw is string {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > maxLength) {
    return false;
  }
  if (!raw.startsWith('https://')) {
    return false;
  }
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Creates a credential-less HTTPS text fetcher enforcing a maximum payload size.
 */
export function createFetchSubtitleText(maxBytes: number): FetchTextFn {
  return async (url: string): Promise<string> => {
    const response = await fetch(url, { credentials: 'omit' });
    if (!response.ok) {
      throw new Error(`Subtitle fetch failed (${response.status})`);
    }
    const text = await response.text();
    if (text.length > maxBytes) {
      throw new Error('Subtitle payload exceeds safety size limit');
    }
    return text;
  };
}

/**
 * Idempotently injects or removes a reversible `<style>` element in `doc.head`
 * to hide a platform's single-language caption renderer while SubtitleMe is active.
 */
export function setNativeCaptionSuppressionStyle(
  doc: Document | null | undefined,
  styleId: string,
  cssRule: string,
  active: boolean,
): void {
  if (!doc?.head) return;
  const existing = doc.getElementById(styleId);
  if (active && !existing) {
    const style = doc.createElement('style');
    style.id = styleId;
    style.textContent = cssRule;
    doc.head.appendChild(style);
  } else if (!active && existing) {
    existing.remove();
  }
}
