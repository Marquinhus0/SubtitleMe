import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  MAX_ZIP_COMPRESSED_BYTES,
  MAX_ZIP_ENTRIES,
  MAX_ZIP_UNCOMPRESSED_BYTES,
  SafeZipError,
  computeCrc32,
  extractSubtitlesFromZip,
} from '../src/index';

interface SyntheticZipEntrySpec {
  name: string;
  content: Buffer | Uint8Array;
  method?: 0 | 8;
  overrideCrc?: number;
  overrideLocalUncompressedSize?: number;
  overrideCdUncompressedSize?: number;
  externalAttr?: number;
}

function buildSyntheticZip(specs: readonly SyntheticZipEntrySpec[]): Uint8Array {
  const localParts: Buffer[] = [];
  const cdParts: Buffer[] = [];
  let offset = 0;

  for (const spec of specs) {
    const raw = Buffer.from(spec.content);
    const method = spec.method ?? 8;
    const compressed = method === 8 ? deflateRawSync(raw) : raw;
    const crc = spec.overrideCrc ?? computeCrc32(raw);
    const nameBuf = Buffer.from(spec.name, 'utf-8');
    const localUncomp = spec.overrideLocalUncompressedSize ?? raw.length;
    const cdUncomp = spec.overrideCdUncompressedSize ?? raw.length;

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0, 6);
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(crc >>> 0, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(localUncomp, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, compressed);

    const cdHeader = Buffer.alloc(46);
    cdHeader.writeUInt32LE(0x02014b50, 0);
    cdHeader.writeUInt16LE(0x0314, 4); // Unix
    cdHeader.writeUInt16LE(20, 6);
    cdHeader.writeUInt16LE(0, 8);
    cdHeader.writeUInt16LE(method, 10);
    cdHeader.writeUInt16LE(0, 12);
    cdHeader.writeUInt16LE(0, 14);
    cdHeader.writeUInt32LE(crc >>> 0, 16);
    cdHeader.writeUInt32LE(compressed.length, 20);
    cdHeader.writeUInt32LE(cdUncomp, 24);
    cdHeader.writeUInt16LE(nameBuf.length, 28);
    cdHeader.writeUInt16LE(0, 30);
    cdHeader.writeUInt16LE(0, 32);
    cdHeader.writeUInt16LE(0, 34);
    cdHeader.writeUInt16LE(0, 36);
    cdHeader.writeUInt32LE(spec.externalAttr ?? 0, 38);
    cdHeader.writeUInt32LE(offset, 42);

    cdParts.push(cdHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(specs.length, 8);
  eocd.writeUInt16LE(specs.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return new Uint8Array(Buffer.concat([...localParts, cdBuf, eocd]));
}

const SRT_A = Buffer.from('1\n00:00:01,000 --> 00:00:03,000\nHello world!\n', 'utf-8');
const VTT_B = Buffer.from('WEBVTT\n\n1\n00:00:01.000 --> 00:00:03.000\nOlá mundo!\n', 'utf-8');
const ASS_C = Buffer.from('[Script Info]\nTitle: Test\n[Events]\nDialogue: 0,0:00:01.00,0:00:03.00,Default,,0,0,0,,Hi\n', 'utf-8');

describe('Sprint 30.2 — Safe In-Memory ZIP Extractor', () => {
  it('extracts valid single-SRT, multi-subtitle, and season-pack ZIPs in memory with accurate metadata', () => {
    // Single SRT
    const singleZip = buildSyntheticZip([{ name: 'Movie.2025.1080p.WEB-DL.srt', content: SRT_A }]);
    const singleRes = extractSubtitlesFromZip(singleZip);
    expect(singleRes.entries).toHaveLength(1);
    expect(singleRes.entries[0]?.originalName).toBe('Movie.2025.1080p.WEB-DL.srt');
    expect(singleRes.entries[0]?.extension).toBe('.srt');
    expect(singleRes.entries[0]?.size).toBe(SRT_A.length);
    expect(singleRes.entries[0]?.season).toBeUndefined();
    expect(singleRes.entries[0]?.episode).toBeUndefined();

    // Multiple subtitle formats (.srt, .vtt, .ass) + directory + empty file + disallowed extension
    const multiZip = buildSyntheticZip([
      { name: 'subs/', content: Buffer.alloc(0), method: 0 },
      { name: 'subs/ep1.srt', content: SRT_A },
      { name: 'subs/ep2.vtt', content: VTT_B },
      { name: 'subs/ep3.ass', content: ASS_C },
      { name: 'subs/empty.srt', content: Buffer.alloc(0), method: 0 },
      { name: 'subs/readme.txt', content: Buffer.from('ignore me'), method: 0 },
      { name: 'subs/malware.exe', content: Buffer.from('MZ'), method: 0 },
    ]);
    const multiRes = extractSubtitlesFromZip(multiZip);
    expect(multiRes.entries.map((e) => e.originalName)).toEqual(['ep1.srt', 'ep2.vtt', 'ep3.ass']);
    expect(multiRes.skippedDirectoryCount).toBe(1);
    expect(multiRes.skippedEmptyCount).toBe(1);
    expect(multiRes.skippedDisallowedCount).toBe(2);

    // Season pack with SxxExx and SxExx parsing
    const packZip = buildSyntheticZip([
      { name: 'Show.S01E01.1080p.WEB-DL.srt', content: SRT_A },
      { name: 'Show.S01E02.1080p.WEB-DL.srt', content: SRT_A },
      { name: 'Show.1x03.WEB-DL.srt', content: SRT_A },
    ]);
    const packRes = extractSubtitlesFromZip(packZip);
    expect(packRes.entries).toHaveLength(3);
    expect(packRes.entries[0]).toMatchObject({ season: 1, episode: 1 });
    expect(packRes.entries[1]).toMatchObject({ season: 1, episode: 2 });
    expect(packRes.entries[2]).toMatchObject({ season: 1, episode: 3 });
  });

  it('rejects ZIPs exceeding 100 entries, >5 MB compressed, >5 MB uncompressed, ZIP bombs, and excessive compression ratios', () => {
    // > 100 entries
    const manySpecs: SyntheticZipEntrySpec[] = [];
    for (let i = 0; i < MAX_ZIP_ENTRIES + 1; i += 1) {
      manySpecs.push({ name: `sub-${i}.srt`, content: SRT_A, method: 0 });
    }
    const tooManyZip = buildSyntheticZip(manySpecs);
    expect(() => extractSubtitlesFromZip(tooManyZip)).toThrowError(SafeZipError);
    try {
      extractSubtitlesFromZip(tooManyZip);
    } catch (err) {
      expect((err as SafeZipError).code).toBe('TOO_MANY_ENTRIES');
    }

    // > 5 MB compressed
    const oversizedCompressed = new Uint8Array(MAX_ZIP_COMPRESSED_BYTES + 1);
    oversizedCompressed[0] = 0x50;
    oversizedCompressed[1] = 0x4b;
    oversizedCompressed[2] = 0x03;
    oversizedCompressed[3] = 0x04;
    expect(() => extractSubtitlesFromZip(oversizedCompressed)).toThrowError(SafeZipError);
    try {
      extractSubtitlesFromZip(oversizedCompressed);
    } catch (err) {
      expect((err as SafeZipError).code).toBe('ZIP_TOO_LARGE');
    }

    // Synthetic ZIP bomb: 6 MB of repeated 'A' compresses to ~6 KB (ratio ~1000:1, > 5 MB output)
    const sixMbZeros = Buffer.alloc(MAX_ZIP_UNCOMPRESSED_BYTES + 1024 * 1024, 0x41);
    const bombZip = buildSyntheticZip([{ name: 'bomb.srt', content: sixMbZeros, method: 8 }]);
    expect(bombZip.byteLength).toBeLessThan(100_000);
    expect(() => extractSubtitlesFromZip(bombZip)).toThrowError(SafeZipError);
    try {
      extractSubtitlesFromZip(bombZip);
    } catch (err) {
      expect((err as SafeZipError).code).toBe('ZIP_BOMB_DETECTED');
    }

    // Excessive compression ratio even under 5 MB (256 KB of 'A' compresses to < 400 bytes -> ratio > 600:1)
    const highRatioPayload = Buffer.alloc(256 * 1024, 0x41);
    const highRatioZip = buildSyntheticZip([{ name: 'ratio.srt', content: highRatioPayload, method: 8 }]);
    try {
      extractSubtitlesFromZip(highRatioZip);
      expect.unreachable('Expected ZIP_BOMB_DETECTED');
    } catch (err) {
      expect(err).toBeInstanceOf(SafeZipError);
      expect((err as SafeZipError).code).toBe('ZIP_BOMB_DETECTED');
    }
  });

  it('rejects path traversal, absolute paths, Windows drive/UNC paths, duplicate entries, invalid CRC, truncated ZIP, and inconsistent metadata', () => {
    const unsafePaths = [
      '../evil.srt',
      'sub/../../evil.srt',
      '/etc/passwd.srt',
      '\\Windows\\evil.srt',
      'C:\\evil.srt',
      'D:evil.srt',
      '\\\\server\\share\\evil.srt',
    ];
    for (const badPath of unsafePaths) {
      const zip = buildSyntheticZip([{ name: badPath, content: SRT_A }]);
      try {
        extractSubtitlesFromZip(zip);
        expect.unreachable(`Expected UNSAFE_ENTRY_PATH for ${badPath}`);
      } catch (err) {
        expect(err).toBeInstanceOf(SafeZipError);
        expect((err as SafeZipError).code).toBe('UNSAFE_ENTRY_PATH');
      }
    }

    // Duplicate entry
    const dupZip = buildSyntheticZip([
      { name: 'dup.srt', content: SRT_A },
      { name: 'DUP.SRT', content: SRT_A },
    ]);
    try {
      extractSubtitlesFromZip(dupZip);
      expect.unreachable('Expected DUPLICATE_ENTRY');
    } catch (err) {
      expect((err as SafeZipError).code).toBe('DUPLICATE_ENTRY');
    }

    // Invalid CRC
    const badCrcZip = buildSyntheticZip([{ name: 'badcrc.srt', content: SRT_A, overrideCrc: 0xdeadbeef }]);
    try {
      extractSubtitlesFromZip(badCrcZip);
      expect.unreachable('Expected CRC_MISMATCH');
    } catch (err) {
      expect((err as SafeZipError).code).toBe('CRC_MISMATCH');
    }

    // Inconsistent metadata (local vs CD uncompressed size)
    const badMetaZip = buildSyntheticZip([
      { name: 'meta.srt', content: SRT_A, overrideLocalUncompressedSize: SRT_A.length + 10 },
    ]);
    try {
      extractSubtitlesFromZip(badMetaZip);
      expect.unreachable('Expected SIZE_MISMATCH');
    } catch (err) {
      expect((err as SafeZipError).code).toBe('SIZE_MISMATCH');
    }

    // Truncated ZIP
    const validZip = buildSyntheticZip([{ name: 'ok.srt', content: SRT_A }]);
    const truncated = validZip.subarray(0, Math.floor(validZip.byteLength / 2));
    try {
      extractSubtitlesFromZip(truncated);
      expect.unreachable('Expected INVALID_ZIP_STRUCTURE');
    } catch (err) {
      expect((err as SafeZipError).code).toBe('INVALID_ZIP_STRUCTURE');
    }
  });
});
