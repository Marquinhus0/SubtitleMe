# SPRINT 31.0 — END-TO-END FLOWS AUDIT

**Data:** 05/12/2026  
**Modo:** STRICT READ-ONLY AUDIT

---

## Fluxo 1 — Descoberta Local
`CompanionSubtitleStore → LocalDiscoveryProvider → SubtitleDiscoveryOrchestrator → Matching → Delivery`

- **Descoberta:** `LocalDiscoveryProvider.discover()` consulta `store.findByContentAndLanguage(canonicalId, bcp47)` (com fallback para `rawId`) e aplica `doesContentIdentityMatch()`, produzindo candidato `origin: 'local'`, `confidence: 'exact'`.
- **Upload e invalidação:** Em `server.ts`, `CompanionSubtitleStore` é instanciado com `onTrackInvalidated: (sourceId) => cache.invalidateBySourceId(sourceId)`. Qualquer upload/substituição ou exclusão invalida imediatamente as entradas derivadas em `GeneratedSubtitleCache`.
- **Isolamento de cache externo:** `LocalDiscoveryProvider` não possui cache interno de busca/download e não sofre interferência de caches ou circuit breakers de providers externos.
- **Lacuna identificada (`P2`):** `companion-validation.ts` (`ALLOWED_EXTENSION_RE = /\.(srt|vtt)$/i`) rejeita upload local de `.ass`/`.ssa`, embora o parser e o `SubtitleFileService` já suportem esses formatos.

## Fluxo 2 — OpenSubtitles REST v1
- **Autenticação & Query Params:** Header `Api-Key` (e opcional `Authorization: Bearer`) + `User-Agent`; busca via `buildSortedQueryString` (ordem determinística para evitar 301).
- **Download, Limite & Encoding:** `POST /download` exige `link` começando por `https://`, seguido de `readDecodedSubtitleResponse` (limite 5 MB durante leitura + `decodeSubtitleBytes`).
- **Resiliência:** `SingleflightGroup`, `BoundedTtlCache` (200/5min), `DeadUrlCache` (404/410), `ProviderCircuitBreaker` (401/403/429 com `Retry-After`) e fallback automático no `DiscoveryOrchestrator` via `loadFirstAvailable`.
- **Observação (`P2`):** `detectSubtitleFormat` local em `opensubtitles-discovery-provider.ts` só distingue `.vtt` vs `.srt` (não reconhece `.ass`/`.ssa`).

## Fluxo 3 — OpenSubtitles v3
- **Hash estrito:** `moviehashMatch` só é marcado `true` quando `entry.m === 'h'` (`stremio-opensubtitles-v3-provider.ts:241`).
- **Download & Encoding:** `fetchWithTimeout` + `readDecodedSubtitleResponse` (5 MB + `decodeSubtitleBytes`).
- **Resiliência:** `DeadUrlCache` configurado para `404`, `410` e `469` (status específico do `subs5.strem.io`), `ProviderCircuitBreaker`, `SingleflightGroup` e `BoundedTtlCache`.
- **Observação (`P2`):** `detectFormat` local só distingue `.vtt` vs `.srt`.

## Fluxo 4 — SubtitleSyncAddonProvider
- **Descoberta & Download:** Consulta manifest/subtitles do addon configurado, parseia label (`isSynced`, `releaseHint`), baixa via `fetchWithTimeout` + `readDecodedSubtitleResponse` (5 MB + `decodeSubtitleBytes`) e rejeita payloads diagnósticos (`subtitlesync.stream/discord`).
- **Resiliência & Cancelamento:** Suporta `AbortSignal` no `fetchWithTimeout`/`readResponseBytesWithLimit`, `SingleflightGroup`, `DeadUrlCache` e `ProviderCircuitBreaker`.
- **Compatibilidade:** Retorna `SubtitleDiscoveryCandidate` padrão compatível com `subtitle-matcher.ts` e `DiscoveryOrchestrator`.

## Fluxo 5 — SubDL BYOK
- **Opt-in & Persistência:** Desabilitado por padrão (`enabled: false`) e sem rede quando `apiKey` está ausente. Chave persistida exclusivamente em `providers.enc.json` (AES-256-GCM + OS Key Vault); recarregada em `startStremioAddonServer`; substituição reseta o circuit breaker e remoção desabilita o provider imediatamente.
- **Busca & Download:** `api.subdl.com/api/v1/subtitles` (`unpack=1`, query ordenada), suporte a `unpack_files` individuais (`.srt`, `.vtt`, `.ass`, `.ssa`) e fallback para `.zip` em memória via `extractSubtitlesFromZip` (5 MB, máx. 100 entradas, razão 100x, CRC32, anti path-traversal).
- **Segurança & Isolamento:** `fetchWithStrictAllowlist` (`api.subdl.com`, `dl.subdl.com`), `x-api-key` nunca na query de download, `redactSecrets` em erros/diagnósticos, circuit breaker isolado (falha 401/429 no SubDL não afeta OpenSubtitles nem descoberta local).
- **Parsing ASS/SSA:** `downloadSubtitleAsset` usa `detectSubtitleFormat` + `parseSubtitle` e retorna `null` se o parsing falhar (nunca entrega ASS/SSA inválido).

## Fluxo 6 — Pipeline de Parsing
`HTTP/Local Bytes → decodeSubtitleBytes → detectSubtitleFormat → parseSubtitle (SRT/VTT/ASS/SSA) → validateCues → SubtitleCue[]`

- **Encodings verificados:** UTF-8, UTF-8 BOM, UTF-16LE, UTF-16BE, Windows-1252 (fallback com warning) e UTF-8 lossy (`encoding.test.ts` + `network-reliability.test.ts` + `ass-parser.test.ts`).
- **Formatos verificados:** SRT (`srt-parser.test.ts`), VTT (`vtt-parser.test.ts`), ASS e SSA (`ass-parser.test.ts` — formato dinâmico, vírgulas preservadas, centésimos, tags, desenhos vetoriais `{\p1}...{\p0}`, 5.000 eventos, limite de 5 MiB).
- **Entradas inválidas/truncadas:** Retornam `status: 'error'` com códigos estruturados (`EMPTY_INPUT`, `UNSUPPORTED_FORMAT`, `INPUT_TOO_LARGE`, `MISSING_EVENTS_SECTION`, `INVALID_EVENTS_FORMAT`).

## Fluxo 7 — Matching e Seleção Bilíngue
- **Identificação:** `parseStremioContentId` + `doesContentIdentityMatch` (IMDb, TMDB, série `season`/`episode`).
- **Scoring explicável:** `explainReleaseSimilarity` + `explainCandidateScore` com penalização CAM/HDCAM/HDTS/TS/TELECINE/TC/SCREENER/SCR/DVDSCR mesmo sem `videoFilename` (`-25`), `extractReleaseGroup` endurecido contra `GENERIC_GROUP_TOKENS`, dominância garantida de `moviehashMatch` (`+155` vs teto `[-30, +80]`), ausência ≠ incompatibilidade, desempate suave não-HI (`-3`, nunca exclui HI) e bônus de hash conjunto (`+20`).
- **Seleção multi-par:** `selectRankedCandidatePairs` preserva até 5 pares distintos; `subtitles-handler.ts` rebaixa pares `suspect` abaixo de `good` sem descartá-los silenciosamente.

## Fluxo 8 — Sincronização e Entrega
`Candidate Pair → Auto Sync → Pair Quality → Subtitle Merger → GeneratedSubtitleCache → Stremio Response`

- **Alinhamento & Merge:** `alignCuesToAnchor` / `computeCueSyncPercent` (`auto-sync.ts`) → `evaluateBilingualPairQuality` (`pair-quality.ts`) → `decorateCueLines` / `splitSecondaryCuesForReveal` → `mergeSubtitleTracks` (`subtitle-merger.ts`) → saída `.vtt`, `.srt` ou `.ass` estilizado (`convertVttToAss`).
- **Cache & Sessões:** Tokens opacos hexadecimais (`randomBytes`), TTL 15 min, teto de 200 entradas e 20 MB em `GeneratedSubtitleCache`, isolamento por `sessionScope` (testado em `cache-security.test.ts` e `sprint13-security-rc.test.ts`).
- **Erros:** Falha no parsing ou geração de um par no modo multi-par não derruba os demais pares nem o servidor.
