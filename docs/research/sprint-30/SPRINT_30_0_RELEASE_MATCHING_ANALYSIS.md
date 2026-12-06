# SPRINT 30.0 — ANÁLISE DE RELEASE MATCHING E SELEÇÃO DE PARES BILÍNGUES

**Projeto:** SubtitleMe  
**Escopo:** Fases B2 (Algoritmo RosettaSubs com exemplos sintéticos), D3 (Comparação de Release Matching) e D4 (Seleção de Pares Bilíngues)

---

## 1. COMPARAÇÃO DIRETA DOS ALGORITMOS DE RELEASE SCORING

### 1.1 Pesos e Regras Verificados no Código

| Critério | RosettaSubs (`src/providers/releaseScorer.ts` + provedores) | SubtitleMe (`apps/stremio-addon/src/discovery/release-similarity.ts` + `subtitle-matcher.ts`) |
|---|---|---|
| **Faixa do release score** | Sem clamp explícito (na prática `-45` a `+83` em `scoreReleaseMatch`) | Clamp explícito `[-30, +80]` em `computeReleaseSimilarity` (`release-similarity.ts:113`) |
| **Comportamento sem `videoFilename`** | Penaliza `screener`/`cam` em **`-30`** (`releaseScorer.ts:141-145`); outros retornam `0`. | Retorna **`0`** imediatamente (`release-similarity.ts:53-55`). |
| **Família de fonte (BluRay, WEB, HDTV, DVD, CAM/SCR)** | Igual **`+22`**, diferente **`-15`** (`releaseScorer.ts:147-153`). Aceita `releaseFormat` auxiliar (`osv3`). | Igual **`+30`**, diferente **`-20`** (`release-similarity.ts:68-76`). Não recebe `releaseFormat`. |
| **Edição / Cut (`extended`, `unrated`, `directors`, `remastered`, `imax`, `proper`, `repack`)** | **Não implementado.** | Igual **`+25`**, divergente **`-25`** por tag (`release-similarity.ts:79-84`). |
| **Rede de streaming (`amzn`, `nf`, `dsnp`, `atvp`, `hmax`, `max`, `pcok`, `hulu`, `cr`)** | Agrupado dentro de `WEB_RE` (não diferencia `AMZN` de `NF`). | Match exato de rede **`+18`** (`release-similarity.ts:87-91`). |
| **Release Group** | Match em **`+30`** (`releaseScorer.ts:155-159`). Busca primeiro em `KNOWN_GROUPS` (22 grupos em qualquer posição) e fallback para sufixo `-GROUP` excluindo `GENERIC_GROUP_TOKENS` (48 tokens como `x264`, `1080p`, `web`, `dl`, `mkv`). | Match em **`+25`** (`release-similarity.ts:94-98`). Apenas sufixo `/-([a-zA-Z0-9]{2,14})(?:\[.*\])?$/` **sem** denylist de tokens genéricos. |
| **Resolução (`2160p`/`4k`/`uhd`, `1080p`, `720p`, `480p`)** | Match exato **`+6`** (`releaseScorer.ts:161-165`), normalizando `4k`/`uhd` -> `2160p`. | Match exato **`+5`** por token (`release-similarity.ts:101-105`), sem normalizar `4k` <-> `2160p`. |
| **HDR / DoVi** | Match **`+5`** (`releaseScorer.ts:167-170`). | Não pontuado explicitamente (apenas via token overlap `+2`). |
| **Match exato normalizado** | **`+20`** se `normFile === normRel` e houver fonte/grupo/resolução (`releaseScorer.ts:181-183`). | Capturado parcialmente via token overlap (`min(shared * 2, 14)`, `release-similarity.ts:107-111`). |
| **Moviehash Match** | **`+50`** em `wyzie.ts:129` (`osv3`) e `opensubtitles.ts:191`. | **`+130`** + `confidence: 'exact'` (`+75` vs `+50` de `high`, total `+155` de vantagem efetiva) em `subtitle-matcher.ts:51-54`. |
| **Episódio (Série)** | SubDL aplica `+8`/`-35` em `sub.episode` e `+6`/`-40` em `S\d{1,2}E(\d{1,3})` (`subdl.ts:199-215`). OSv1/OSv3 não validam `SxxExx` no release. | `doesContentIdentityMatch()` **rejeita estritamente** divergências de `season`/`episode` estruturados (`content-identifier.ts:226-238`). Não inspeciona `SxxExx` textual no release quando o provedor não informa `feature_details`. |

---

## 2. EXEMPLOS SINTÉTICOS (VERIFICADOS CONTRA OS PESOS REAIS)

### Exemplo 1 — Match Exato de WEB-DL + Grupo + Resolução
- **Video filename**: `Severance.S02E01.1080p.ATVP.WEB-DL.DDP5.1.H.264-FLUX.mkv`
- **Candidato A**: `Severance.S02E01.1080p.ATVP.WEB-DL.DDP5.1.H.264-FLUX.srt`
- **Candidato B**: `Severance.S02E01.1080p.BluRay.x264-SPARKS.srt`

| Métrica | RosettaSubs (`scoreReleaseMatch`) | SubtitleMe (`computeReleaseSimilarity`) |
|---|---|---|
| **Candidato A** | `web==web` (`+22`) + `flux==flux` (`+30`) + `1080p==1080p` (`+6`) + `normFile==normRel` (`+20`) = **`+78`** | `web==web` (`+30`) + `atvp` (`+18`) + `flux==flux` (`+25`) + `1080p` (`+5`) + tokens (`+14`) = `92` → clamp **`+80`** |
| **Candidato B** | `web!=bluray` (`-15`) + `1080p==1080p` (`+6`) = **`-9`** | `web!=bluray` (`-20`) + `1080p` (`+5`) + tokens compartilhados (`severance`, `s02e01`, `1080p`: `+6`) = **`-9`** |

### Exemplo 2 — Caso Limite onde o SubtitleMe Supera o RosettaSubs (Edição + Streaming)
- **Video filename**: `Lord.of.the.Rings.2001.Extended.1080p.AMZN.WEB-DL-NTb.mkv`
- **Candidato A**: `Lord.of.the.Rings.2001.1080p.NF.WEB-DL-NTb.srt` *(Theatrical Cut + Netflix)*
- **Candidato B**: `Lord.of.the.Rings.2001.Extended.1080p.AMZN.WEB-DL-FLUX.srt` *(Extended Cut + Amazon)*

| Métrica | RosettaSubs (`scoreReleaseMatch`) | SubtitleMe (`computeReleaseSimilarity`) |
|---|---|---|
| **Candidato A (cut errado!)** | `web==web` (`+22`) + `ntb==ntb` (`+30`) + `1080p` (`+6`) = **`+58`** *(escolhe errado!)* | `web==web` (`+30`) + `extended` ausente (`-25`) + `ntb==ntb` (`+25`) + `1080p` (`+5`) + tokens (`+14`) = **`+49`** |
| **Candidato B (cut certo!)** | `web==web` (`+22`) + `1080p` (`+6`) = **`+28`** | `web==web` (`+30`) + `extended==extended` (`+25`) + `amzn` (`+18`) + `1080p` (`+5`) + tokens (`+14`) = `92` → clamp **`+80`** *(escolhe certo!)* |

### Exemplo 3 — Casos Limite onde o RosettaSubs Supera o SubtitleMe (Sem `filename` e Token Genérico `-DL`)
- **Cenário 3A (`videoFilename = undefined`)**: Candidato `Movie.2025.HDCAM.srt` vs `Movie.2025.1080p.WEB-DL.srt`
  - **RosettaSubs**: HDCAM recebe **`-30`**, WEB-DL recebe **`0`** → prefere WEB-DL.
  - **SubtitleMe**: ambos recebem **`0`** → empate no `releaseScore`.
- **Cenário 3B (Falso positivo de grupo `-DL`)**:
  - Video: `Movie.2025.1080p.WEB-DL.mkv` vs Candidato: `Movie.2025.720p.WEB-DL.srt`
  - **RosettaSubs**: `extractReleaseGroup` descarta `dl` via `GENERIC_GROUP_TOKENS` → `undefined` (sem falso bônus de grupo).
  - **SubtitleMe**: `extractReleaseGroup` (`release-similarity.ts:27`) extrai `dl` de ambos e atribui **`+25`** indevidamente como se `-DL` fosse um release group!

---

## 3. D3 — MELHORIAS PROPOSTAS PARA O RELEASE MATCHING DO SUBTITLEME

Preservando **100%** dos pontos fortes atuais (correspondência por hash, verificação estrita de episódio, níveis de confiança, edição, streaming network e co-release bilíngue), propõe-se evoluir `release-similarity.ts` e os provedores com 5 ajustes cirúrgicos:

1. **Penalidade de Screener/CAM independente de `videoFilename`**: quando `videoFilename` estiver ausente (ou não for screener/cam) e o candidato contiver `cam`, `hdcam`, `camrip`, `hdts`, `telesync`, `telecine`, `dvdscr`, `screener`, `workprint`, aplicar penalidade (ex.: `-25`).
2. **Denylist de tokens genéricos + dicionário de grupos em `extractReleaseGroup()`**: impedir que sufixos técnicos (`dl`, `web`, `webdl`, `webrip`, `x264`, `x265`, `h264`, `h265`, `hevc`, `1080p`, `720p`, `2160p`, `hdr`, `aac`, `ac3`, `ddp5`, `dts`, `dual`, `dublado`, `pt`, `br`, `eng`, `hi`) sejam confundidos com release group; reconhecer grupos conhecidos mesmo quando seguidos de tags (`YIFY`, `YTS`, `RARBG`, `PSA`, `FLUX`, `NTb`, `SPARKS`, `EVO`, `GalaxyRG`, `ETHEL`, `AMZN` não como grupo).
3. **Normalização de resolução (`4k`/`uhd` → `2160p`) e suporte a `releaseFormat`**: aceitar parâmetro opcional `releaseFormat` (disponível no `osv3`) na detecção do source bucket.
4. **Validação estrita de `moviehash`**:
   - Em `opensubtitles-discovery-provider.ts`: validar `/^[0-9a-f]{16}$/i` antes de enviar `moviehash`.
   - Em `stremio-opensubtitles-v3-provider.ts:154`: corrigir `isHash` para `q.hashQuery && entry.m === 'h'` (não promover entradas com `entry.m === undefined` para `confidence: 'exact'` e `+130` pontos!).
5. **Verificação defensiva de `SxxExx` em metadados de séries**: quando o candidato externo informar `releaseName`/`filename` com padrão explícito `S(\d{1,2})E(\d{1,3})` divergente de `(identity.season, identity.episode)`, rebaixar para `confidence: 'low'` (rejeitado pelo matcher) para evitar falsos positivos de provedores como SubDL ou OSv3.

---

## 4. D4 — SELEÇÃO DE PARES BILÍNGUES E PONTUAÇÃO CONJUNTA

### 4.1 Comparação Arquitetural Atual

| Dimensão | RosettaSubs | SubtitleMe |
|---|---|---|
| **Seleção de par pré-download** | `selectBestCompanion()` (`providers/index.ts:266`): fixa `primaryCandidates[0]` e busca no secundário por `hashMatch` ou igualdade textual exata de `releaseName`. Gera **1** par. | `matchBilingualPair()` (`top 5 x top 5`) e `selectRankedCandidatePairs()` (`top 6 x top 6`, até **5** pares distintos em 2 passadas) usando `scoreCandidate(p) + scoreCandidate(s) + 0.65 * max(0, computeReleaseSimilarity(pRel, sRel))`. |
| **Alinhamento temporal** | `mergeDualSrt()` emparelha cue a cue por maior overlap (`>= 100ms` ou `>= 20%`), sem correção de offset global ou FPS. | `auto-sync.ts`: histograma multi-escala (FPS `23.976`/`24`/`25`), regressão linear de drift, snapping `380ms`, `computeCueSyncPercent()` (0..100%) + `mergeSubtitleTracks()` por união de fronteiras. |
| **Ordenação pós-download** | Nenhuma (apenas 1 par). | Modo Studio (`subtitles-handler.ts:186`): ordena pares gerados por `(hasSyncAddon desc, syncPercent desc)`. |

### 4.2 Métricas Comprovadamente Disponíveis para Pontuação Conjunta

Sem inventar métricas indisponíveis, separamos claramente o que existe **antes** do download e **depois** do download/parse:

**Fase 1 — Pré-download (metadados já presentes em `SubtitleDiscoveryCandidate`):**
- `origin` (`local` vs `external`) — disponível.
- `syncedByAddon` e `moviehashMatch` — disponíveis.
- `releaseScore` (vídeo vs candidato) e `coReleaseSimilarity` (primário vs secundário) — disponíveis.
- `language` (exato vs eventual fallback controlado `pt-BR <-> pt-PT`) — disponível.
- `downloadCount` (OpenSubtitles v1) — disponível quando fornecido.
- `hearingImpaired` (disponível em OSv1 e SubDL, ainda não exposto em `SubtitleDiscoveryCandidate.metadata`).

**Fase 2 — Pós-download / Pós-parse (dados já computados em `SubtitleFileService` / `auto-sync.ts`):**
- **Disponibilidade efetiva do arquivo** (`loadAsset()` não nulo e não vazio) — já verificado em `discovery-orchestrator.ts`.
- **Sobreposição temporal (`syncPercent`: 0..100)** — já computado por `computeCueSyncPercent()` (`auto-sync.ts:72`).
- **Quantidade de cues (`parsedPrimary.cues.length`, `parsedSecondary.cues.length`)** — já disponível após `parseSubtitle()` (`subtitle-file-service.ts:459-467`).
- **Duração coberta (`lastCue.end - firstCue.start`)** — diretamente derivável de `parsed*.cues` já em memória (sem custo extra).

### 4.3 Proposta de Evolução para Seleção de Pares (P2)

1. **Sanidade pós-parse (cue count & span ratio)**: se um par apresentar razão extrema de cues (ex.: uma trilha com `< 20` cues enquanto a outra tem `> 400`, típico de arquivo truncado ou aviso) ou `syncPercent < 35%` mesmo após `autoSync`, rebaixá-lo abaixo de pares saudáveis no ranking final (e, no modo single-pair, tentar o próximo par candidato do buffer antes de entregar um par quebrado).
2. **Co-release em `selectRankedCandidatePairs` com hash conjunto**: adicionar pequeno bônus quando **ambos** os candidatos do par possuem `moviehashMatch === true` (sinal forte de mesma cópia física do vídeo).
3. **Filtro/preferência opcional de `hearingImpaired`**: expor `hearingImpaired?: boolean` em `SubtitleDiscoveryCandidate.metadata` (preenchido por OSv1 e futuro SubDL) e permitir preferência suave (não excludente quando só existe HI) para evitar poluição visual `[music playing]` em legendas bilíngues de estudo.
4. **Rótulo compacto de release no menu Stremio**: inspirar-se no conceito de `summarizeRelease()` para enriquecer opcionalmente os rótulos multi-par (ex.: `Dual EN+PT-BR 1 (OS/OS · WEB-DL) · 94%`), facilitando a escolha manual do usuário.
