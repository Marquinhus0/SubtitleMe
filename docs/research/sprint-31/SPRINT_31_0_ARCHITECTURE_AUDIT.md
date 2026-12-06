# SPRINT 31.0 — ARCHITECTURE AUDIT

**Data:** 05/12/2026  
**Modo:** STRICT READ-ONLY AUDIT  
**Escopo:** Arquitetura integrada do Stremio Addon (`apps/stremio-addon`), `@subtitleme/subtitle-parser`, `@subtitleme/subtitle-core` e `@subtitleme/shared-types` após Sprints 30.0–30.4.

---

## 1. Mapa de Camadas e Dependências

```mermaid
flowchart TD
    Stremio["Stremio Client / Companion UI"] --> Server["server.ts (127.0.0.1 loopback)"]
    Server --> Routes["routes.ts & companion-routes.ts"]
    Server --> SubHandler["subtitles-handler.ts"]

    Routes --> CompVal["companion-validation.ts"]
    Routes --> CompStore["CompanionSubtitleStore"]
    CompStore --> Persistence["CompanionPersistence (AES-256-GCM + OS Key Vault)"]
    CompStore -->|onTrackInvalidated| GenCache["GeneratedSubtitleCache"]

    SubHandler --> Orchestrator["SubtitleDiscoveryOrchestrator"]
    Orchestrator --> LocalProv["LocalDiscoveryProvider"]
    Orchestrator --> SubSyncProv["SubtitleSyncAddonProvider"]
    Orchestrator --> OSV1Prov["OpenSubtitlesDiscoveryProvider"]
    Orchestrator --> OSV3Prov["StremioOpenSubtitlesV3Provider"]
    Orchestrator --> SubDLProv["SubdlDiscoveryProvider"]

    LocalProv --> CompStore
    SubSyncProv --> Net["network/http-client.ts & resilience.ts"]
    OSV1Prov --> Net
    OSV3Prov --> Net
    SubDLProv --> Net
    SubDLProv --> UrlSec["network/url-security.ts"]
    SubDLProv --> SafeZip["network/safe-zip-extractor.ts"]

    Orchestrator --> Matcher["subtitle-matcher.ts & release-similarity.ts"]
    SubHandler --> FileSvc["SubtitleFileService"]
    FileSvc --> Parser["@subtitleme/subtitle-parser (SRT/VTT/ASS/SSA + encoding)"]
    FileSvc --> AutoSync["delivery/auto-sync.ts"]
    FileSvc --> PairQual["discovery/pair-quality.ts"]
    FileSvc --> Merger["@subtitleme/subtitle-core (subtitle-merger.ts)"]
    FileSvc --> GenCache
```

---

## 2. Interfaces Compartilhadas e Contratos

| Interface / Tipo | Origem | Consumidores | Situação |
| --- | --- | --- | --- |
| `SubtitleFormat` (`'srt' \| 'vtt' \| 'ass' \| 'ssa'`) | `packages/shared-types/src/subtitle.ts` | Parser, Core, Storage, Addon Providers, Companion | **Consistente em tipos**; ver lacuna `P2` de detecção local em 4 providers + Companion. |
| `SubtitleCue` / `SubtitleTrack` / `SubtitleParseResult` | `packages/shared-types/src/subtitle.ts` | Parser, Core, AutoSync, PairQuality, FileService | **100% consistente** entre todos os módulos. |
| `SubtitleDiscoveryProvider` / `SubtitleDiscoveryCandidate` | `apps/stremio-addon/src/discovery/discovery-types.ts` | Todos os 5 providers + `SubtitleDiscoveryOrchestrator` + `subtitle-matcher.ts` | **100% consistente**. |
| `RawSubtitleAsset` / `SubtitleSourceProvider` | `apps/stremio-addon/src/sources/subtitle-source.interface.ts` | Todos os providers, `SubtitleFileService`, `CompositeSubtitleSource`, `OpenSubtitlesSourceProvider`, `LocalFileSubtitleSource` | **100% consistente**. |
| `BilingualPairQualityReport` | `apps/stremio-addon/src/discovery/pair-quality.ts` | `SubtitleFileService`, `subtitles-handler.ts`, `index.ts` | **100% consistente**. |

---

## 3. Responsabilidade dos Providers (Ordem de Prioridade em `server.ts`)

1. **`LocalDiscoveryProvider`** (`origin: 'local'`): busca determinística em `CompanionSubtitleStore` por `canonicalId`/`rawId` + idioma; nunca casa apenas por filename; sempre `confidence: 'exact'`; sem cache externo; invalidação direta de `GeneratedSubtitleCache` via callback `onTrackInvalidated`.
2. **`SubtitleSyncAddonProvider`** (`origin: 'external'`, opt-in): consulta addon externo `subtitlesync.stream`, respeita `SingleflightGroup`, `BoundedTtlCache`, `DeadUrlCache`, `ProviderCircuitBreaker`, `fetchWithTimeout` e `readDecodedSubtitleResponse` (5 MB + `decodeSubtitleBytes`).
3. **`OpenSubtitlesDiscoveryProvider`** (`origin: 'external'`, opt-in BYOK): API REST v1 oficial (`GET /subtitles` com query params ordenados via `buildSortedQueryString`, `POST /download`), `Api-Key`, circuit breaker 401/403/429, `hearingImpaired` populado, limite de 5 MB + `decodeSubtitleBytes`.
4. **`StremioOpenSubtitlesV3Provider`** (`origin: 'external'`, opt-in sem chave): endpoint público `opensubtitles-v3.strem.io`, classificação estrita `moviehashMatch: entry.m === 'h'`, dead URL status `404/410/469`, limite de 5 MB + `decodeSubtitleBytes`.
5. **`SubdlDiscoveryProvider`** (`origin: 'external'`, opt-in BYOK): API v1 oficial (`api.subdl.com` + `dl.subdl.com`), `fetchWithStrictAllowlist` (SSRF + redirect manual), `x-api-key` somente em header, `extractSubtitlesFromZip` em memória, detecção via `detectSubtitleFormat` + validação via `parseSubtitle` (suporte integral a SRT/VTT/ASS/SSA).

---

## 4. Fronteiras de Confiança, Cache, Sincronização e Erros

- **Fronteiras de confiança:**
  1. HTTP local (`127.0.0.1` validado por `assertLoopbackHost`) autenticado via `CompanionAuth` (session token + CSRF header + `Origin` check).
  2. Persistência em disco via `CompanionPersistence` (AES-256-GCM + OS Key Vault fail-closed + defesa contra symlinks e escrita atômica `.tmp.*`).
  3. Egress HTTP externo (todos com timeout `AbortController`, limite de 5 MB durante leitura em stream e `decodeSubtitleBytes`; SubDL adiciona allowlist estrita de hosts + redirects manuais).
  4. Entrega de arquivos gerados via tokens opacos hexadecimais (`OPAQUE_TOKEN_REGEX`) isolados por `sessionScope` em `GeneratedSubtitleCache`.
- **Mecanismos de cache:**
  - Por provider externo: `BoundedTtlCache` de busca (200 entradas, TTL 5 min), `DeadUrlCache` (404/410[/469], TTL 15 min), cache de downloads (100 entradas, TTL 15 min) e `SingleflightGroup`.
  - Entrega: `GeneratedSubtitleCache` (TTL 15 min, máx. 200 entradas, máx. 20 MB totais, índice `sessionScope::fingerprint`, invalidação por `sourceId` e por `sessionScope`).
- **Sincronização:** `auto-sync.ts` (FPS, alinhamento multi-escala, regressão linear, snapping 380 ms) e `subtitle-merger.ts` (união de fronteiras) permanecem intactos e desacoplados do formato de entrada.

---

## 5. Achados Arquiteturais Concretos

| ID | Severidade | Classificação | Descrição |
| --- | --- | --- | --- |
| `ARCH-01` | `P2 — MEDIUM` | Limitação conhecida / lacuna de integração | **Suporte ASS/SSA assimétrico fora de Parser/SubDL:** `companion-validation.ts` (`ALLOWED_EXTENSION_RE = /\.(srt\|vtt)$/i`) e os helpers locais de detecção de formato em `opensubtitles-discovery-provider.ts`, `stremio-opensubtitles-v3-provider.ts`, `subtitle-sync-provider.ts` e `opensubtitles-source.ts` ainda restringem/mapeiam apenas `.srt`/`.vtt` em vez de delegar para `detectSubtitleFormat` de `@subtitleme/subtitle-parser`. |
| `ARCH-02` | `P2 — MEDIUM` | Melhoria recomendada | **Defesa SSRF heterogênea entre providers:** `SubdlDiscoveryProvider` usa `fetchWithStrictAllowlist` (allowlist HTTPS + validação manual de redirects), enquanto `OpenSubtitlesDiscoveryProvider`, `StremioOpenSubtitlesV3Provider` e `SubtitleSyncAddonProvider` utilizam `fetchWithTimeout` diretamente nas URLs de download retornadas pelo upstream. |
| `ARCH-03` | `INFO` | Observação | Camada legada `apps/stremio-addon/src/sources/` (`OpenSubtitlesSourceProvider`, `CompositeSubtitleSource`, `LocalFileSubtitleSource`) coexiste limpa com `discovery/` para compatibilidade de testes/fixtures sem conflito em runtime. |
