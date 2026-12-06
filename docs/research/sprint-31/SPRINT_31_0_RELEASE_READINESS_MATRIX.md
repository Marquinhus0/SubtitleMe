# SPRINT 31.0 — CONSOLIDATED RELEASE READINESS MATRIX

**Data:** 05/12/2026  
**Modo:** STRICT READ-ONLY AUDIT

| Área | Status | Tipo de Evidência | Evidência Concreta |
| --- | --- | --- | --- |
| Local discovery | **PARTIAL** | Integração + Estática | `subtitle-discovery.test.ts` (5/5), `companion.test.ts` (4/4), `local-file-source.test.ts` (4/4) PASS; `companion-validation.ts` ainda aceita apenas `.srt`/`.vtt` (não `.ass`/`.ssa`). |
| OpenSubtitles v1 | **PARTIAL** | Integração (mock HTTP) + Estática | `network-reliability.test.ts` (20/20), `opensubtitles-source.test.ts` (3/3), `subtitle-discovery.test.ts` PASS; sem teste live com API real; detecção local ainda restrita a `.srt`/`.vtt` e download GET sem `fetchWithStrictAllowlist`. |
| OpenSubtitles v3 | **PARTIAL** | Integração (mock HTTP) + Estática | `network-reliability.test.ts` (20/20), `subtitle-discovery.test.ts` PASS (`entry.m === 'h'`, dead URL 469); sem teste live; detecção local restrita a `.srt`/`.vtt` e sem `fetchWithStrictAllowlist`. |
| SubtitleSync provider | **PARTIAL** | Integração (mock HTTP) + Estática | `network-reliability.test.ts` (20/20) PASS; sem teste live; detecção local restrita a `.srt`/`.vtt` e sem `fetchWithStrictAllowlist`. |
| SubDL BYOK | **PASS** *(mocked)* / **PARTIAL** *(live)* | Integração (mock HTTP + server HTTP real) + Estática | `subdl-provider.test.ts` (7/7 PASS): BYOK opt-in, AES-256-GCM + restart, SSRF allowlist/redirects, `unpack_files`, ZIP em memória, ASS/SSA, redaction, circuit breaker isolado. Sem teste contra API live da SubDL. |
| HTTP reliability | **PASS** | Unitário + Integração (mock HTTP) | `network-reliability.test.ts` (20/20 PASS): 5 MB streaming cap, cancelamento, timeouts, singleflight, circuit breaker, DeadUrlCache, query sorting. |
| Encoding | **PASS** | Unitário + Integração | `encoding.test.ts` (3/3), `network-reliability.test.ts`, `ass-parser.test.ts` PASS: UTF-8, UTF-8 BOM, UTF-16LE, UTF-16BE, Windows-1252. |
| ZIP extraction | **PASS** | Unitário + Integração | `safe-zip-extractor.test.ts` (3/3), `subdl-provider.test.ts` (7/7) PASS: 5 MB, 100 entradas, 100x ratio, CRC32, anti path-traversal, 100% em memória. |
| SRT parsing | **PASS** | Unitário + Integração | `srt-parser.test.ts` (10/10), `timestamp.test.ts` (4/4), `stremio-addon.test.ts` (5/5) PASS. |
| VTT parsing | **PASS** | Unitário + Integração | `vtt-parser.test.ts` (11/11), `vtt-rendering-edge-cases.test.ts` (2/2) PASS. |
| ASS parsing | **PASS** | Unitário + Integração | `ass-parser.test.ts` (10/10), `subdl-provider.test.ts` (7/7) PASS: `Format:` dinâmico, centésimos, tags, desenhos vetoriais, 5.000 eventos, 5 MiB cap. |
| SSA parsing | **PASS** | Unitário + Integração | `ass-parser.test.ts` (10/10), `subdl-provider.test.ts` (7/7) PASS: `[V4 Styles]`, campo `Marked`, ZIP → `SubtitleFileService`. |
| Release matching | **PASS** | Unitário + Integração | `release-matching-and-pair-quality.test.ts` (8/8 PASS): CAM/SCREENER sem `videoFilename`, `GENERIC_GROUP_TOKENS`, atributos por token inteiro, hash dominance, explicabilidade. |
| Pair quality | **PASS** | Unitário + Integração | `release-matching-and-pair-quality.test.ts` (8/8 PASS): `good`/`suspect`/`invalid`, rebaixamento sem descarte, hash conjunto, desempate suave não-HI. |
| Auto-sync | **PASS** | Unitário + Integração | `subtitle-sync.test.ts` (3/3), `release-matching-and-pair-quality.test.ts`, `subdl-provider.test.ts` PASS; `auto-sync.ts` preservado sem regressões. |
| Subtitle merger | **PASS** | Unitário + Integração | `subtitle-core.test.ts` (7/7), `ass-parser.test.ts`, `dualsubs-replication.test.ts` (2/2) PASS; `subtitle-merger.ts` preservado sem regressões. |
| Generated delivery cache | **PASS** | Unitário + Integração | `cache-security.test.ts` (3/3), `sprint13-security-rc.test.ts` (3/3) PASS: tokens opacos, 200 entradas / 20 MB, TTL 15 min, invalidação por `sourceId`. |
| Session isolation | **PASS** | Integração (HTTP local) | `cache-security.test.ts`, `sprint13-security-rc.test.ts`, `release-readiness.test.ts` (teste de revogação PASS): `sessionScope`, CSRF, `Origin`, revogação imediata 401. |
| Security | **PARTIAL** | Unitário + Integração + Análise Estática | `security-audit.test.ts` (3/3), `persistence-security.test.ts` (10/11 + 1 skipped), `subdl-provider.test.ts` PASS. Ressalva `SEC-01` (`P2`): estender `fetchWithStrictAllowlist` aos outros 3 providers externos. |
| Performance | **NOT TESTED** *(estático)* | Análise Estática apenas | Sem benchmarks de runtime ou testes de carga. Análise estática identificou `PERF-01` (`P2`: caches de download dos providers sem teto explícito em bytes) e `inflateRawSync` síncrono (`P3`). |
