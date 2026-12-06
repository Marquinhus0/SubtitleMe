export type ReleaseSourceFamily = 'bluray' | 'web' | 'hdtv' | 'dvd' | 'cam_screener';
export type ReleaseDistributionFormat =
  | 'bluray'
  | 'bdrip'
  | 'web-dl'
  | 'webrip'
  | 'hdtv'
  | 'dvdrip'
  | 'cam_screener';
export type ReleaseResolution = '480p' | '720p' | '1080p' | '1440p' | '2160p';
export type ReleasePlatform = 'amzn' | 'nf' | 'dsnp' | 'hmax' | 'atvp' | 'pcok' | 'hulu' | 'cr';

export interface ReleaseAttributes {
  readonly quality: 'low_quality' | 'standard' | null;
  readonly sourceFamily: ReleaseSourceFamily | null;
  readonly distributionFormat: ReleaseDistributionFormat | null;
  readonly resolution: ReleaseResolution | null;
  readonly editions: readonly string[];
  readonly platform: ReleasePlatform | null;
  readonly releaseGroup: string | null;
}

export interface ReleaseScoreFactor {
  readonly signal: string;
  readonly strength: 'strong' | 'weak' | 'penalty';
  readonly delta: number;
  readonly detail: string;
}

export interface ReleaseSimilarityExplanation {
  readonly score: number;
  readonly factors: readonly ReleaseScoreFactor[];
  readonly videoAttributes: ReleaseAttributes | null;
  readonly candidateAttributes: ReleaseAttributes;
}

const LOW_QUALITY_TOKENS = new Set([
  'cam',
  'hdcam',
  'camrip',
  'hdts',
  'ts',
  'telesync',
  'telecine',
  'tc',
  'screener',
  'scr',
  'dvdscr',
  'workprint',
]);

/**
 * Technical/codec/distribution/language tokens that must NEVER be misclassified as a release group.
 */
export const GENERIC_GROUP_TOKENS: ReadonlySet<string> = new Set([
  // Codecs & bit depth
  'x264',
  'x265',
  'h264',
  'h265',
  'hevc',
  'avc',
  'xvid',
  'divx',
  'av1',
  'vp9',
  '10bit',
  '8bit',
  // Resolutions & dynamic range
  '480p',
  '720p',
  '1080p',
  '1440p',
  '2160p',
  '4k',
  'uhd',
  'hdr',
  'hdr10',
  'hdr10plus',
  'dovi',
  'dv',
  'sdr',
  // Distribution / source formats
  'web',
  'dl',
  'webdl',
  'webrip',
  'bluray',
  'bdrip',
  'brrip',
  'bdremux',
  'remux',
  'hdtv',
  'pdtv',
  'dsr',
  'tvrip',
  'dvdrip',
  'dvd',
  'hdrip',
  'cam',
  'hdcam',
  'ts',
  'hdts',
  'tc',
  'scr',
  'dvdscr',
  'screener',
  'rip',
  // Audio
  'aac',
  'ac3',
  'eac3',
  'ddp',
  'ddp5',
  'dd5',
  'dts',
  'dtshd',
  'truehd',
  'atmos',
  'flac',
  'mp3',
  '2ch',
  '6ch',
  // Platforms
  'amzn',
  'amazon',
  'nf',
  'netflix',
  'dsnp',
  'atvp',
  'hmax',
  'pcok',
  'hulu',
  // Editions
  'extended',
  'unrated',
  'directors',
  'director',
  'cut',
  'remastered',
  'theatrical',
  'imax',
  'proper',
  'repack',
  // Languages / subtitle tags
  'dual',
  'dublado',
  'multi',
  'eng',
  'en',
  'por',
  'pob',
  'pt',
  'br',
  'spa',
  'es',
  'fre',
  'fr',
  'ger',
  'de',
  'hi',
  'sdh',
  'forced',
  'cc',
  'srt',
  'vtt',
  'ass',
  'ssa',
  'sub',
  'mkv',
  'mp4',
  'avi',
]);

/**
 * Well-known scene/P2P release groups recognized by exact token boundary even when
 * separated by dots/spaces instead of a trailing hyphen.
 */
export const KNOWN_GROUPS: ReadonlySet<string> = new Set([
  'yify',
  'yts',
  'rarbg',
  'psa',
  'flux',
  'ntb',
  'sparks',
  'evo',
  'galaxyrg',
  'ethel',
  'amiable',
  'geckos',
  'ctrlhd',
  'drones',
  'ion10',
  'tigole',
  'qxr',
  'vyndros',
  'cmrg',
  'fgt',
  'framestor',
  'epsilon',
  'megusta',
  'mzabi',
  'playweb',
  'peculate',
  'tepes',
  'cakes',
  'syncopy',
  'successfulcrab',
]);

const MEDIA_EXT_RE = /\.(srt|vtt|ass|ssa|sub|mkv|mp4|avi|mov|wmv|flv|webm|m4v)$/i;

function stripExtensionsAndTrailingBracketTag(raw: string): string {
  return raw
    .trim()
    .replace(MEDIA_EXT_RE, '')
    .replace(/[-._\s]*\[[^\]]+\]$/, '')
    .trim();
}

function tokenizeRelease(raw: string | undefined): string[] {
  if (!raw) return [];
  const cleaned = raw
    .toLowerCase()
    .replace(MEDIA_EXT_RE, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  if (!cleaned) return [];
  return cleaned.split(/\s+/).filter((t) => t.length >= 2);
}

/**
 * Extracts a release group from a video or subtitle filename while filtering out
 * generic technical/codec/distribution tokens (`-DL`, `-x264`, `-1080p`, etc.).
 * Returns `null` when no reliable release group evidence exists.
 */
export function extractReleaseGroup(raw: string | undefined): string | null {
  if (!raw) return null;
  const cleaned = stripExtensionsAndTrailingBracketTag(raw);
  if (!cleaned) return null;

  // 1. Check trailing hyphenated release group (e.g. "-FLUX", "-NTb", "-SPARKS")
  const hyphenMatch = /-([a-zA-Z0-9]{2,16})$/.exec(cleaned);
  if (hyphenMatch?.[1]) {
    const candidate = hyphenMatch[1].toLowerCase();
    if (!GENERIC_GROUP_TOKENS.has(candidate) && !/^\d+$/.test(candidate)) {
      return candidate;
    }
  }

  // 2. Fallback: exact whole-token match against KNOWN_GROUPS (handles dot/space separators)
  const tokens = tokenizeRelease(cleaned);
  for (let i = tokens.length - 1; i >= 0; i -= 1) {
    const tok = tokens[i];
    if (tok && KNOWN_GROUPS.has(tok)) {
      return tok;
    }
  }

  return null;
}

function detectResolution(tokens: ReadonlySet<string>): ReleaseResolution | null {
  if (tokens.has('2160p') || tokens.has('4k') || tokens.has('uhd')) return '2160p';
  if (tokens.has('1440p')) return '1440p';
  if (tokens.has('1080p')) return '1080p';
  if (tokens.has('720p')) return '720p';
  if (tokens.has('480p')) return '480p';
  return null;
}

function detectPlatform(tokens: ReadonlySet<string>): ReleasePlatform | null {
  if (tokens.has('amzn') || tokens.has('amazon')) return 'amzn';
  if (tokens.has('nf') || tokens.has('netflix')) return 'nf';
  if (tokens.has('dsnp')) return 'dsnp';
  if (tokens.has('hmax')) return 'hmax';
  if (tokens.has('atvp')) return 'atvp';
  if (tokens.has('pcok')) return 'pcok';
  if (tokens.has('hulu')) return 'hulu';
  if (tokens.has('cr')) return 'cr';
  return null;
}

function detectEditions(tokens: ReadonlySet<string>, rawLower: string): string[] {
  const editions: string[] = [];
  if (tokens.has('extended')) editions.push('extended');
  if (
    tokens.has('directors') ||
    /\bdirector'?s[\s._-]*cut\b/i.test(rawLower)
  ) {
    editions.push('directors_cut');
  }
  if (tokens.has('remastered')) editions.push('remastered');
  if (tokens.has('unrated')) editions.push('unrated');
  if (tokens.has('theatrical')) editions.push('theatrical');
  if (tokens.has('imax')) editions.push('imax');
  if (tokens.has('proper')) editions.push('proper');
  if (tokens.has('repack')) editions.push('repack');
  return editions;
}

function detectSource(
  tokens: ReadonlySet<string>,
  rawLower: string,
): {
  quality: 'low_quality' | 'standard' | null;
  sourceFamily: ReleaseSourceFamily | null;
  distributionFormat: ReleaseDistributionFormat | null;
} {
  // Check low-quality CAM/TS/SCREENER tokens by exact token boundary only
  for (const tok of LOW_QUALITY_TOKENS) {
    if (tokens.has(tok)) {
      return {
        quality: 'low_quality',
        sourceFamily: 'cam_screener',
        distributionFormat: 'cam_screener',
      };
    }
  }

  // WEB-DL / WEBRip / WEB
  if (/\bweb[-_.\s]?dl\b/i.test(rawLower) || tokens.has('webdl')) {
    return { quality: 'standard', sourceFamily: 'web', distributionFormat: 'web-dl' };
  }
  if (tokens.has('webrip') || tokens.has('web')) {
    return { quality: 'standard', sourceFamily: 'web', distributionFormat: 'webrip' };
  }

  // BluRay / BDRip / BRRip / Remux
  if (
    tokens.has('bluray') ||
    /\bblu[-_.\s]?ray\b/i.test(rawLower) ||
    tokens.has('bdremux') ||
    tokens.has('remux')
  ) {
    return { quality: 'standard', sourceFamily: 'bluray', distributionFormat: 'bluray' };
  }
  if (tokens.has('bdrip') || tokens.has('brrip')) {
    return { quality: 'standard', sourceFamily: 'bluray', distributionFormat: 'bdrip' };
  }

  // HDTV
  if (tokens.has('hdtv') || tokens.has('pdtv') || tokens.has('dsr') || tokens.has('tvrip')) {
    return { quality: 'standard', sourceFamily: 'hdtv', distributionFormat: 'hdtv' };
  }

  // DVDRip
  if (tokens.has('dvdrip') || tokens.has('dvd')) {
    return { quality: 'standard', sourceFamily: 'dvd', distributionFormat: 'dvdrip' };
  }

  return { quality: null, sourceFamily: null, distributionFormat: null };
}

/**
 * Extracts normalized, explainable release attributes from a filename/release string
 * using whole-token matching to prevent substring false positives.
 */
export function extractReleaseAttributes(
  raw: string | undefined,
  releaseFormat?: string,
): ReleaseAttributes {
  const combined = [raw ?? '', releaseFormat ?? ''].filter(Boolean).join(' ').trim();
  if (!combined) {
    return {
      quality: null,
      sourceFamily: null,
      distributionFormat: null,
      resolution: null,
      editions: [],
      platform: null,
      releaseGroup: null,
    };
  }

  const lower = combined.toLowerCase();
  const tokens = new Set(tokenizeRelease(combined));
  const src = detectSource(tokens, lower);

  return {
    quality: src.quality,
    sourceFamily: src.sourceFamily,
    distributionFormat: src.distributionFormat,
    resolution: detectResolution(tokens),
    editions: detectEditions(tokens, lower),
    platform: detectPlatform(tokens),
    releaseGroup: extractReleaseGroup(raw),
  };
}

/**
 * Computes an explainable release-alignment score (`-30` to `+80`) between an optional
 * video filename and a candidate subtitle release/filename.
 *
 * Key guarantees:
 * - Penalizes CAM/TS/SCREENER candidates (`-25`) even when `videoFilename` is absent
 *   (penalized, NOT rejected, so fallback remains possible when only CAM exists).
 * - Distinguishes absence of an attribute from an explicit mismatch.
 * - Never double-penalizes the same signal.
 * - Bounded to `[-30, +80]` so weak release signals never override a strong moviehash match.
 */
export function explainReleaseSimilarity(
  videoFilename: string | undefined,
  candidateRelease: string | undefined,
  releaseFormat?: string,
): ReleaseSimilarityExplanation {
  const candidateAttributes = extractReleaseAttributes(candidateRelease, releaseFormat);
  const videoAttributes = videoFilename ? extractReleaseAttributes(videoFilename) : null;
  const factors: ReleaseScoreFactor[] = [];
  let score = 0;

  if (!candidateRelease && !releaseFormat) {
    return { score: 0, factors, videoAttributes, candidateAttributes };
  }

  // 1. Low-quality CAM/TS/SCREENER penalty (applies even when videoFilename is absent!)
  const candidateIsLowQuality = candidateAttributes.quality === 'low_quality';
  const videoIsLowQuality = videoAttributes?.quality === 'low_quality';
  if (candidateIsLowQuality && !videoIsLowQuality) {
    score -= 25;
    factors.push({
      signal: 'low_quality_release',
      strength: 'penalty',
      delta: -25,
      detail: 'Candidate release is CAM/TS/SCREENER (penalized, not rejected).',
    });
  }

  if (!videoFilename || !videoAttributes) {
    return {
      score: Math.max(-30, Math.min(80, score)),
      factors,
      videoAttributes,
      candidateAttributes,
    };
  }

  const vTokens = new Set(tokenizeRelease(videoFilename));
  const cTokens = new Set(tokenizeRelease(candidateRelease));
  if (vTokens.size === 0 || cTokens.size === 0) {
    return {
      score: Math.max(-30, Math.min(80, score)),
      factors,
      videoAttributes,
      candidateAttributes,
    };
  }

  // 2. Source family match/mismatch (avoid double-penalizing if CAM penalty already applied)
  if (videoAttributes.sourceFamily && candidateAttributes.sourceFamily) {
    if (videoAttributes.sourceFamily === candidateAttributes.sourceFamily) {
      score += 30;
      factors.push({
        signal: 'source_family_match',
        strength: 'strong',
        delta: 30,
        detail: `Matching distribution source family (${videoAttributes.sourceFamily}).`,
      });
    } else if (!(candidateIsLowQuality && !videoIsLowQuality)) {
      score -= 20;
      factors.push({
        signal: 'source_family_mismatch',
        strength: 'penalty',
        delta: -20,
        detail: `Distribution source mismatch (${videoAttributes.sourceFamily} vs ${candidateAttributes.sourceFamily}).`,
      });
    }
  }

  // 3. Edition match/mismatch (Extended / Director's Cut / Unrated / Remastered)
  const vEds = new Set(videoAttributes.editions);
  const cEds = new Set(candidateAttributes.editions);
  const allEds = new Set([...vEds, ...cEds]);
  for (const ed of allEds) {
    const vHas = vEds.has(ed);
    const cHas = cEds.has(ed);
    if (vHas && cHas) {
      score += 25;
      factors.push({
        signal: `edition_match:${ed}`,
        strength: 'strong',
        delta: 25,
        detail: `Matching edition (${ed}).`,
      });
    } else if (ed !== 'theatrical') {
      // Theatrical is the unmarked default cut; only penalize explicit alternate cuts
      score -= 25;
      factors.push({
        signal: `edition_mismatch:${ed}`,
        strength: 'penalty',
        delta: -25,
        detail: `Edition mismatch (${ed}).`,
      });
    }
  }

  // 4. Streaming platform comparison (absence is NOT treated as incompatibility)
  if (videoAttributes.platform && candidateAttributes.platform) {
    if (videoAttributes.platform === candidateAttributes.platform) {
      score += 18;
      factors.push({
        signal: 'platform_match',
        strength: 'strong',
        delta: 18,
        detail: `Matching streaming platform (${videoAttributes.platform}).`,
      });
    } else {
      score -= 8;
      factors.push({
        signal: 'platform_mismatch',
        strength: 'penalty',
        delta: -8,
        detail: `Different streaming platforms (${videoAttributes.platform} vs ${candidateAttributes.platform}).`,
      });
    }
  }

  // 5. Release group comparison (filtered against GENERIC_GROUP_TOKENS)
  if (videoAttributes.releaseGroup && candidateAttributes.releaseGroup) {
    if (videoAttributes.releaseGroup === candidateAttributes.releaseGroup) {
      score += 25;
      factors.push({
        signal: 'release_group_match',
        strength: 'strong',
        delta: 25,
        detail: `Matching release group (${videoAttributes.releaseGroup}).`,
      });
    } else {
      score -= 4;
      factors.push({
        signal: 'release_group_mismatch',
        strength: 'weak',
        delta: -4,
        detail: `Different release groups (${videoAttributes.releaseGroup} vs ${candidateAttributes.releaseGroup}).`,
      });
    }
  }

  // 6. Resolution match (weak signal; 4K/UHD normalized to 2160p; mismatch is 0 penalty)
  if (
    videoAttributes.resolution &&
    candidateAttributes.resolution &&
    videoAttributes.resolution === candidateAttributes.resolution
  ) {
    score += 5;
    factors.push({
      signal: 'resolution_match',
      strength: 'weak',
      delta: 5,
      detail: `Matching resolution (${videoAttributes.resolution}).`,
    });
  }

  // 7. General token overlap (weak tie-breaker)
  let shared = 0;
  for (const tok of vTokens) {
    if (cTokens.has(tok)) shared += 1;
  }
  const overlapBonus = Math.min(shared * 2, 14);
  if (overlapBonus > 0) {
    score += overlapBonus;
    factors.push({
      signal: 'token_overlap',
      strength: 'weak',
      delta: overlapBonus,
      detail: `${shared} shared release token(s).`,
    });
  }

  return {
    score: Math.max(-30, Math.min(80, score)),
    factors,
    videoAttributes,
    candidateAttributes,
  };
}

/**
 * Computes a release-alignment score (`-30` to `+80`) between the playing video filename
 * and a candidate subtitle release/filename.
 */
export function computeReleaseSimilarity(
  videoFilename: string | undefined,
  candidateRelease: string | undefined,
  releaseFormat?: string,
): number {
  return explainReleaseSimilarity(videoFilename, candidateRelease, releaseFormat).score;
}
