import type { SubtitleFormat } from '@subtitleme/shared-types';
import { normalizeLineEndings, stripBom } from './text-normalizer';

const VTT_HEADER_RE = /^WEBVTT(?:[ \t].*)?$/;
const SRT_TIMING_LINE_RE = /^\d{1,3}:\d{2}:\d{2},\d{3}\s+-->\s+\d{1,3}:\d{2}:\d{2},\d{3}/m;
const VTT_SHORT_TIMING_RE = /^\d{2}:\d{2}\.\d{3}\s+-->\s+\d{2}:\d{2}\.\d{3}/m;
const DOT_TIMING_LINE_RE = /^\d{1,3}:\d{2}:\d{2}\.\d{3}\s+-->\s+\d{1,3}:\d{2}:\d{2}\.\d{3}/m;

const ASS_SCRIPT_INFO_RE = /^[ \t]*\[Script Info\][ \t]*$/im;
const ASS_V4_PLUS_STYLES_RE = /^[ \t]*\[V4\+ Styles\][ \t]*$/im;
const ASS_V4_STYLES_RE = /^[ \t]*\[V4 Styles\][ \t]*$/im;
const ASS_EVENTS_SECTION_RE = /^[ \t]*\[Events\][ \t]*$/im;
const ASS_SCRIPT_TYPE_PLUS_RE = /^[ \t]*ScriptType\s*:\s*v4\.00\+/im;
const ASS_SCRIPT_TYPE_V4_RE = /^[ \t]*ScriptType\s*:\s*v4\.00(?!\+)/im;
const ASS_FORMAT_LINE_RE = /^[ \t]*Format\s*:/im;
const ASS_EVENT_LINE_RE = /^[ \t]*(?:Dialogue|Comment)\s*:/im;
const SSA_MARKED_FORMAT_RE = /^[ \t]*Format\s*:\s*Marked\b/im;

function detectAssOrSsaFromContent(normalized: string, fileName?: string): 'ass' | 'ssa' | null {
  const hasScriptInfo = ASS_SCRIPT_INFO_RE.test(normalized);
  const hasV4PlusStyles = ASS_V4_PLUS_STYLES_RE.test(normalized);
  const hasV4Styles = ASS_V4_STYLES_RE.test(normalized);
  const hasEvents = ASS_EVENTS_SECTION_RE.test(normalized);
  const hasScriptTypePlus = ASS_SCRIPT_TYPE_PLUS_RE.test(normalized);
  const hasScriptTypeV4 = ASS_SCRIPT_TYPE_V4_RE.test(normalized);
  const hasFormat = ASS_FORMAT_LINE_RE.test(normalized);
  const hasEventLine = ASS_EVENT_LINE_RE.test(normalized);

  const hasReliableStructure =
    (hasEvents && (hasScriptInfo || hasV4PlusStyles || hasV4Styles || hasFormat || hasEventLine)) ||
    (hasScriptInfo && (hasScriptTypePlus || hasScriptTypeV4 || hasV4PlusStyles || hasV4Styles || hasEventLine));

  if (!hasReliableStructure) {
    return null;
  }

  if (hasV4PlusStyles || hasScriptTypePlus) {
    return 'ass';
  }
  if (hasV4Styles || hasScriptTypeV4) {
    return 'ssa';
  }
  if (fileName && fileName.trim().toLowerCase().endsWith('.ssa')) {
    return 'ssa';
  }
  if (SSA_MARKED_FORMAT_RE.test(normalized)) {
    return 'ssa';
  }
  return 'ass';
}

/**
 * Detects subtitle format from file content and/or optional file name.
 * Reliable structural content evidence always takes precedence over file extension.
 * Returns `null` for empty, whitespace-only, or unrecognizable input.
 */
export function detectSubtitleFormat(content: string, fileName?: string): SubtitleFormat | null {
  const { content: withoutBom } = stripBom(content);
  const normalized = normalizeLineEndings(withoutBom);
  const firstNonEmptyLine = normalized
    .split('\n')
    .map((line) => line.trim())
    .find((line) => line.length > 0);

  if (!firstNonEmptyLine) {
    return null;
  }

  // 1. Reliable structural content signals (take precedence over file extension)
  if (VTT_HEADER_RE.test(firstNonEmptyLine)) {
    return 'vtt';
  }

  const assOrSsa = detectAssOrSsaFromContent(normalized, fileName);
  if (assOrSsa !== null) {
    return assOrSsa;
  }

  if (SRT_TIMING_LINE_RE.test(normalized)) {
    return 'srt';
  }

  if (VTT_SHORT_TIMING_RE.test(normalized)) {
    return 'vtt';
  }

  if (DOT_TIMING_LINE_RE.test(normalized)) {
    if (fileName && fileName.trim().toLowerCase().endsWith('.vtt')) {
      return 'vtt';
    }
    return 'srt';
  }

  // 2. File extension hint fallback when content has no strong structural signature
  if (fileName) {
    const lower = fileName.trim().toLowerCase();
    if (lower.endsWith('.vtt')) return 'vtt';
    if (lower.endsWith('.srt')) return 'srt';
    if (lower.endsWith('.ass')) return 'ass';
    if (lower.endsWith('.ssa')) return 'ssa';
  }

  return null;
}
