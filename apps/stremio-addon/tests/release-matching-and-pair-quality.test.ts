import type { SubtitleCue } from '@subtitleme/shared-types';
import { describe, expect, it } from 'vitest';
import {
  GENERIC_GROUP_TOKENS,
  JOINT_HASH_COMPATIBILITY_BONUS,
  KNOWN_GROUPS,
  SOFT_HI_TIEBREAKER_PENALTY,
  SubtitleFileService,
  alignSecondaryCuesToPrimary,
  computeReleaseSimilarity,
  evaluateBilingualPairQuality,
  explainCandidateScore,
  explainReleaseSimilarity,
  extractReleaseAttributes,
  extractReleaseGroup,
  matchBilingualPair,
  parseStremioContentId,
  selectBestCandidate,
  selectRankedCandidatePairs,
  type SubtitleDiscoveryCandidate,
} from '../src/index';

function mustIdentity(input: Parameters<typeof parseStremioContentId>[0]) {
  const id = parseStremioContentId(input);
  if (!id) throw new Error(`Invalid identity: ${input.id}`);
  return id;
}

function makeCandidate(
  overrides: Partial<SubtitleDiscoveryCandidate> & {
    candidateId: string;
    language: string;
    contentId: string;
  },
): SubtitleDiscoveryCandidate {
  return {
    providerName: 'opensubtitles-rest-v1-discovery',
    origin: 'external',
    format: 'srt',
    mediaType: 'movie',
    confidence: 'high',
    matchReason: 'test',
    metadata: {},
    async loadAsset() {
      return {
        sourceId: overrides.candidateId,
        language: overrides.language,
        format: 'srt',
        content: '1\n00:00:01,000 --> 00:00:03,000\nHello\n',
      };
    },
    ...overrides,
  };
}

function makeSyntheticCues(count: number, stepMs = 4000, offsetMs = 0): SubtitleCue[] {
  const cues: SubtitleCue[] = [];
  for (let i = 0; i < count; i += 1) {
    const start = Math.max(0, 1000 + i * stepMs + offsetMs);
    cues.push({
      id: String(i + 1),
      start,
      end: start + 2200,
      text: `Line ${i + 1}`,
    });
  }
  return cues;
}

describe('Sprint 30.3 — Release Matching, Explainable Scoring & Bilingual Pair Quality', () => {
  describe('6.1. Release matching: CAM/SCREENER, release groups, attributes, and substring safety', () => {
    it('penalizes CAM, HDCAM, HDTS, SCREENER, and DVDSCR even without videoFilename (penalized, not rejected)', () => {
      for (const lowQual of [
        'Movie.2025.CAM.srt',
        'Movie.2025.HDCAM.x264.srt',
        'Movie.2025.HDTS.1080p.srt',
        'Movie.2025.SCREENER.srt',
        'Movie.2025.DVDSCR.XviD.srt',
      ]) {
        const exp = explainReleaseSimilarity(undefined, lowQual);
        expect(exp.score).toBe(-25);
        expect(exp.candidateAttributes.quality).toBe('low_quality');
        expect(exp.factors.some((f) => f.signal === 'low_quality_release')).toBe(true);
      }

      // With a standard WEB-DL videoFilename, CAM is penalized once (-25), not double-penalized
      const camVsWeb = explainReleaseSimilarity(
        'Movie.2025.1080p.WEB-DL-FLUX.mkv',
        'Movie.2025.HDCAM.srt',
      );
      expect(camVsWeb.factors.filter((f) => f.delta < 0)).toHaveLength(1);
      expect(camVsWeb.score).toBeLessThan(0);

      // When BOTH video and candidate are CAM, do NOT penalize CAM against CAM
      const camVsCam = explainReleaseSimilarity('Movie.2025.CAM.mkv', 'Movie.2025.CAM.srt');
      expect(camVsCam.factors.some((f) => f.signal === 'low_quality_release')).toBe(false);
      expect(camVsCam.score).toBeGreaterThan(0);
    });

    it('extracts known release groups and rejects generic/technical tokens (-DL, -x264, -1080p, etc.)', () => {
      expect(GENERIC_GROUP_TOKENS.has('dl')).toBe(true);
      expect(GENERIC_GROUP_TOKENS.has('x264')).toBe(true);
      expect(KNOWN_GROUPS.has('flux')).toBe(true);
      expect(KNOWN_GROUPS.has('yts')).toBe(true);

      // Valid release groups (hyphenated and dot/space separated known groups)
      expect(extractReleaseGroup('Show.S01E01.1080p.WEB-DL-FLUX.mkv')).toBe('flux');
      expect(extractReleaseGroup('Show.S01E01.1080p.AMZN.WEB-DL-NTb[eztv].srt')).toBe('ntb');
      expect(extractReleaseGroup('Movie.2024.1080p.BluRay.YIFY.srt')).toBe('yify');
      expect(extractReleaseGroup('Movie 2024 1080p BluRay RARBG.srt')).toBe('rarbg');

      // Generic / codec / distribution tokens must NOT become groups
      expect(extractReleaseGroup('Movie.2024.1080p.WEB-DL.mkv')).toBeNull();
      expect(extractReleaseGroup('Movie.2024.1080p.BluRay-x264.srt')).toBeNull();
      expect(extractReleaseGroup('Movie.2024.WEB-1080p.srt')).toBeNull();
      expect(extractReleaseGroup('Movie.2024.srt')).toBeNull();
      expect(extractReleaseGroup('')).toBeNull();
      expect(extractReleaseGroup(undefined)).toBeNull();
    });

    it('extracts normalized resolution, distribution format, edition, and platform without substring false positives', () => {
      const attrs1 = extractReleaseAttributes(
        'Movie.2024.Extended.2160p.AMZN.WEB-DL.DDP5.1-FLUX.mkv',
      );
      expect(attrs1).toMatchObject({
        sourceFamily: 'web',
        distributionFormat: 'web-dl',
        resolution: '2160p',
        editions: ['extended'],
        platform: 'amzn',
        releaseGroup: 'flux',
      });

      // 4K normalizes to 2160p; Director's Cut normalizes to directors_cut
      const attrs4k = extractReleaseAttributes("Movie.2024.Director's.Cut.4K.BluRay.YTS.srt");
      expect(attrs4k).toMatchObject({
        sourceFamily: 'bluray',
        distributionFormat: 'bluray',
        resolution: '2160p',
        editions: ['directors_cut'],
        releaseGroup: 'yts',
      });

      const attrsNf = extractReleaseAttributes('Show_S01E02_1080p_NF_WEBRip.srt');
      expect(attrsNf).toMatchObject({
        sourceFamily: 'web',
        distributionFormat: 'webrip',
        resolution: '1080p',
        platform: 'nf',
      });

      const attrsDsnp = extractReleaseAttributes('Show S01E02 1440p DSNP WEB-DL.srt');
      expect(attrsDsnp).toMatchObject({
        sourceFamily: 'web',
        resolution: '1440p',
        platform: 'dsnp',
      });

      // Substring false-positive protection:
      // "Camera" must NOT trigger CAM; "Cats" must NOT trigger TS; "Info" must NOT trigger NF; "Watch" must NOT trigger TC
      const safeTitle = extractReleaseAttributes('Camera.Cats.Info.Watch.2024.1080p.WEB-DL.srt');
      expect(safeTitle.quality).toBe('standard');
      expect(safeTitle.sourceFamily).toBe('web');
      expect(safeTitle.platform).toBeNull();
    });
  });

  describe('6.2. Explainable candidate scoring & strong hash dominance', () => {
    it('ensures strong moviehash match is NEVER overridden by weak release differences and produces explainable breakdowns', () => {
      const movieId = mustIdentity({
        type: 'movie',
        id: 'tt0133093',
        extra: {
          videoHash: '0123456789abcdef',
          filename: 'The.Matrix.1999.1080p.AMZN.WEB-DL-FLUX.mkv',
        },
      });

      const hashMatched = makeCandidate({
        candidateId: 'hash-sub',
        language: 'en',
        contentId: 'tt0133093',
        confidence: 'exact',
        metadata: {
          moviehashMatch: true,
          releaseName: 'The.Matrix.1999.720p.NF.WEBRip-NTb.srt',
          releaseScore: computeReleaseSimilarity(
            movieId.filename,
            'The.Matrix.1999.720p.NF.WEBRip-NTb.srt',
          ),
        },
      });

      const releaseOnly = makeCandidate({
        candidateId: 'release-only',
        language: 'en',
        contentId: 'tt0133093',
        confidence: 'high',
        metadata: {
          moviehashMatch: false,
          releaseName: 'The.Matrix.1999.1080p.AMZN.WEB-DL-FLUX.srt',
          releaseScore: computeReleaseSimilarity(
            movieId.filename,
            'The.Matrix.1999.1080p.AMZN.WEB-DL-FLUX.srt',
          ),
        },
      });

      const best = selectBestCandidate(movieId, 'en', [releaseOnly, hashMatched]);
      expect(best?.candidateId).toBe('hash-sub');

      const hashExp = explainCandidateScore(hashMatched);
      const relExp = explainCandidateScore(releaseOnly);
      expect(hashExp.total).toBeGreaterThan(relExp.total);
      expect(hashExp.components.hash).toBe(130);
      expect(hashExp.reasons.some((r) => r.includes('moviehash'))).toBe(true);
    });

    it('distinguishes absence of metadata from incompatibility and does not penalize resolution mismatch', () => {
      // Resolution difference (1080p vs 720p on same WEB-DL) has 0 penalty
      const diffRes = explainReleaseSimilarity(
        'Movie.2024.1080p.WEB-DL.mkv',
        'Movie.2024.720p.WEB-DL.srt',
      );
      expect(diffRes.factors.filter((f) => f.delta < 0)).toHaveLength(0);

      // Platform mismatch (AMZN vs NF) gets mild penalty (-8), while missing platform gets 0
      const diffPlat = explainReleaseSimilarity(
        'Movie.2024.1080p.AMZN.WEB-DL.mkv',
        'Movie.2024.1080p.NF.WEB-DL.srt',
      );
      const missingPlat = explainReleaseSimilarity(
        'Movie.2024.1080p.AMZN.WEB-DL.mkv',
        'Movie.2024.1080p.WEB-DL.srt',
      );
      expect(missingPlat.score).toBeGreaterThan(diffPlat.score);

      // Edition mismatch (Extended vs Theatrical) penalized
      const diffEd = explainReleaseSimilarity(
        'Movie.2024.Extended.1080p.BluRay.mkv',
        'Movie.2024.1080p.BluRay.srt',
      );
      expect(diffEd.factors.some((f) => f.signal === 'edition_mismatch:extended')).toBe(true);

      // Incomplete metadata falls back neutrally
      expect(computeReleaseSimilarity(undefined, undefined)).toBe(0);
      expect(computeReleaseSimilarity('Movie.mkv', 'SomeRelease')).toBe(0);
    });
  });

  describe('6.3. Bilingual pair quality: joint hash, soft non-HI, conservative post-parse validation, and sync preservation', () => {
    it('applies joint-hash bonus when both tracks match moviehash and soft non-HI preference without excluding HI', () => {
      const movieId = mustIdentity({ type: 'movie', id: 'tt0133093' });

      // 1. Soft non-HI preference: identical signals -> non-HI wins by 3 points
      const hiSub = makeCandidate({
        candidateId: 'en-hi',
        language: 'en',
        contentId: 'tt0133093',
        metadata: { releaseName: 'Movie.1080p.WEB-DL-FLUX', hearingImpaired: true },
      });
      const nonHiSub = makeCandidate({
        candidateId: 'en-clean',
        language: 'en',
        contentId: 'tt0133093',
        metadata: { releaseName: 'Movie.1080p.WEB-DL-FLUX', hearingImpaired: false },
      });
      expect(explainCandidateScore(hiSub).components.hearingImpaired).toBe(
        SOFT_HI_TIEBREAKER_PENALTY,
      );
      expect(selectBestCandidate(movieId, 'en', [hiSub, nonHiSub])?.candidateId).toBe('en-clean');

      // HI is NEVER excluded when it is the only or hash-matched candidate
      expect(selectBestCandidate(movieId, 'en', [hiSub])?.candidateId).toBe('en-hi');
      const hiWithHash = makeCandidate({
        candidateId: 'en-hi-hash',
        language: 'en',
        contentId: 'tt0133093',
        confidence: 'exact',
        metadata: { moviehashMatch: true, hearingImpaired: true },
      });
      expect(selectBestCandidate(movieId, 'en', [nonHiSub, hiWithHash])?.candidateId).toBe(
        'en-hi-hash',
      );

      // 2. Joint hash compatibility bonus in selectRankedCandidatePairs & matchBilingualPair
      const pHash = makeCandidate({
        candidateId: 'p-hash',
        language: 'en',
        contentId: 'tt0133093',
        confidence: 'exact',
        metadata: { moviehashMatch: true },
      });
      const sHash = makeCandidate({
        candidateId: 's-hash',
        language: 'pt-BR',
        contentId: 'tt0133093',
        confidence: 'exact',
        metadata: { moviehashMatch: true },
      });
      const sNoHash = makeCandidate({
        candidateId: 's-nohash',
        language: 'pt-BR',
        contentId: 'tt0133093',
        confidence: 'high',
        metadata: { moviehashMatch: false },
      });

      const pairs = selectRankedCandidatePairs([pHash], [sHash, sNoHash], 5);
      expect(pairs).toHaveLength(2);
      expect(pairs[0]?.secondary.candidateId).toBe('s-hash');
      expect(pairs[0]?.score).toBe(
        explainCandidateScore(pHash).total +
          explainCandidateScore(sHash).total +
          JOINT_HASH_COMPATIBILITY_BONUS,
      );

      const matched = matchBilingualPair(movieId, 'en', 'pt-BR', [pHash], [sNoHash, sHash]);
      expect(matched.status).toBe('matched');
      if (matched.status === 'matched') {
        expect(matched.secondary.candidateId).toBe('s-hash');
      }
    });

    it('validates post-parse pair quality conservatively (flags low overlap/truncation without penalizing short tracks or different pacing)', () => {
      // High temporal overlap long tracks -> good
      const enLong = makeSyntheticCues(60, 12_000, 0);
      const ptLongAligned = makeSyntheticCues(60, 12_000, 120);
      const goodReport = evaluateBilingualPairQuality(enLong, ptLongAligned);
      expect(goodReport.status).toBe('good');
      expect(goodReport.syncPercent).toBeGreaterThanOrEqual(90);

      // Valid pair with different pacing / different cue count (60 vs 40 overlapping cues) -> good
      const ptDifferentPacing = enLong.filter((_, idx) => idx % 3 !== 0);
      const pacingReport = evaluateBilingualPairQuality(enLong, ptDifferentPacing);
      expect(pacingReport.status).toBe('good');
      expect(pacingReport.syncPercent).toBeGreaterThanOrEqual(60);

      // Low temporal overlap (shifted by 6s into the silent gaps between 12s dialogue lines) -> suspect
      const ptDesynced = makeSyntheticCues(60, 12_000, 6_000);
      const suspectReport = evaluateBilingualPairQuality(enLong, ptDesynced);
      expect(suspectReport.status).toBe('suspect');
      expect(suspectReport.syncPercent).toBeLessThan(35);
      expect(suspectReport.reasons.length).toBeGreaterThan(0);

      // Extreme truncation (10 cues vs 100 cues spanning < 15% of timeline) -> suspect
      const fullMovie = makeSyntheticCues(100, 12_000, 0);
      const truncated = makeSyntheticCues(10, 12_000, 0);
      const truncatedReport = evaluateBilingualPairQuality(fullMovie, truncated);
      expect(truncatedReport.status).toBe('suspect');
      expect(truncatedReport.cueCountRatio).toBeLessThan(0.15);
      expect(truncatedReport.spanRatio).toBeLessThan(0.25);

      // Short tracks (e.g. 2-cue fixture) with overlap -> good (never falsely flagged!)
      const shortA = makeSyntheticCues(2, 4000, 0);
      const shortB = makeSyntheticCues(3, 4000, 100);
      expect(evaluateBilingualPairQuality(shortA, shortB).status).toBe('good');

      // Empty track -> invalid
      expect(evaluateBilingualPairQuality(shortA, []).status).toBe('invalid');

      // Verify existing auto-sync engine still aligns shifted tracks and yields 'good' pairQuality!
      const aligned = alignSecondaryCuesToPrimary(enLong, ptDesynced);
      expect(aligned.applied).toBe(true);
      expect(aligned.syncPercent).toBeGreaterThanOrEqual(90);
      expect(evaluateBilingualPairQuality(enLong, aligned.cues, aligned.syncPercent).status).toBe(
        'good',
      );
    });

    it('preserves up to 5 ranked pairs and exposes pairQuality on SubtitleFileService delivery', () => {
      const pList = Array.from({ length: 5 }, (_, i) =>
        makeCandidate({
          candidateId: `p-${i}`,
          language: 'en',
          contentId: 'tt0903747:1:2',
          mediaType: 'series',
          season: 1,
          episode: 2,
          metadata: { releaseName: `Show.S01E02.1080p.WEB-DL-GRP${i}` },
        }),
      );
      const sList = Array.from({ length: 5 }, (_, i) =>
        makeCandidate({
          candidateId: `s-${i}`,
          language: 'pt-BR',
          contentId: 'tt0903747:1:2',
          mediaType: 'series',
          season: 1,
          episode: 2,
          metadata: { releaseName: `Show.S01E02.1080p.WEB-DL-GRP${i}` },
        }),
      );
      const ranked5 = selectRankedCandidatePairs(pList, sList, 5);
      expect(ranked5).toHaveLength(5);

      const fileService = new SubtitleFileService({ baseUrl: 'http://127.0.0.1:7000' });
      const delivery = fileService.generateCombinedVtt(
        'tt0903747:1:2',
        {
          sourceId: 'p1',
          language: 'en',
          format: 'srt',
          content: '1\n00:00:01,000 --> 00:00:03,000\nHello\n',
        },
        {
          sourceId: 's1',
          language: 'pt-BR',
          format: 'srt',
          content: '1\n00:00:01,100 --> 00:00:03,100\nOlá\n',
        },
        {
          primaryLanguage: 'en',
          secondaryLanguage: 'pt-BR',
          primaryOffsetMs: 0,
          secondaryOffsetMs: 0,
          order: 'primary-top',
          bilingualEnabled: true,
        },
      );
      expect(delivery.pairQuality?.status).toBe('good');
    });
  });
});
