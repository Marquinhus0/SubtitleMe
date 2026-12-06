import { inflateRawSync } from 'node:zlib';

export const MAX_ZIP_COMPRESSED_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_ZIP_UNCOMPRESSED_BYTES = 5 * 1024 * 1024; // 5 MB aggregated output
export const MAX_ZIP_ENTRIES = 100;
export const MAX_ZIP_COMPRESSION_RATIO = 100;
const RATIO_CHECK_MIN_UNCOMPRESSED_BYTES = 64 * 1024; // 64 KB threshold before ratio check

export const ALLOWED_ZIP_SUBTITLE_EXTENSIONS = ['.srt', '.vtt', '.ass', '.ssa'] as const;
export type AllowedZipSubtitleExtension = (typeof ALLOWED_ZIP_SUBTITLE_EXTENSIONS)[number];

export type SafeZipErrorCode =
  | 'ZIP_TOO_LARGE'
  | 'INVALID_ZIP_STRUCTURE'
  | 'TOO_MANY_ENTRIES'
  | 'UNSAFE_ENTRY_PATH'
  | 'DUPLICATE_ENTRY'
  | 'UNSUPPORTED_COMPRESSION'
  | 'ZIP_BOMB_DETECTED'
  | 'SIZE_MISMATCH'
  | 'CRC_MISMATCH'
  | 'CORRUPT_ENTRY';

export class SafeZipError extends Error {
  public readonly code: SafeZipErrorCode;

  public constructor(code: SafeZipErrorCode, message: string) {
    super(message);
    this.name = 'SafeZipError';
    this.code = code;
  }
}

export interface SafeZipExtractorOptions {
  /** Maximum accepted compressed ZIP bytes (capped at MAX_ZIP_COMPRESSED_BYTES). */
  maxCompressedBytes?: number;
  /** Maximum aggregated uncompressed bytes (capped at MAX_ZIP_UNCOMPRESSED_BYTES). */
  maxUncompressedBytes?: number;
  /** Maximum ZIP entries inspected (capped at MAX_ZIP_ENTRIES). */
  maxEntries?: number;
  /** Maximum allowed compression ratio above 64 KB (capped at MAX_ZIP_COMPRESSION_RATIO). */
  maxCompressionRatio?: number;
}

export interface ExtractedZipSubtitleEntry {
  /** Sanitized original basename (never a filesystem path). */
  readonly originalName: string;
  readonly extension: AllowedZipSubtitleExtension;
  readonly size: number;
  readonly bytes: Uint8Array;
  readonly season?: number;
  readonly episode?: number;
  readonly releaseName: string;
}

export interface SafeZipExtractionResult {
  readonly entries: readonly ExtractedZipSubtitleEntry[];
  readonly totalUncompressedBytes: number;
  readonly skippedDisallowedCount: number;
  readonly skippedEmptyCount: number;
  readonly skippedDirectoryCount: number;
}

// Standard IEEE 802.3 CRC-32 lookup table (unsigned 32-bit)
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function computeCrc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.byteLength; i += 1) {
    const b = bytes[i] ?? 0;
    crc = (CRC32_TABLE[(crc ^ b) & 0xff] ?? 0) ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

const EOCD_SIG = 0x06054b50;
const CD_HEADER_SIG = 0x02014b50;
const LOCAL_HEADER_SIG = 0x04034b50;

const SXXEXX_RE = /(?:^|[^a-z0-9])s(\d{1,2})[._\-\s]*e(\d{1,3})(?:[^0-9]|$)/i;
const SXEXX_RE = /(?:^|[^a-z0-9])(\d{1,2})x(\d{1,3})(?:[^0-9]|$)/i;

function parseEpisodeCoordinates(filename: string): { season?: number; episode?: number } {
  const m1 = SXXEXX_RE.exec(filename);
  if (m1?.[1] && m1[2]) {
    const s = Number(m1[1]);
    const e = Number(m1[2]);
    if (Number.isInteger(s) && s > 0 && Number.isInteger(e) && e > 0) {
      return { season: s, episode: e };
    }
  }
  const m2 = SXEXX_RE.exec(filename);
  if (m2?.[1] && m2[2]) {
    const s = Number(m2[1]);
    const e = Number(m2[2]);
    if (Number.isInteger(s) && s > 0 && Number.isInteger(e) && e > 0) {
      return { season: s, episode: e };
    }
  }
  return {};
}

function validateAndSanitizeEntryPath(rawPath: string): {
  normalizedPath: string;
  baseName: string;
  isDirectory: boolean;
  isMacOsMetadata: boolean;
} {
  if (!rawPath || rawPath.length === 0) {
    throw new SafeZipError('UNSAFE_ENTRY_PATH', 'ZIP entry has an empty filename.');
  }

  // Reject null bytes and ASCII control characters
  for (let i = 0; i < rawPath.length; i += 1) {
    const code = rawPath.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) {
      throw new SafeZipError('UNSAFE_ENTRY_PATH', 'ZIP entry filename contains control characters.');
    }
  }

  // Reject Windows drive prefixes (e.g. C:\, C:file, C:/) and UNC paths (\\server\share)
  if (/^[a-zA-Z]:/.test(rawPath) || rawPath.startsWith('\\\\') || rawPath.startsWith('//')) {
    throw new SafeZipError('UNSAFE_ENTRY_PATH', 'ZIP entry contains a Windows drive or UNC path.');
  }

  // Reject absolute paths (POSIX or Windows root backslash)
  if (rawPath.startsWith('/') || rawPath.startsWith('\\')) {
    throw new SafeZipError('UNSAFE_ENTRY_PATH', 'ZIP entry contains an absolute path.');
  }

  const unified = rawPath.replace(/\\/g, '/');
  const isDirectory = unified.endsWith('/');
  const trimmed = isDirectory ? unified.replace(/\/+$/, '') : unified;

  const segments = trimmed.split('/');
  for (const seg of segments) {
    if (seg === '..' || seg === '.') {
      throw new SafeZipError('UNSAFE_ENTRY_PATH', 'ZIP entry contains path traversal segments.');
    }
    if (!isDirectory && seg.length === 0) {
      throw new SafeZipError('UNSAFE_ENTRY_PATH', 'ZIP entry contains empty path segments.');
    }
  }

  const isMacOsMetadata =
    segments[0] === '__MACOSX' || (segments[segments.length - 1]?.startsWith('._') ?? false);
  const baseName = segments[segments.length - 1] ?? '';

  return {
    normalizedPath: unified.toLowerCase(),
    baseName,
    isDirectory,
    isMacOsMetadata,
  };
}

function getAllowedExtension(baseName: string): AllowedZipSubtitleExtension | null {
  const lower = baseName.toLowerCase();
  for (const ext of ALLOWED_ZIP_SUBTITLE_EXTENSIONS) {
    if (lower.endsWith(ext)) {
      return ext;
    }
  }
  return null;
}

export function isZipMagicBytes(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    (bytes[2] === 0x03 || bytes[2] === 0x05) &&
    (bytes[3] === 0x04 || bytes[3] === 0x06)
  );
}

/**
 * Extracts subtitle files from a ZIP archive strictly in memory with defenses against
 * ZIP bombs, excessive compression ratios, entry flooding, path traversal, Windows/absolute
 * paths, duplicate entries, CRC mismatches, and inconsistent metadata.
 *
 * Never touches the filesystem. Never allows remote metadata to raise safety limits.
 */
export function extractSubtitlesFromZip(
  zipBytes: Uint8Array,
  options: SafeZipExtractorOptions = {},
): SafeZipExtractionResult {
  // Never allow caller/remote parameters to exceed hardcoded hard ceilings
  const maxCompressedBytes = Math.min(
    options.maxCompressedBytes ?? MAX_ZIP_COMPRESSED_BYTES,
    MAX_ZIP_COMPRESSED_BYTES,
  );
  const maxUncompressedBytes = Math.min(
    options.maxUncompressedBytes ?? MAX_ZIP_UNCOMPRESSED_BYTES,
    MAX_ZIP_UNCOMPRESSED_BYTES,
  );
  const maxEntries = Math.min(options.maxEntries ?? MAX_ZIP_ENTRIES, MAX_ZIP_ENTRIES);
  const maxCompressionRatio = Math.min(
    options.maxCompressionRatio ?? MAX_ZIP_COMPRESSION_RATIO,
    MAX_ZIP_COMPRESSION_RATIO,
  );

  if (zipBytes.byteLength > maxCompressedBytes) {
    throw new SafeZipError(
      'ZIP_TOO_LARGE',
      `Compressed ZIP (${zipBytes.byteLength} bytes) exceeds limit (${maxCompressedBytes} bytes).`,
    );
  }

  if (zipBytes.byteLength < 22 || !isZipMagicBytes(zipBytes)) {
    throw new SafeZipError('INVALID_ZIP_STRUCTURE', 'Input is not a valid ZIP archive.');
  }

  const buf = Buffer.from(zipBytes.buffer, zipBytes.byteOffset, zipBytes.byteLength);

  // Locate End of Central Directory (EOCD)
  let eocdOffset = -1;
  const minScan = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= minScan; i -= 1) {
    if (buf.readUInt32LE(i) === EOCD_SIG) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new SafeZipError('INVALID_ZIP_STRUCTURE', 'Missing ZIP End of Central Directory record.');
  }

  const diskNumber = buf.readUInt16LE(eocdOffset + 4);
  const cdDisk = buf.readUInt16LE(eocdOffset + 6);
  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdSize = buf.readUInt32LE(eocdOffset + 12);
  const cdOffsetStart = buf.readUInt32LE(eocdOffset + 16);

  if (diskNumber !== 0 || cdDisk !== 0) {
    throw new SafeZipError('INVALID_ZIP_STRUCTURE', 'Multi-disk ZIP archives are not supported.');
  }
  if (totalEntries > maxEntries) {
    throw new SafeZipError(
      'TOO_MANY_ENTRIES',
      `ZIP contains ${totalEntries} entries, exceeding maximum of ${maxEntries}.`,
    );
  }
  if (cdOffsetStart + cdSize > eocdOffset) {
    throw new SafeZipError('INVALID_ZIP_STRUCTURE', 'ZIP Central Directory bounds are truncated or invalid.');
  }

  const seenPaths = new Set<string>();
  const entries: ExtractedZipSubtitleEntry[] = [];
  let totalUncompressedBytes = 0;
  let skippedDisallowedCount = 0;
  let skippedEmptyCount = 0;
  let skippedDirectoryCount = 0;

  let cdOffset = cdOffsetStart;
  for (let idx = 0; idx < totalEntries; idx += 1) {
    if (cdOffset + 46 > cdOffsetStart + cdSize) {
      throw new SafeZipError('INVALID_ZIP_STRUCTURE', 'Truncated ZIP Central Directory entry.');
    }
    if (buf.readUInt32LE(cdOffset) !== CD_HEADER_SIG) {
      throw new SafeZipError('INVALID_ZIP_STRUCTURE', 'Invalid ZIP Central Directory header signature.');
    }

    const versionMadeBy = buf.readUInt16LE(cdOffset + 4);
    const generalPurposeFlags = buf.readUInt16LE(cdOffset + 8);
    const compressionMethod = buf.readUInt16LE(cdOffset + 10);
    const expectedCrc = buf.readUInt32LE(cdOffset + 16);
    const compressedSize = buf.readUInt32LE(cdOffset + 20);
    const declaredUncompressedSize = buf.readUInt32LE(cdOffset + 24);
    const fileNameLen = buf.readUInt16LE(cdOffset + 28);
    const extraLen = buf.readUInt16LE(cdOffset + 30);
    const commentLen = buf.readUInt16LE(cdOffset + 32);
    const externalAttr = buf.readUInt32LE(cdOffset + 38);
    const localHeaderOffset = buf.readUInt32LE(cdOffset + 42);

    if (cdOffset + 46 + fileNameLen + extraLen + commentLen > cdOffsetStart + cdSize) {
      throw new SafeZipError('INVALID_ZIP_STRUCTURE', 'ZIP Central Directory entry extends past bounds.');
    }

    const rawName = buf.subarray(cdOffset + 46, cdOffset + 46 + fileNameLen).toString('utf-8');
    cdOffset += 46 + fileNameLen + extraLen + commentLen;

    // Reject encrypted entries
    if ((generalPurposeFlags & 0x0001) !== 0) {
      throw new SafeZipError('INVALID_ZIP_STRUCTURE', 'Encrypted ZIP entries are not supported.');
    }

    // Reject ZIP64 sentinel sizes (>4GB) immediately
    if (compressedSize === 0xffffffff || declaredUncompressedSize === 0xffffffff) {
      throw new SafeZipError('ZIP_BOMB_DETECTED', 'ZIP64 oversized entry rejected.');
    }

    // Check Unix special file types (symlinks, FIFOs, devices, sockets) when Unix attrs are set
    const creatorOs = versionMadeBy >>> 8;
    const unixMode = (externalAttr >>> 16) & 0o170000;
    if (creatorOs === 3 && unixMode !== 0 && unixMode !== 0o100000 && unixMode !== 0o040000) {
      throw new SafeZipError('UNSAFE_ENTRY_PATH', 'ZIP contains unsupported special file entry (e.g. symlink).');
    }

    const pathInfo = validateAndSanitizeEntryPath(rawName);
    if (pathInfo.isMacOsMetadata) {
      continue;
    }

    const isDosDir = (externalAttr & 0x10) !== 0;
    if (pathInfo.isDirectory || isDosDir || unixMode === 0o040000) {
      skippedDirectoryCount += 1;
      continue;
    }

    if (seenPaths.has(pathInfo.normalizedPath)) {
      throw new SafeZipError('DUPLICATE_ENTRY', `Duplicate ZIP entry detected: ${pathInfo.baseName}`);
    }
    seenPaths.add(pathInfo.normalizedPath);

    const ext = getAllowedExtension(pathInfo.baseName);
    if (!ext) {
      skippedDisallowedCount += 1;
      continue;
    }

    if (compressionMethod !== 0 && compressionMethod !== 8) {
      throw new SafeZipError(
        'UNSUPPORTED_COMPRESSION',
        `Unsupported ZIP compression method: ${compressionMethod}.`,
      );
    }

    // Pre-decompression ZIP bomb & ratio checks
    const remainingBudget = maxUncompressedBytes - totalUncompressedBytes;
    if (declaredUncompressedSize > remainingBudget) {
      throw new SafeZipError(
        'ZIP_BOMB_DETECTED',
        `Declared uncompressed size (${declaredUncompressedSize}) exceeds remaining budget (${remainingBudget}).`,
      );
    }
    if (
      declaredUncompressedSize > RATIO_CHECK_MIN_UNCOMPRESSED_BYTES &&
      (compressedSize === 0 || declaredUncompressedSize / compressedSize > maxCompressionRatio)
    ) {
      throw new SafeZipError(
        'ZIP_BOMB_DETECTED',
        `Excessive ZIP compression ratio detected for ${pathInfo.baseName}.`,
      );
    }

    // Validate local file header
    if (localHeaderOffset + 30 > cdOffsetStart) {
      throw new SafeZipError('INVALID_ZIP_STRUCTURE', 'ZIP local header offset out of bounds.');
    }
    if (buf.readUInt32LE(localHeaderOffset) !== LOCAL_HEADER_SIG) {
      throw new SafeZipError('INVALID_ZIP_STRUCTURE', 'Invalid ZIP local file header signature.');
    }

    const localFlags = buf.readUInt16LE(localHeaderOffset + 6);
    const localMethod = buf.readUInt16LE(localHeaderOffset + 8);
    const localCrc = buf.readUInt32LE(localHeaderOffset + 14);
    const localCompressedSize = buf.readUInt32LE(localHeaderOffset + 18);
    const localUncompressedSize = buf.readUInt32LE(localHeaderOffset + 22);
    const localNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buf.readUInt16LE(localHeaderOffset + 28);

    if (localMethod !== compressionMethod) {
      throw new SafeZipError('INVALID_ZIP_STRUCTURE', 'Mismatched compression method between CD and local header.');
    }

    // When bit 3 (data descriptor) is not set, local header sizes/CRC must match CD
    const hasDataDescriptor = (localFlags & 0x0008) !== 0;
    if (!hasDataDescriptor) {
      if (
        localCompressedSize !== compressedSize ||
        localUncompressedSize !== declaredUncompressedSize ||
        localCrc !== expectedCrc
      ) {
        throw new SafeZipError(
          'SIZE_MISMATCH',
          'Inconsistent ZIP metadata between Central Directory and local header.',
        );
      }
    }

    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > cdOffsetStart || dataEnd < dataStart) {
      throw new SafeZipError('INVALID_ZIP_STRUCTURE', 'ZIP entry data extends past Central Directory.');
    }

    const rawData = buf.subarray(dataStart, dataEnd);
    let decompressed: Buffer;

    if (compressionMethod === 0) {
      if (compressedSize !== declaredUncompressedSize) {
        throw new SafeZipError('SIZE_MISMATCH', 'Stored ZIP entry compressed/uncompressed sizes differ.');
      }
      decompressed = Buffer.from(rawData);
    } else {
      try {
        decompressed = inflateRawSync(rawData, { maxOutputLength: remainingBudget });
      } catch (err) {
        const code = (err as NodeJS.ErrnoException | undefined)?.code;
        if (code === 'ERR_BUFFER_TOO_LARGE' || err instanceof RangeError) {
          throw new SafeZipError(
            'ZIP_BOMB_DETECTED',
            `Decompressed ZIP output exceeded aggregate limit of ${maxUncompressedBytes} bytes.`,
          );
        }
        throw new SafeZipError('CORRUPT_ENTRY', `Failed to inflate ZIP entry ${pathInfo.baseName}.`);
      }
    }

    // Post-decompression size, ratio, and CRC-32 validation
    if (decompressed.byteLength !== declaredUncompressedSize) {
      throw new SafeZipError(
        'SIZE_MISMATCH',
        `Decompressed size (${decompressed.byteLength}) does not match declared size (${declaredUncompressedSize}).`,
      );
    }
    if (totalUncompressedBytes + decompressed.byteLength > maxUncompressedBytes) {
      throw new SafeZipError(
        'ZIP_BOMB_DETECTED',
        `Aggregate uncompressed ZIP output exceeded ${maxUncompressedBytes} bytes.`,
      );
    }
    if (
      decompressed.byteLength > RATIO_CHECK_MIN_UNCOMPRESSED_BYTES &&
      (compressedSize === 0 || decompressed.byteLength / compressedSize > maxCompressionRatio)
    ) {
      throw new SafeZipError(
        'ZIP_BOMB_DETECTED',
        `Actual compression ratio exceeded limit for ${pathInfo.baseName}.`,
      );
    }

    const actualCrc = computeCrc32(decompressed);
    if (actualCrc !== expectedCrc) {
      throw new SafeZipError(
        'CRC_MISMATCH',
        `CRC-32 integrity check failed for ZIP entry ${pathInfo.baseName}.`,
      );
    }

    totalUncompressedBytes += decompressed.byteLength;

    if (decompressed.byteLength === 0) {
      skippedEmptyCount += 1;
      continue;
    }

    const releaseName = pathInfo.baseName.slice(0, -ext.length);
    const coords = parseEpisodeCoordinates(pathInfo.baseName);

    entries.push({
      originalName: pathInfo.baseName,
      extension: ext,
      size: decompressed.byteLength,
      bytes: new Uint8Array(decompressed),
      ...(coords.season !== undefined ? { season: coords.season } : {}),
      ...(coords.episode !== undefined ? { episode: coords.episode } : {}),
      releaseName,
    });
  }

  return {
    entries,
    totalUncompressedBytes,
    skippedDisallowedCount,
    skippedEmptyCount,
    skippedDirectoryCount,
  };
}
