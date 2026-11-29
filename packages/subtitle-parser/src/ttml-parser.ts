import type { SubtitleCue } from '@subtitleme/shared-types';
import { decodeHtmlEntities, normalizeLineEndings, stripBom } from './text-normalizer';

const DEFAULT_TICK_RATE = 10_000_000; // Netflix TTML default: 10,000,000 ticks/sec (10,000 ticks = 1ms)
const TICK_RATE_RE = /\b(?:ttp:)?tickRate\s*=\s*["'](\d+)["']/i;
const P_TAG_RE = /<p\b([^>]*)>([\s\S]*?)<\/p>/gi;
const ATTR_RE = /\b([a-zA-Z0-9_:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
const BR_TAG_RE = /<br\s*\/?>/gi;
const XML_TAG_RE = /<\/?[a-zA-Z][a-zA-Z0-9._:-]*(?:\s+[^<>]*)?\/?>/g;
const SCRIPT_STYLE_RE = /<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi;

/**
 * Parses a TTML / DFXP timestamp expression into integer milliseconds.
 * Supports:
 * - Ticks: `12345678t` (scaled by `tickRate`, defaulting to Netflix's 10,000,000/s)
 * - Metric seconds / ms / min / hours: `12.5s`, `1500ms`, `2m`, `1h`
 * - Clock time: `HH:MM:SS.mmm`, `HH:MM:SS,mmm`, `HH:MM:SS:ff` (frames approximated at 30fps)
 */
export function parseTtmlTimestampMs(raw: string, tickRate = DEFAULT_TICK_RATE): number | null {
  const value = raw.trim();
  if (!value) return null;

  const safeTickRate = Number.isFinite(tickRate) && tickRate > 0 ? tickRate : DEFAULT_TICK_RATE;

  // Ticks format (most common in Netflix DFXP/TTML): e.g. "123456789t"
  if (value.endsWith('t')) {
    const ticks = Number(value.slice(0, -1));
    if (!Number.isFinite(ticks) || ticks < 0) return null;
    return Math.round((ticks / safeTickRate) * 1000);
  }

  // Milliseconds: e.g. "1500ms"
  if (value.endsWith('ms')) {
    const ms = Number(value.slice(0, -2));
    if (!Number.isFinite(ms) || ms < 0) return null;
    return Math.round(ms);
  }

  // Seconds / minutes / hours: e.g. "12.345s", "1.5m", "0.5h"
  const metricMatch = /^(\d+(?:\.\d+)?)(s|m|h)$/i.exec(value);
  if (metricMatch) {
    const amount = Number(metricMatch[1]);
    const unit = (metricMatch[2] ?? '').toLowerCase();
    if (!Number.isFinite(amount) || amount < 0) return null;
    if (unit === 's') return Math.round(amount * 1000);
    if (unit === 'm') return Math.round(amount * 60_000);
    if (unit === 'h') return Math.round(amount * 3_600_000);
  }

  // Clock time: HH:MM:SS.mmm or HH:MM:SS,mmm or HH:MM:SS:ff or HH:MM:SS
  const clockMatch = /^(\d{1,3}):(\d{2}):(\d{2})(?:[.,](\d{1,4})|:(\d{2}))?$/.exec(value);
  if (clockMatch) {
    const hours = Number(clockMatch[1]);
    const minutes = Number(clockMatch[2]);
    const seconds = Number(clockMatch[3]);
    let ms = 0;
    if (clockMatch[4] !== undefined) {
      const frac = clockMatch[4].slice(0, 3).padEnd(3, '0');
      ms = Number(frac);
    } else if (clockMatch[5] !== undefined) {
      const frames = Number(clockMatch[5]);
      ms = Math.round((frames / 30) * 1000);
    }
    if (
      !Number.isFinite(hours) ||
      !Number.isFinite(minutes) ||
      !Number.isFinite(seconds) ||
      !Number.isFinite(ms)
    ) {
      return null;
    }
    return hours * 3_600_000 + minutes * 60_000 + seconds * 1000 + ms;
  }

  return null;
}

function parseAttributes(attrText: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  ATTR_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = ATTR_RE.exec(attrText)) !== null) {
    const key = match[1];
    const val = match[2] ?? match[3] ?? '';
    if (key) {
      attrs[key.toLowerCase()] = val;
    }
  }
  return attrs;
}

function normalizeTtmlCueBody(rawBody: string): string {
  const cleaned = normalizeLineEndings(rawBody)
    .replace(SCRIPT_STYLE_RE, '')
    .replace(BR_TAG_RE, '\n')
    .replace(XML_TAG_RE, '');

  const decoded = decodeHtmlEntities(cleaned);
  const lines = decoded
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter((line) => line.length > 0);

  return lines.join('\n');
}

/**
 * Pure, XSS-safe TTML / DFXP subtitle parser (no DOMParser / innerHTML).
 * Extracts sorted `SubtitleCue[]` from Netflix TTML/DFXP XML payloads.
 */
export function parseTtml(rawContent: string): SubtitleCue[] {
  const { content } = stripBom(rawContent);
  if (!content.trim()) return [];

  const tickMatch = TICK_RATE_RE.exec(content);
  const tickRate = tickMatch && tickMatch[1] ? Number(tickMatch[1]) : DEFAULT_TICK_RATE;

  const cues: SubtitleCue[] = [];
  P_TAG_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  let index = 0;

  while ((match = P_TAG_RE.exec(content)) !== null) {
    const attrText = match[1] ?? '';
    const rawBody = match[2] ?? '';
    const attrs = parseAttributes(attrText);

    const beginRaw = attrs['begin'];
    if (!beginRaw) continue;

    const start = parseTtmlTimestampMs(beginRaw, tickRate);
    if (start === null) continue;

    let end: number | null = null;
    if (attrs['end']) {
      end = parseTtmlTimestampMs(attrs['end'], tickRate);
    } else if (attrs['dur']) {
      const dur = parseTtmlTimestampMs(attrs['dur'], tickRate);
      if (dur !== null) end = start + dur;
    }

    if (end === null || end <= start) continue;

    const text = normalizeTtmlCueBody(rawBody);
    if (!text) continue;

    index += 1;
    const id = attrs['xml:id'] || attrs['id'] || `ttml-cue-${index}`;
    cues.push({ id, start, end, text });
  }

  cues.sort((a, b) => (a.start !== b.start ? a.start - b.start : a.end - b.end));
  return cues;
}
