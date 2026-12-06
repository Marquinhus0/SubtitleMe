# SPRINT 30.0 — AUDITORIA COMPARATIVA: SUBTITLEME vs ROSETTASUBS

**Projeto:** SubtitleMe (`Marquinhus0/SubtitleMe`)  
**Projeto de Referência:** RosettaSubs (`mwatney-mars/rosettasubs`, branch `main`, versão `1.1.6`)  
**Componente:** Stremio Addon  
**Tipo:** Technical Research / Architecture Audit  
**Modo:** STRICT READ-ONLY  
**Veredito da Auditoria:** `AUDIT_COMPLETE`

---

## 1. ESCOPO E METODOLOGIA

Esta auditoria inspecionou diretamente o código-fonte atual de ambos os projetos sem assumir que a documentação (READMEs ou ADRs antigos) reflete fielmente o estado atual da implementação.

- **SubtitleMe**: inspecionado diretamente no workspace local (`/home/antigravity/Marquinhus0/SubtitleMe`), incluindo `apps/stremio-addon/src/**`, `packages/subtitle-core/src/**`, `packages/subtitle-parser/src/**`, `docs/adr/**`, `docs/SUBTITLE_DISCOVERY_ARCHITECTURE.md` e contagem de testes em `apps/stremio-addon/tests/` e `tests/`.
- **RosettaSubs**: inspecionado via GitHub API oficial (`gh repo view` / `gh api repos/mwatney-mars/rosettasubs/contents/...`) em modo somente leitura, cobrindo `package.json`, `README.md`, `src/types.ts`, `src/config.ts`, `src/cache.ts`, `src/languages.ts`, `src/app.ts`, `src/subtitleConverter.ts`, `src/providers/index.ts`, `src/providers/wyzie.ts`, `src/providers/opensubtitles.ts`, `src/providers/subdl.ts`, `src/providers/releaseScorer.ts`, `src/providers/fetcher.ts` e `tests/addon.test.ts`.

### Divergências reais encontradas entre documentação e código

1. **No SubtitleMe**: `docs/SUBTITLE_DISCOVERY_ARCHITECTURE.md` descreve o estado da Sprint 15.4 com apenas `LocalDiscoveryProvider` e `OpenSubtitlesDiscoveryProvider`. O código atual já inclui `StremioOpenSubtitlesV3Provider`, `SubtitleSyncAddonProvider`, motor de auto-sincronização (`delivery/auto-sync.ts`), modo multi-par DualSubs (`resolveMultipleBilingualPairs` + `selectRankedCandidatePairs`), delay pedagógico (`splitSecondaryCuesForReveal`) e saída estilizada `.ass`/`.srt`/`.vtt`.
2. **No RosettaSubs**:
   - O arquivo de scoring fica em `src/providers/releaseScorer.ts` (e não `src/releaseScorer.ts`).
   - O `README.md` (linha 11) afirma `"Wyzie Subs (no key required)"`, porém o código real (`src/providers/wyzie.ts:157-163`) exige `WYZIE_API_KEY` em produção (`canCallWyzieDirect`) e, na ausência ou rejeição (`401`/`403`) da chave, redireciona diretamente para `https://opensubtitles-v3.strem.io` (`searchStremioOsV3`).
   - O repositório não possui arquivo `LICENSE` na raiz (`licenseInfo: null` na API do GitHub), embora `package.json:24` declare `"license": "MIT"`.

---

## 2. FASE A — AUDITORIA DO SUBTITLEME

### 2.1 Discovery e Identificação de Conteúdo

| Arquivo | Responsabilidade | Contratos / Funções Principais | Limitações / Observações |
|---|---|---|---|
| `apps/stremio-addon/src/discovery/discovery-types.ts` | Define o contrato independente de descoberta com carregamento preguiçoso (`loadAsset()`). | `SubtitleDiscoveryProvider.discover(identity, language)`, `SubtitleDiscoveryCandidate`, `MatchConfidence` (`exact` \| `high` \| `low`), `DiscoverySourceOrigin` (`local` \| `external`). | `metadata` não inclui `hearingImpaired`, `releaseFormat` nem `encodingHint`. |
| `apps/stremio-addon/src/discovery/content-identifier.ts` | Analisa `{ type, id, extra }` do protocolo Stremio em `StremioContentIdentity` e valida equivalência estrita. | `parseStremioContentId()`, `doesContentIdentityMatch()`. Suporta namespaces `imdb`, `tmdb`, `kitsu` e `custom`. Decodifica `%3A` com segurança. | Nunca faz match apenas por `filename`; exige `canonicalId` ou `imdbId` + `season`/`episode` exatos. |
| `apps/stremio-addon/src/discovery/discovery-orchestrator.ts` | Orquestra provedores em paralelo com `Promise.allSettled`, aplica matching bilíngue e faz fallback de download. | `SubtitleDiscoveryOrchestrator.resolveBilingualAssets()`, `resolveMultipleBilingualPairs()`, `loadFirstAvailable()` (tenta até 4 candidatos). | `resolveMultipleBilingualPairs` deduplica downloads por `candidateId` dentro da mesma requisição (`loadCache`), mas não há cache de busca cross-request nem singleflight entre requisições simultâneas. |
| `apps/stremio-addon/src/discovery/local-discovery-provider.ts` | Provedor local sobre `CompanionSubtitleStore`. | `LocalDiscoveryProvider.discover()`. Busca por `canonicalId` e fallback por `rawId`, valida com `doesContentIdentityMatch`. | Sempre retorna `origin: 'local'` e `confidence: 'exact'`. Sem rede. |
| `apps/stremio-addon/src/discovery/opensubtitles-discovery-provider.ts` | Provedor oficial opt-in OpenSubtitles REST API v1 (`GET /api/v1/subtitles`, `POST /api/v1/download`). | `OpenSubtitlesDiscoveryProvider.discover()`, `extractCandidates()`, `downloadAuthorizedAsset()`, `fetchWithTimeoutAndRetry()`. | Timeout `8000ms`; retry até `maxRetries` (padrão `1`, máx `2`) apenas em `5xx` (nunca `401`/`403`/`429`); cache de download em memória (`15 min`, `100` itens); limite `5 MB`. **Gaps**: parâmetros de query não são ordenados alfabeticamente (pode causar `301` no Cloudflare da OS), usa `fileRes.text()` (assume UTF-8 em vez de `decodeSubtitleBytes`), sem cooldown automático após `401`/`403`/`429`. |
| `apps/stremio-addon/src/discovery/stremio-opensubtitles-v3-provider.ts` | Provedor opt-in para `https://opensubtitles-v3.strem.io` sem chave de API. | `StremioOpenSubtitlesV3Provider.discover()`, `downloadSubtitle()`. Tenta endpoint com `videoHash`/`videoSize` e faz fallback para endpoint IMDb puro. | Timeout `8000ms`, sem retry, cache de download `15 min` / `100` itens, limite `5 MB`. **Gaps**: usa `res.text()` (ignora `decodeSubtitleBytes`), não usa `entry.releaseFormat`, não possui cache de busca nem negative cache para URLs mortas (`404`/`410`/`469`). |
| `apps/stremio-addon/src/discovery/subtitle-sync-provider.ts` | Integração opt-in com addons Stremio compatíveis (ex.: `subtitlesync.stream`). | `SubtitleSyncAddonProvider.discover()`, `parseSubtitleSyncLabel()`, `downloadTrack()`. | Timeout `12000ms`, filtra entradas marcadas como não sincronizadas (`⚠️`, `unsynced`), rejeita payloads diagnósticos `< 1500` chars do Discord. Também usa `res.text()`. |

### 2.2 Matching e Release Similarity

| Arquivo | Responsabilidade | Algoritmo / Regras | Limitações / Observações |
|---|---|---|---|
| `apps/stremio-addon/src/discovery/release-similarity.ts` | Calcula similaridade de release entre `videoFilename` e `candidateRelease`. | `computeReleaseSimilarity()` retorna `[-30, +80]`: Source bucket (`+30` igual / `-20` diferente), Edition tags (`+25` / `-25`), Streaming services (`+18`), Release group `-GROUP` (`+25`), Resolução (`+5`), Tokens compartilhados (`min(shared * 2, 14)`). | Retorna `0` imediatamente se `videoFilename` estiver ausente (não penaliza `CAM`/`SCR`/`TS` sem filename). `extractReleaseGroup` não filtra tokens genéricos (`-DL`, `-x264`, `-1080p`), podendo gerar falso positivo de grupo. |
| `apps/stremio-addon/src/discovery/subtitle-matcher.ts` | Filtra, pontua e seleciona candidatos individuais e pares bilíngues. | `scoreCandidate()`: `origin` (`local: 1000`, `external: 100`) + `syncedByAddon` (`+160`) + `moviehashMatch` (`+130`) + `quotaSaverBonus` (`+12` para `osv3`) + `confidence` (`exact: 75`, `high: 50`) + `releaseScore` + `min(downloads / 100_000, 9)`. `matchBilingualPair()` otimiza `top 5 x top 5` com `coReleaseBonus = max(0, computeReleaseSimilarity(pRel, sRel)) * 0.65`. `selectRankedCandidatePairs()` seleciona até 5 pares distintos (`top 6 x top 6`, duas passadas priorizando releases distintos). | Rejeita `confidence === 'low'`, exige igualdade exata de BCP-47 (sem fallback controlado `pt-BR <-> pt-PT`) e não incorpora filtro/penalização de `hearingImpaired`. |

### 2.3 Sources (Camada Legada / Compatibilidade)

| Arquivo | Responsabilidade | Observação |
|---|---|---|
| `apps/stremio-addon/src/sources/subtitle-source.interface.ts` | Interface `SubtitleSourceProvider` (`fetchSubtitle(query)`) e `RawSubtitleAsset`. | Mantida para compatibilidade de testes/fixtures (ADR-002); o servidor de produção (`server.ts:177-179`) usa `SubtitleDiscoveryOrchestrator` por padrão. |
| `apps/stremio-addon/src/sources/composite-subtitle-source.ts` | Política local-first (`localProvider` -> `externalProvider` se opt-in). | Não sobrescreve legenda local com externa. |
| `apps/stremio-addon/src/sources/local-file-subtitle-source.ts` | Adapta `CompanionSubtitleStore` para `SubtitleSourceProvider`. | Match estrito por `videoId` e idioma. |
| `apps/stremio-addon/src/sources/opensubtitles-source.ts` | Implementação legada OpenSubtitles REST v1 para `SubtitleSourceProvider`. | Sem retry, sem cache de download, sem release scoring (pega primeiro `file_id` válido). |

### 2.4 Delivery, Sincronização, Parsing e Segurança

| Arquivo | Responsabilidade | Algoritmo / Garantias | Limitações / Observações |
|---|---|---|---|
| `apps/stremio-addon/src/delivery/auto-sync.ts` | Alinhamento temporal automático entre trilha alvo e âncora (`alignCuesToAnchor`, `computeCueSyncPercent`, `snapCueBoundariesToAnchor`). | 1) Filtra cues de diálogo (`300ms..14000ms`, remove créditos). 2) Votação por histograma multi-escala (`1.0`, `25/23.976`, `23.976/25`, `24/23.976`, `23.976/24`, janela `±25s`, bins `220ms`). 3) Regressão linear de drift (mín. 12 pares em `>= 180s`, slope `[0.95, 1.05]`). 4) Snapping de bordas (`380ms`). | Não é usado para descartar pares severamente dessincronizados no modo single-pair; no modo multi-pair ordena os pares já gerados por `(hasSyncAddon, syncPercent)`. |
| `apps/stremio-addon/src/delivery/subtitle-file-service.ts` | Orquestra validação de tamanho (`5 MB`), parse, auto-sync, estilização, `revealMs`, merge, conversão `.vtt`/`.srt`/`.ass` e emissão de token opaco. | Token criptográfico de 192 bits (`randomBytes(24).toString('hex')`). Fingerprint SHA-256 inclui conteúdo + todas as opções visuais + `syncAnchor`. | Suporta saída em `vtt`, `srt` e `ass`, mas entrada apenas nos formatos suportados pelo `@subtitleme/subtitle-parser` (`srt` e `vtt`). |
| `apps/stremio-addon/src/delivery/generated-subtitle-cache.ts` | Cache LRU + TTL em memória com escopo de sessão. | Limites rígidos: `200` entradas, `20 MB` totais, `15 min` TTL, invalidação por `sourceId` e por `sessionScope`. | Somente memória (intencional por privacidade, ADR-003). |
| `packages/subtitle-core/src/subtitle-merger.ts` | Merge cronológico exato por união de fronteiras (`mergeSubtitleTracks`, `serializeSubtitleCues`). | Coleta união ordenada de `start`/`end`, avalia cues ativos em cada intervalo elementar `[t_k, t_{k+1})` com `buildCueIndex`/`findActiveCues` e coalesce intervalos contíguos idênticos. | Suporta offsets independentes, `primary-top`/`secondary-top` e deduplicação de linhas idênticas. |
| `packages/subtitle-parser/src/` | Parser SRT/VTT com diagnósticos estruturados, normalização de texto e decodificação de bytes. | `parseSubtitle`, `parseSrt`, `parseVtt`, `detectSubtitleFormat`, `validateCues`, `decodeSubtitleBytes` (`UTF-8`, `UTF-8 BOM`, `UTF-16LE/BE`, `Windows-1252`, `UTF-8 lossy`). | `SUPPORTED_SUBTITLE_FORMATS = ['srt', 'vtt']`. Não suporta entrada `.ass`/`.ssa`, `.sub` (MicroDVD) nem extração `.zip`. `decodeSubtitleBytes` existe e tem testes, mas **não é chamado** pelos provedores HTTP do Stremio addon. |
| `apps/stremio-addon/src/addon/subtitles-handler.ts` | Handler do Stremio Addon SDK com suporte a modo clássico e modo Studio multi-par (`pairCount` 1..5). | Aplica configurações live (`RuntimeSettingsStore`), escolhe formato (`ass` vs `srt` pela regra DualSubs), gera aviso SRT quando faltam legendas, ordena pares por `hasSyncAddon` e `syncPercent`. | Em `shortProviderBadge()`, apenas `subtitle-sync-addon`, `stremio-opensubtitles-v3`, `opensubtitles-rest-v1-discovery` e `local-companion-discovery` têm badges explícitos. |
| `apps/stremio-addon/src/server/server.ts` + `security/*` | Servidor HTTP exclusivamente loopback (`127.0.0.1`), credenciais criptografadas em disco com AES-256-GCM + OS Key Vault (`providers.enc.json`). | `assertLoopbackHost`, `CompanionAuth`, `PersistenceKeyManager`, `encryptJson`/`decryptJson`. | Postura de segurança substancialmente mais rígida que a de um servidor web público multi-tenant. |

### 2.5 Cobertura de Testes Existente no SubtitleMe

Contagem verificada de casos `it(...)` no repositório local:
- `apps/stremio-addon/tests/` (17 arquivos): **67 testes**, incluindo `subtitle-discovery.test.ts` (5), `opensubtitles-source.test.ts` (3), `source-fallback.test.ts` (4), `dualsubs-replication.test.ts` (2), `stremio5-pna-and-dualsubs.test.ts` (4), `cache-security.test.ts` (3), `persistence-security.test.ts` (10), `security-audit.test.ts` (3), `sprint13-security-rc.test.ts` (3).
- `tests/unit/` + `tests/integration/` (22 arquivos): **123 testes**, cobrindo `srt-parser` (10), `vtt-parser` (11), `encoding` (3), `timestamp` (4), `subtitle-core` (7), `subtitle-sync` (12), `dual-subtitle-engine` (6).

---

## 3. FASE B — AUDITORIA DO ROSETTASUBS

### B1. Providers (`src/providers/index.ts`, `wyzie.ts`, `opensubtitles.ts`, `subdl.ts`)

1. **Orquestração (`src/providers/index.ts:103-197`)**:
   - `parseStremioSubtitleRequest()` aceita apenas `imdbId` numérico (`tt\d+` ou `\d+`) e extrai `season`, `episode`, `videoHash`, `videoSize`, `filename`.
   - `fetchRawSubtitles()` constrói uma `cacheKey` (incluindo hashes SHA-256 truncados das chaves OS/SubDL) e consulta `searchCache` (TTL padrão `6h`, persistido em disco gzipado).
   - Dispara provedores habilitados em paralelo com `Promise.allSettled(tasks)`: `wyzie`, `opensubtitles` (se `osKey` existir), `subdl` (se `userSubdlKey` existir e `!isSubdlDownloadRateLimited()`).
   - **Deduplicação**: `seenUrls` (`Set<string>`) elimina URLs idênticas e filtra URLs presentes em `deadUrlCache`.
   - **Fallback de busca**: se nenhum resultado vivo for encontrado para os idiomas pedidos, aciona `searchSubdl` com a chave de fallback do servidor (`SUBDL_API_KEY`).
   - **Fallback de idioma `por <-> pob`**: em `getStremioSubtitles()` (linhas 321-343), aceita `por` quando `pob` foi pedido (e vice-versa) aplicando penalidade de `-12` pontos.

2. **Wyzie + Stremio OSv3 (`src/providers/wyzie.ts`)**:
   - **Descoberta crítica**: em produção, `searchWyzie()` (linhas 157-163) só chama `https://sub.wyzie.ru/search?id=...&key=...` se `WYZIE_API_KEY` estiver configurada e não tiver retornado `401`/`403` (flag global `wyzieKeyMissingOrRejected`). Sem chave válida, executa diretamente `searchStremioOsV3()` (`https://opensubtitles-v3.strem.io`).
   - `searchStremioOsV3()` implementa **singleflight** (`inFlightOsv3`), timeout de `5000ms`, 1 retry (`200ms`) em erro de rede/`5xx`, cache de resposta vazia por `15 min`, score base `85 - min(langIdx, 30) + (hashMatch ? 50 : 0) + scoreReleaseMatch(...)`.
   - Wyzie direto usa timeout `5000ms`, sem retry, score base `70 - min(langIdx, 30) + scoreReleaseMatch(...)`, `hashMatch: false`.

3. **OpenSubtitles REST v1 (`src/providers/opensubtitles.ts`)**:
   - Timeout `7000ms`, **singleflight** (`inFlightOsSearches`), validação estrita de `videoHash` hex 16 chars (`/^[0-9a-f]{16}$/i`).
   - **Otimização Cloudflare (linhas 95-108)**: ordena alfabeticamente tanto os códigos de idioma quanto as chaves da query string (`episode_number`, `imdb_id`/`parent_imdb_id`, `languages`, `moviehash`, `season_number`) para evitar redirects `301` do cache Cloudflare da OpenSubtitles.
   - **Rate limiting e circuit breaker por chave**: em `429`, faz 1 retry após `600ms`; se persistir `429`, bloqueia o `keyHash` por `30s` (`rateLimitedOsKeys`); em `401`/`403`, bloqueia o `keyHash` por `6h` (`invalidOsKeys`).
   - **Download preguiçoso (`os://<file_id>`)**: `resolveOpenSubtitlesDownloadUrl()` faz `POST /api/v1/download` apenas no momento do download efetivo e cacheia o link temporário por `2h`.
   - Score: `68 - min(langIdx, 30) + (hashMatch ? 50 : 0) + scoreReleaseMatch(...)`.

4. **SubDL (`src/providers/subdl.ts`)**:
   - Endpoint: `GET https://api.subdl.com/api/v1/subtitles` (`api_key`, `imdb_id`, `type=tv|movie`, `subs_per_page=30`, `languages`, `season_number`, `episode_number`). Download em `https://dl.subdl.com/<path>`.
   - Descarta arquivos `.rar` (linha 183). Marca `.zip` como `format: 'zip'`.
   - **Gestão de cota e cooldown**: retry único após `850ms` em `429`; chave de usuário inválida (`400`/`401`/`403`) bloqueada por `6h` (`invalidSubdlKeys`); chave de servidor em cooldown `20s` (`429`) ou `5 min` (`403`); cota de download de `dl.subdl.com` (300/dia por IP) controlada por `markSubdlDownloadRateLimited()` (`15 min` a `6h`).
   - Score: `68 - min(langIdx, 30) + scoreReleaseMatch(...)` + verificação de episódio (`+8` se `sub.episode === query.episode`, `-35` se episódio divergente sem `episode_end`; `+6` / `-40` por regex `S\d{1,2}E(\d{1,3})`).
   - Possui busca auxiliar por título (`searchSubdlByFilmName`) usada apenas como resgate de último recurso no `fetcher.ts`.

### B2. Release Scoring (`src/providers/releaseScorer.ts`)

`scoreReleaseMatch(filename?, releaseName?, releaseFormat?)` retorna um delta somado ao score base do provedor:

- **Detecção de família de fonte** (`detectSourceFamily`): `screener`, `web`, `bluray`, `hdtv`, `dvd` (usando `releaseName` + `releaseFormat`).
- **Penalização incondicional de Screener/CAM**: se `relSource === 'screener'` e `fileSource !== 'screener'` → **`-30`** (aplicada mesmo quando `filename` está ausente!).
- Se `filename` ausente, retorna o delta atual (`0` ou `-30`).
- **Família de fonte**: igual **`+22`**, diferente **`-15`**.
- **Release group** (`extractReleaseGroup`): verifica primeiro dicionário `KNOWN_GROUPS` (22 grupos como `yify`, `yts`, `rarbg`, `flux`, `ntb`, `sparks`, etc.) em qualquer posição; fallback para sufixo `-GROUP` filtrando `GENERIC_GROUP_TOKENS` (48 tokens como `x264`, `1080p`, `web`, `dl`, `mkv`, `srt`). Match exato → **`+30`**.
- **Resolução** (`2160p`/`4k`/`uhd` -> `2160p`, `1080p`, `720p`, `480p`): match exato → **`+6`**.
- **HDR/DoVi** (`hdr`, `hdr10`, `dovi`, `dv`): ambos presentes → **`+5`**.
- **Match exato normalizado**: se `normFile === normRel` e houver ao menos fonte, grupo ou resolução detectados → **`+20`**.
- **Hash matching**: não ocorre em `releaseScorer.ts`, mas nos provedores (`wyzie.ts:129` e `opensubtitles.ts:191`) com bônus fixo de **`+50`**.
- **Resumo visual**: `summarizeRelease()` gera rótulo compacto (`1080p WEB-DL-FLUX`) para exibição na UI do Stremio.

*(Exemplos sintéticos completos e comparação lado a lado com o SubtitleMe estão detalhados em `SPRINT_30_0_RELEASE_MATCHING_ANALYSIS.md`.)*

### B3. Subtitle Fetcher (`src/providers/fetcher.ts`)

- **Concorrência / Deduplicação**: `inFlightFetches` (`Map<string, Promise<string>>`) garante que múltiplas requisições para a mesma `cacheKey` (`sub:<u|se|ep>`) compartilhem a mesma Promise (singleflight).
- **Timeout e Retry**: `downloadAndDecodeSingleUrl()` usa timeout padrão `12000ms` por tentativa, até 2 tentativas; retry em `429` (`650ms`), `5xx` (`250ms`) ou erro de rede (`250ms`). Nunca faz retry em `4xx != 429`, `cached dead URL` ou erro de ZIP.
- **Negative Cache (`deadUrlCache`)**: marca URLs com HTTP `404`, `410` ou `469` por `6h` (e falhas irrecuperáveis por `2 min`).
- **Cadeia de Fallback em 5 níveis (`fetchAndNormalizeSubtitle`)**:
  1. URL primária (resolvendo `os://<fileId>` via `POST /download` se aplicável).
  2. Fallbacks embutidos no token (`payload.fb` e `payload.fbs`, até 4 URLs diretas não-`os://`, priorizando não-SubDL).
  3. Outros candidatos do mesmo idioma recuperados do `searchCache` (`lookupUrlContextInSearchCache`).
  4. Busca de resgate sob demanda em `OSv3` (`searchWyzie`) e depois em `SubDL` (`searchSubdl` / `searchSubdlByFilmName`).
  5. Resgate cross-language via inglês (ou outro idioma disponível) + tradução automática via IA (`translateSrtContent`).
- **Validação e Limites (Fraquezas identificadas)**:
  - Valida apenas protocolo `http:`/`https:` (sem proteção contra SSRF para IPs privados/loopback/metadata) e verifica se o SRT normalizado não está vazio (`!srt.trim()`).
  - **Não há limite máximo de tamanho de download** (`await res.arrayBuffer()` sem checagem de `Content-Length` ou cap de bytes).

### B4. Subtitle Converter (`src/subtitleConverter.ts`)

- **Codificações (`decodeSubtitleBuffer`, linhas 51-77)**:
  - Detecta BOMs: `UTF-8 BOM` (`EF BB BF`), `UTF-16LE` (`FF FE`), `UTF-16BE` (`FE FF`).
  - Respeita `encodingHint` (via `iconv-lite`) quando diferente de UTF-8.
  - Valida UTF-8 estrito byte a byte (`isValidUtf8`, linhas 5-49).
  - Fallback para `win1252` (`iconv-lite`). Normaliza quebras de linha (`\r\n?` -> `\n`) e remove `\uFEFF`.
- **Extração ZIP (`extractSubtitleFromZip`, linhas 89-267)**:
  - Implementação manual pura em Node (`zlib.inflateRawSync` + leitura do End of Central Directory `0x06054b50` com suporte a ZIP64 extra field `0x0001` e fallback por local file headers `0x04034b50`).
  - Filtra extensões `.srt`, `.vtt`, `.ass`, `.ssa`, `.sub` e ignora `__MACOSX`.
  - Para packs de temporada, seleciona o arquivo correspondente ao episódio usando regex `SxxExx`, `SxExx` e `E(p|pisode)xx`; caso contrário prefere `.srt`.
  - **Risco de segurança crítico**: **sem proteção contra ZIP bombs** (sem limite de bytes descomprimidos `maxOutputLength`, sem limite de número de entradas, sem checagem de razão de compressão).
- **Formatos suportados (`normalizeToSrt`, linhas 490-519)**:
  - **WebVTT (`vttToSrt`)**: converte `MM:SS.mmm` e `HH:MM:SS.mmm` para `HH:MM:SS,mmm`, remove tags inline `<00:01.000>` e `<c.color>`, converte `<v Speaker>` em `[Speaker] `.
  - **ASS/SSA (`assToSrt`)**: lê seção `[Events]` e cabeçalho `Format:` dinamicamente (`Start`, `End`, `Text`), converte `H:MM:SS.cc` para `HH:MM:SS,ccc`, remove override tags `{...}`, converte `\N`/`\n` em quebra de linha e `\h` em espaço. Não preserva estilos ASS.
  - **MicroDVD (`subToSrt`)**: regex `/^\{(\d+)\}\{(\d+)\}(.+)$/`, assume `fps = 23.976` fixo, converte `|` em `\n` e remove `{...}`.
  - **SRT (`parseSrt` + `serializeSrt`)**: tolerante a timestamps com ponto ou vírgula e renumera cues sequencialmente.

### B5. Seleção Bilíngue e Sincronização (`src/providers/index.ts:266-465`, `src/subtitleConverter.ts:541-653`, `src/app.ts:506-635`)

**Efetivamente implementado:**
- **Seleção de par (`selectBestCompanion`, `providers/index.ts:266-282`)**:
  - Toma o melhor candidato do idioma primário (`primaryCandidates[0]`) e procura nos candidatos do idioma nativo: (1) primeiro com `hashMatch === true` (se primário tiver `hashMatch`), (2) primeiro com `releaseName` exatamente igual em lowercase, ou (3) `candidates[0]`.
  - Gera **apenas 1 opção dual** por par de idiomas (`dual-<lang>-<nativeLang>-<id>`).
  - Se um dos dois idiomas faltar e `aiMode !== 'off'`, gera token dual com tradução por IA sob demanda.
- **Alinhamento temporal no merge (`mergeDualSrt`, `subtitleConverter.ts:541-653`)**:
  - Para cada cue secundário `s`, busca o cue primário `p` com **maior sobreposição temporal** (`overlap >= 100ms` ou `overlap / minDur >= 0.2`).
  - Se não houver sobreposição suficiente, faz fallback por proximidade (`|p.midMs - s.midMs| <= 600ms` e `|p.startMs - s.startMs| <= 800ms`).
  - Mantém os timestamps do cue primário e anexa o texto secundário abaixo com estilo fixo: `<b>Primary</b>\n<font color="#999999">Secondary</font>`. Cues secundários sem qualquer sobreposição são emitidos isolados em cinza.
  - **NÃO implementado no RosettaSubs**: não há estimação de offset global, não há correção de drift de FPS (23.976 vs 25 fps), não há snapping de bordas, não há cálculo de `%` de sobreposição para ranquear pares candidatos, e não há combinação cruzada `top N x top M` de pares.

### Cobertura de Testes do RosettaSubs

- `tests/addon.test.ts`: **28 testes** (Vitest + Supertest) cobrindo rotas Express, conversão de formatos/encoding/ZIP, merge dual SRT, providers mockados e fallback.
