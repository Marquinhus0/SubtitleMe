import type {
  SubtitleCue,
  SubtitleDiagnostic,
  SubtitleParseMetadata,
  SubtitleParseResult,
} from '@subtitleme/shared-types';
import { finalizeParseResult } from './blocks';
import { detectLineEnding, normalizeLineEndings, stripBom } from './text-normalizer';
import { parseAssTimestamp } from './timestamp';
import { validateCues } from './validator';

/** Maximum accepted ASS/SSA input size in UTF-8 bytes (5 MiB, aligned with Stremio addon caps). */
export const MAX_ASS_INPUT_BYTES = 5 * 1024 * 1024;

const MAX_STORED_STYLE_LINES = 256;
const SECTION_HEADER_RE = /^\[([^\]]+)\]$/;
const SCRIPT_OR_STYLE_BLOCK_RE = /<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi;
const ASS_DRAWING_MODE_RE = /\\p(\d+)(?![a-zA-Z])/g;

export interface AssParseOptions {
  /** Discard cues whose normalized text is empty. Defaults to true. */
  dropEmptyCues?: boolean;
  /** Allow cues where start === end. Defaults to false (rejected). */
  allowZeroDuration?: boolean;
  /** Optional explicit variant ('ass' | 'ssa'). Auto-detected from script headers when omitted. */
  formatVariant?: 'ass' | 'ssa';
  /** Maximum accepted input size in UTF-8 bytes. Defaults to MAX_ASS_INPUT_BYTES (5 MiB). */
  maxInputBytes?: number;
}

export interface NormalizedAssTextResult {
  readonly text: string;
  readonly strippedMarkup: boolean;
  readonly strippedDrawing: boolean;
}

interface ParsedEventsFormat {
  readonly fields: readonly string[];
  readonly startIdx: number;
  readonly endIdx: number;
  readonly textIdx: number;
  readonly hasMarked: boolean;
}

interface RawTimedCue {
  readonly start: number;
  readonly end: number;
  readonly text: string;
  readonly sourceOrder: number;
}

function getUtf8ByteLength(input: string): number {
  return new TextEncoder().encode(input).byteLength;
}

function parseEventsFormatLine(rawFields: string): ParsedEventsFormat | { error: string } {
  const fields = rawFields.split(',').map((field) => field.trim().toLowerCase());
  if (fields.length === 0 || fields.some((field) => field.length === 0)) {
    return { error: 'ASS/SSA [Events] Format line contains empty field definitions.' };
  }

  const seen = new Set<string>();
  for (const field of fields) {
    if (seen.has(field)) {
      return { error: `ASS/SSA [Events] Format line contains duplicate field "${field}".` };
    }
    seen.add(field);
  }

  const startIdx = fields.indexOf('start');
  const endIdx = fields.indexOf('end');
  const textIdx = fields.indexOf('text');

  if (startIdx === -1 || endIdx === -1 || textIdx === -1) {
    return {
      error: 'ASS/SSA [Events] Format line must declare required fields: Start, End, and Text.',
    };
  }

  if (textIdx !== fields.length - 1) {
    return {
      error: 'ASS/SSA [Events] Format line must place Text as the final field to preserve commas.',
    };
  }

  return {
    fields,
    startIdx,
    endIdx,
    textIdx,
    hasMarked: fields.includes('marked'),
  };
}

/**
 * Splits a `Dialogue:` payload into exactly `expectedFields` parts by splitting on
 * only the first `expectedFields - 1` commas so commas inside `Text` stay intact.
 */
function splitDialogueFields(payload: string, expectedFields: number): string[] | null {
  const result: string[] = [];
  let searchFrom = 0;

  for (let i = 0; i < expectedFields - 1; i += 1) {
    const commaIdx = payload.indexOf(',', searchFrom);
    if (commaIdx === -1) {
      return null;
    }
    result.push(payload.slice(searchFrom, commaIdx));
    searchFrom = commaIdx + 1;
  }

  result.push(payload.slice(searchFrom));
  return result;
}

/**
 * Normalizes raw ASS/SSA `Text` payload into plain Unicode subtitle text:
 * - Strips override blocks `{...}` using a linear single-pass scanner (safe on unclosed braces).
 * - Tracks vector drawing mode (`\p1`..`\pN` vs `\p0`) without confusing `\pos(...)` or `\pbo`,
 *   removing vector drawing commands completely.
 * - Converts `\N` (hard break) to `\n`, `\n` (soft break) to space `' '`, and `\h` to `\u00A0`.
 * - Preserves Unicode text, commas, and intentional multiline breaks.
 */
export function normalizeAssText(rawText: string): NormalizedAssTextResult {
  let strippedMarkup = false;
  let strippedDrawing = false;
  let drawingLevel = 0;
  let out = '';

  let i = 0;
  while (i < rawText.length) {
    const ch = rawText[i];

    if (ch === '{') {
      const closeIdx = rawText.indexOf('}', i + 1);
      if (closeIdx === -1) {
        // Incomplete/unclosed override tag: strip if it starts an override sequence `{\`
        if (rawText[i + 1] === '\\') {
          strippedMarkup = true;
          break;
        }
        if (drawingLevel === 0) {
          out += ch;
        }
        i += 1;
        continue;
      }

      const tagContent = rawText.slice(i + 1, closeIdx);
      strippedMarkup = true;

      ASS_DRAWING_MODE_RE.lastIndex = 0;
      let match = ASS_DRAWING_MODE_RE.exec(tagContent);
      while (match !== null) {
        const level = Number.parseInt(match[1] ?? '0', 10);
        if (Number.isInteger(level) && level >= 0) {
          drawingLevel = level;
          if (level > 0) {
            strippedDrawing = true;
          }
        }
        match = ASS_DRAWING_MODE_RE.exec(tagContent);
      }

      i = closeIdx + 1;
      continue;
    }

    if (drawingLevel > 0) {
      strippedDrawing = true;
      i += 1;
      continue;
    }

    if (ch === '\\' && i + 1 < rawText.length) {
      const next = rawText[i + 1];
      if (next === 'N') {
        out += '\n';
        i += 2;
        continue;
      }
      if (next === 'n') {
        out += ' ';
        i += 2;
        continue;
      }
      if (next === 'h') {
        out += '\u00A0';
        i += 2;
        continue;
      }
    }

    out += ch ?? '';
    i += 1;
  }

  const withoutDangerousBlocks = out.replace(SCRIPT_OR_STYLE_BLOCK_RE, '');
  if (withoutDangerousBlocks !== out) {
    strippedMarkup = true;
    out = withoutDangerousBlocks;
  }

  // Collapse repeated ASCII spaces introduced when stripping inline drawing segments
  const normalizedLines = out.split('\n').map((line) => {
    const collapsed = strippedDrawing ? line.replace(/[ \t]{2,}/g, ' ') : line;
    return collapsed.replace(/^[ \t]+|[ \t]+$/g, '');
  });

  while (normalizedLines.length > 0 && normalizedLines[0] === '') {
    normalizedLines.shift();
  }
  while (normalizedLines.length > 0 && normalizedLines[normalizedLines.length - 1] === '') {
    normalizedLines.pop();
  }

  return {
    text: normalizedLines.join('\n'),
    strippedMarkup,
    strippedDrawing,
  };
}

function parsePositiveInt(raw: string): number | undefined {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return undefined;
  const parsed = Number.parseInt(trimmed, 10);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined;
}

/**
 * Parses Advanced SubStation Alpha (.ass) and SubStation Alpha (.ssa) content
 * into normalized SubtitleCues with structured diagnostics.
 *
 * Scope: textual parsing & normalization for sync/merge pipelines (not a visual ASS renderer).
 */
export function parseAss(content: string, options: AssParseOptions = {}): SubtitleParseResult {
  const dropEmptyCues = options.dropEmptyCues ?? true;
  const allowZeroDuration = options.allowZeroDuration ?? false;
  const maxInputBytes = options.maxInputBytes ?? MAX_ASS_INPUT_BYTES;

  const defaultFormat: 'ass' | 'ssa' = options.formatVariant ?? 'ass';

  // Fast length check before allocating UTF-8 encoded buffer
  if (content.length > maxInputBytes || getUtf8ByteLength(content) > maxInputBytes) {
    return finalizeParseResult(
      defaultFormat,
      [],
      [
        {
          code: 'INPUT_TOO_LARGE',
          severity: 'error',
          message: `ASS/SSA input exceeds the maximum allowed size of ${maxInputBytes} bytes.`,
          line: 1,
        },
      ],
      {
        hasBom: content.charCodeAt(0) === 0xfeff,
        lineEnding: 'NONE',
        totalBlocks: 0,
        skippedBlocks: 0,
      },
      true,
    );
  }

  const { content: withoutBom, hasBom } = stripBom(content);
  const lineEnding = detectLineEnding(withoutBom);
  const normalized = normalizeLineEndings(withoutBom);

  const diagnostics: SubtitleDiagnostic[] = [];

  if (normalized.trim().length === 0) {
    diagnostics.push({
      code: 'EMPTY_INPUT',
      severity: 'error',
      message: 'ASS/SSA input is empty or contains only whitespace.',
      line: 1,
    });
    return finalizeParseResult(
      defaultFormat,
      [],
      diagnostics,
      {
        hasBom,
        lineEnding,
        totalBlocks: 0,
        skippedBlocks: 0,
      },
      true,
    );
  }

  const lines = normalized.split('\n');
  let currentSection: string | null = null;
  let detectedVariant: 'ass' | 'ssa' | undefined = options.formatVariant;
  let scriptType: string | undefined;
  let playResX: number | undefined;
  let playResY: number | undefined;
  const headerLines: string[] = [];
  const styles: string[] = [];

  let hasEventsSection = false;
  let eventsFormat: ParsedEventsFormat | null = null;
  let sawFormatInEvents = false;
  let missingFormatReported = false;
  let notesCount = 0;
  let totalBlocks = 0;
  let skippedBlocks = 0;
  const rawCues: RawTimedCue[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const lineNumber = i + 1;
    const rawLine = lines[i] ?? '';
    const trimmed = rawLine.trim();

    if (trimmed.length === 0 || trimmed.startsWith(';') || trimmed.startsWith('!:')) {
      continue;
    }

    const sectionMatch = SECTION_HEADER_RE.exec(trimmed);
    if (sectionMatch) {
      currentSection = (sectionMatch[1] ?? '').trim().toLowerCase();
      if (currentSection === 'v4+ styles' && detectedVariant === undefined) {
        detectedVariant = 'ass';
      } else if (currentSection === 'v4 styles' && detectedVariant === undefined) {
        detectedVariant = 'ssa';
      } else if (currentSection === 'events') {
        hasEventsSection = true;
      }
      continue;
    }

    if (currentSection === 'script info') {
      const colonIdx = trimmed.indexOf(':');
      if (colonIdx <= 0) continue;
      const key = trimmed.slice(0, colonIdx).trim().toLowerCase();
      const value = trimmed.slice(colonIdx + 1).trim();

      if (key === 'scripttype') {
        scriptType = value;
        headerLines.push(`ScriptType: ${value}`);
        if (detectedVariant === undefined) {
          if (/^v4\.00\+/i.test(value)) {
            detectedVariant = 'ass';
          } else if (/^v4\.00$/i.test(value)) {
            detectedVariant = 'ssa';
          }
        }
      } else if (key === 'playresx') {
        const parsedX = parsePositiveInt(value);
        if (parsedX !== undefined) {
          playResX = parsedX;
          headerLines.push(`PlayResX: ${parsedX}`);
        }
      } else if (key === 'playresy') {
        const parsedY = parsePositiveInt(value);
        if (parsedY !== undefined) {
          playResY = parsedY;
          headerLines.push(`PlayResY: ${parsedY}`);
        }
      }
      continue;
    }

    if (currentSection === 'v4+ styles' || currentSection === 'v4 styles') {
      if (/^style\s*:/i.test(trimmed) && styles.length < MAX_STORED_STYLE_LINES) {
        styles.push(trimmed);
      }
      continue;
    }

    if (currentSection !== 'events') {
      // Safely ignore unknown sections (e.g. [Fonts], [Graphics], [Aegisub Project Garbage])
      continue;
    }

    const colonIdx = rawLine.indexOf(':');
    if (colonIdx <= 0) {
      continue;
    }

    const directive = rawLine.slice(0, colonIdx).trim().toLowerCase();
    const payload = rawLine.slice(colonIdx + 1);

    if (directive === 'format') {
      const parsedFormat = parseEventsFormatLine(payload);
      if ('error' in parsedFormat) {
        diagnostics.push({
          code: 'INVALID_EVENTS_FORMAT',
          severity: 'error',
          message: `${parsedFormat.error} (line ${lineNumber}).`,
          line: lineNumber,
        });
      } else {
        if (sawFormatInEvents) {
          diagnostics.push({
            code: 'INVALID_EVENTS_FORMAT',
            severity: 'warning',
            message: `Duplicate [Events] Format declaration encountered at line ${lineNumber}.`,
            line: lineNumber,
          });
        }
        sawFormatInEvents = true;
        eventsFormat = parsedFormat;
        if (parsedFormat.hasMarked && detectedVariant === undefined) {
          detectedVariant = 'ssa';
        }
      }
      continue;
    }

    if (directive === 'comment') {
      notesCount += 1;
      continue;
    }

    if (directive !== 'dialogue') {
      continue;
    }

    totalBlocks += 1;

    if (!eventsFormat) {
      skippedBlocks += 1;
      if (!missingFormatReported) {
        missingFormatReported = true;
        diagnostics.push({
          code: 'INVALID_EVENTS_FORMAT',
          severity: 'error',
          message: `Dialogue event at line ${lineNumber} encountered without a valid [Events] Format declaration.`,
          line: lineNumber,
        });
      }
      continue;
    }

    const trimmedPayload = payload.replace(/^[ \t]+/, '');
    const parts = splitDialogueFields(trimmedPayload, eventsFormat.fields.length);
    if (!parts) {
      skippedBlocks += 1;
      diagnostics.push({
        code: 'MALFORMED_CUE_BLOCK',
        severity: 'error',
        message: `Dialogue event at line ${lineNumber} has fewer fields than declared in Format (${eventsFormat.fields.length}).`,
        line: lineNumber,
      });
      continue;
    }

    const rawStart = (parts[eventsFormat.startIdx] ?? '').trim();
    const rawEnd = (parts[eventsFormat.endIdx] ?? '').trim();
    const rawText = parts[eventsFormat.textIdx] ?? '';

    const start = parseAssTimestamp(rawStart);
    const end = parseAssTimestamp(rawEnd);

    if (start === null || end === null) {
      skippedBlocks += 1;
      diagnostics.push({
        code: 'INVALID_TIMESTAMP',
        severity: 'error',
        message: `Invalid ASS/SSA timestamp at line ${lineNumber}: "${rawStart}" -> "${rawEnd}".`,
        line: lineNumber,
      });
      continue;
    }

    if (end < start) {
      skippedBlocks += 1;
      diagnostics.push({
        code: 'INVALID_TIMESTAMP_ORDER',
        severity: 'error',
        message: `End timestamp (${rawEnd}) precedes start timestamp (${rawStart}) at line ${lineNumber}.`,
        line: lineNumber,
      });
      continue;
    }

    if (end === start && !allowZeroDuration) {
      skippedBlocks += 1;
      diagnostics.push({
        code: 'ZERO_DURATION_CUE',
        severity: 'error',
        message: `Zero-duration cue (${rawStart} -> ${rawEnd}) rejected at line ${lineNumber}.`,
        line: lineNumber,
      });
      continue;
    }

    const { text, strippedMarkup, strippedDrawing } = normalizeAssText(rawText);

    if (strippedDrawing) {
      diagnostics.push({
        code: 'VECTOR_DRAWING_STRIPPED',
        severity: 'info',
        message: `Vector drawing commands stripped from event at line ${lineNumber}.`,
        line: lineNumber,
      });
    } else if (strippedMarkup) {
      diagnostics.push({
        code: 'UNSUPPORTED_MARKUP_STRIPPED',
        severity: 'info',
        message: `ASS/SSA override tags normalized to plain text at line ${lineNumber}.`,
        line: lineNumber,
      });
    }

    if (text.length === 0) {
      if (strippedDrawing) {
        // Drawing-only events are intentionally ignored without emitting an empty text cue
        skippedBlocks += 1;
        continue;
      }
      diagnostics.push({
        code: 'EMPTY_CUE_TEXT',
        severity: 'warning',
        message: `Dialogue event at line ${lineNumber} has empty text after normalization.`,
        line: lineNumber,
      });
      if (dropEmptyCues) {
        skippedBlocks += 1;
        continue;
      }
    }

    rawCues.push({
      start,
      end,
      text,
      sourceOrder: rawCues.length,
    });
  }

  const resolvedFormat: 'ass' | 'ssa' = detectedVariant ?? defaultFormat;

  if (!hasEventsSection) {
    diagnostics.push({
      code: 'MISSING_EVENTS_SECTION',
      severity: 'error',
      message: 'ASS/SSA file does not contain an [Events] section.',
      line: 1,
    });
  } else if (!eventsFormat && !missingFormatReported && !diagnostics.some((d) => d.code === 'INVALID_EVENTS_FORMAT')) {
    diagnostics.push({
      code: 'INVALID_EVENTS_FORMAT',
      severity: 'error',
      message: 'ASS/SSA [Events] section is missing a valid Format declaration.',
      line: 1,
    });
  }

  // Sort cues chronologically (start asc, end asc, original source order asc)
  rawCues.sort((a, b) => {
    if (a.start !== b.start) return a.start - b.start;
    if (a.end !== b.end) return a.end - b.end;
    return a.sourceOrder - b.sourceOrder;
  });

  const cues: SubtitleCue[] = rawCues.map((entry, idx) => ({
    id: String(idx + 1),
    start: entry.start,
    end: entry.end,
    text: entry.text,
  }));

  const validationDiagnostics = validateCues(cues, { allowZeroDuration });
  for (const diag of validationDiagnostics) {
    if (diag.code === 'EMPTY_CUE_TEXT' && !dropEmptyCues) continue;
    diagnostics.push(diag);
  }

  const metadata: SubtitleParseMetadata = {
    hasBom,
    lineEnding,
    totalBlocks,
    skippedBlocks,
    ...(headerLines.length > 0 ? { header: headerLines.join('\n') } : {}),
    ...(styles.length > 0 ? { styles } : {}),
    ...(notesCount > 0 ? { notesCount } : {}),
    ...(scriptType !== undefined ? { scriptType } : {}),
    ...(playResX !== undefined ? { playResX } : {}),
    ...(playResY !== undefined ? { playResY } : {}),
  };

  const fatalError = !hasEventsSection || !eventsFormat || cues.length === 0;
  return finalizeParseResult(resolvedFormat, cues, diagnostics, metadata, fatalError);
}
