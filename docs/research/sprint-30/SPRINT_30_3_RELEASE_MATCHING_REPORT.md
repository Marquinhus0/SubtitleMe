# SPRINT 30.3 — RELATÓRIO DE IMPLEMENTAÇÃO: RELEASE MATCHING & BILINGUAL PAIR QUALITY

**Projeto:** SubtitleMe (`Marquinhus0/SubtitleMe`)  
**Componente:** Stremio Addon (`apps/stremio-addon`)  
**Tipo:** Implementation + Tests + Documentation

---

## 1. Resumo das Mudanças

A Sprint 30.3 evoluiu a identificação de releases, a explicabilidade do scoring de candidatos e a validação conservadora pós-parse da qualidade dos pares bilíngues, preservando integralmente o motor de sincronização (`delivery/auto-sync.ts`), o merge por união de fronteiras (`subtitle-merger.ts`), a seleção de até 5 pares e todos os contratos das Sprints 30.1 e 30.2.

---

## 2. Arquivos Criados

- `apps/stremio-addon/src/discovery/pair-quality.ts`
- `apps/stremio-addon/tests/release-matching-and-pair-quality.test.ts`
- `docs/research/sprint-30/SPRINT_30_3_RELEASE_MATCHING_REPORT.md`

---

## 3. Arquivos Modificados

- `apps/stremio-addon/src/discovery/release-similarity.ts`
- `apps/stremio-addon/src/discovery/subtitle-matcher.ts`
- `apps/stremio-addon/src/discovery/opensubtitles-discovery-provider.ts` (exposição de `attrs.hearing_impaired` em `metadata.hearingImpaired`)
- `apps/stremio-addon/src/delivery/subtitle-file-service.ts` (exposição de `pairQuality` em `GeneratedSubtitleDelivery`)
- `apps/stremio-addon/src/addon/subtitles-handler.ts` (rebaixamento conservador de pares `suspect` abaixo de pares `good` no modo multi-par)
- `apps/stremio-addon/src/index.ts` (exportação pública dos novos helpers/tipos)

---

## 4. Estratégia de Extração de Release Groups

`extractReleaseGroup(raw)` em `release-similarity.ts`:
1. Remove extensões de mídia/legenda (`.mkv`, `.mp4`, `.srt`, `.vtt`, `.ass`, etc.) e tags finais entre colchetes (`[eztv]`, `-[...]`).
2. Verifica sufixo `-GROUP` (`/-([a-zA-Z0-9]{2,16})$/`): aceita somente se o token não for puramente numérico e **não** pertencer à denylist `GENERIC_GROUP_TOKENS`.
3. Fallback por token completo contra `KNOWN_GROUPS` (30 grupos consolidados de cena/P2P como `yify`, `yts`, `rarbg`, `psa`, `flux`, `ntb`, `sparks`, `evo`, `galaxyrg`, `ethel`, `amiable`, `geckos`, `ctrlhd`, `drones`, `ion10`, `tigole`, `qxr`, `vyndros`, `cmrg`, `fgt`, `framestor`, etc.) para cobrir nomes separados por pontos/espaços (`Movie.1080p.BluRay.YIFY.srt`).
4. Retorna `null` quando não há evidência suficiente (nunca inventa grupo).

---

## 5. Tokens Genéricos Excluídos (`GENERIC_GROUP_TOKENS`)

Denylist documentada em `release-similarity.ts` cobrindo:
- **Codecs/bit-depth**: `x264`, `x265`, `h264`, `h265`, `hevc`, `avc`, `xvid`, `divx`, `av1`, `vp9`, `10bit`, `8bit`.
- **Resoluções/HDR**: `480p`, `720p`, `1080p`, `1440p`, `2160p`, `4k`, `uhd`, `hdr`, `hdr10`, `dovi`, `dv`, `sdr`.
- **Distribuição/fonte**: `web`, `dl`, `webdl`, `webrip`, `bluray`, `bdrip`, `brrip`, `remux`, `hdtv`, `dvdrip`, `cam`, `hdcam`, `ts`, `hdts`, `tc`, `scr`, `dvdscr`, `rip`.
- **Áudio/plataformas/edições/idiomas**: `aac`, `ac3`, `eac3`, `ddp5`, `dts`, `atmos`, `amzn`, `nf`, `dsnp`, `atvp`, `hmax`, `extended`, `unrated`, `directors`, `dual`, `dublado`, `eng`, `por`, `pob`, `hi`, `sdh`, `forced`.

Elimina falsos positivos clássicos como `Movie.2024.1080p.WEB-DL.mkv` (que antes extraía `dl`) e `Movie.2024.BluRay-x264.srt` (que antes extraía `x264`).

---

## 6. Atributos de Release Reconhecidos (`extractReleaseAttributes`)

Todos extraídos por **token completo** (nunca substring arbitrária — ex.: `Camera`, `Cats`, `Info`, `Watch` não disparam falsos positivos de `CAM`, `TS`, `NF`, `TC`):
- **Qualidade baixa (`low_quality`)**: `cam`, `hdcam`, `camrip`, `hdts`, `ts`, `telesync`, `telecine`, `tc`, `screener`, `scr`, `dvdscr`, `workprint`.
- **Resolução**: `480p`, `720p`, `1080p`, `1440p`, `2160p` (normalizando `4k` e `uhd` -> `2160p`).
- **Formato de distribuição / família**: `web-dl`, `webrip` (família `web`); `bluray`, `bdrip` (família `bluray`); `hdtv` (`hdtv`); `dvdrip` (`dvd`); `cam_screener`.
- **Edição**: `extended`, `directors_cut` (`Director's Cut` / `directors`), `remastered`, `unrated`, `theatrical`, `imax`, `proper`, `repack`.
- **Plataforma**: `amzn` (`amazon`), `nf` (`netflix`), `dsnp`, `hmax`, `atvp`, `pcok`, `hulu`, `cr`.

---

## 7. Estratégia de Scoring e Explicabilidade

`explainReleaseSimilarity()` retorna `{ score, factors, videoAttributes, candidateAttributes }` (clamp `[-30, +80]`) e `explainCandidateScore()` retorna `{ total, components, reasons }`:
- **Penalização vs Rejeição de CAM/SCREENER**: aplica `-25` mesmo sem `videoFilename` (e evita dupla penalização quando comparado a WEB-DL/BluRay). Candidato é **penalizado, não rejeitado**, preservando fallback quando só existe legenda CAM.
- **Sinais fortes**: família de fonte igual (`+30`) / diferente (`-20`), edição igual (`+25`) / divergente (`-25`, exceto `theatrical` como padrão não marcado), plataforma igual (`+18`) / diferente (`-8`), release group igual (`+25`) / diferente (`-4`).
- **Sinais fracos**: resolução igual (`+5`; divergente `0` pois não altera timing), token overlap (`min(shared * 2, 14)`).
- **Ausência != incompatibilidade**: atributos ausentes contribuem `0`.
- **Dominância de hash forte**: `moviehashMatch` concede `+130` + `confidence: 'exact'` (`+25` sobre `'high'`, total `+155`), estritamente superior a toda a amplitude do release score (`[-30, +80]`, máximo `110`), garantindo que sinais fracos jamais anulem um hash verificado.

---

## 8. Evidências de Qualidade Pós-Parse (`pair-quality.ts`)

`evaluateBilingualPairQuality(primaryCues, secondaryCues, syncPercent?)`:
- **`invalid`**: apenas quando uma das trilhas tem `0` cues.
- **`suspect`** (conservador — **rebaixa no ranking, nunca descarta automaticamente**):
  - Trilhas curtas (`minCues < 10`): somente se `syncPercent === 0`.
  - Trilhas longas (`minCues >= 10`): se `syncPercent < 35` OU truncamento extremo (`cueCountRatio < 0.15` E `spanRatio < 0.25`).
- **`good`**: pares saudáveis, incluindo pares curtos e pares legítimos com ritmos/contagens de cues diferentes (ex.: 60 vs 40 cues com sobreposição alta).

---

## 9. Estratégia de Hash Conjunto

`JOINT_HASH_COMPATIBILITY_BONUS = 20` em `subtitle-matcher.ts`: aplicado em `computeJointPairScore()` **somente** quando ambos `primary.metadata.moviehashMatch === true` e `secondary.metadata.moviehashMatch === true`. Ausência de hash contribui `0` (nunca penaliza nem infere hash de nome de arquivo).

---

## 10. Preferência HI / Não-HI

`SOFT_HI_TIEBREAKER_PENALTY = -3` em `explainCandidateScore()` quando `metadata.hearingImpaired === true` (populado por OpenSubtitles v1 e SubDL):
- Nunca exclui legendas HI nem altera compatibilidade de idioma.
- Menor que resolução (`+5`), plataforma (`+18`), grupo (`+25`), fonte (`+30`) e hash (`+130`), atuando estritamente como desempate suave.

---

## 11. Compatibilidade com Sincronização Existente

- `apps/stremio-addon/src/delivery/auto-sync.ts` e `packages/subtitle-core/src/subtitle-merger.ts` **não foram alterados**.
- Detecção de FPS, alinhamento multi-escala, regressão linear, snapping `380ms`, offsets, merge por união de fronteiras e seleção de até 5 pares foram 100% preservados.

---

## 12. Testes e Resultados

Comandos executados após a versão final do código e dos testes:

| Comando | Resultado | Detalhes |
| --- | --- | --- |
| `pnpm typecheck` | **PASS** | 0 erros em todos os 8 pacotes/apps do monorepo (`shared-types`, `subtitle-core`, `subtitle-parser`, `subtitle-renderer`, `subtitle-storage`, `subtitle-sync`, `stremio-addon`, `landing-page`, `chrome-extension`). |
| `pnpm lint` | **PASS** | 0 erros e 0 avisos (`eslint .`). |
| `pnpm vitest run apps/stremio-addon/tests/release-matching-and-pair-quality.test.ts` | **PASS (8/8)** | Todos os 8 cenários da Sprint 30.3 (6.1, 6.2 e 6.3) aprovados em 35ms. |
| `pnpm test` (suíte completa) | **42/43 arquivos PASS** (`215 passed`, `1 skipped`, `2 failed` preexistentes) | Regressão zero. As 2 falhas são exclusivamente as falhas preexistentes de ambiente headless Linux em `apps/stremio-addon/tests/release-readiness.test.ts` (`VaultUnavailableError: linux-secret-service` e `dist/index.mjs` não pré-compilado), idênticas aos baselines das Sprints 30.1 e 30.2. |

Principais suítes relacionadas verificadas na regressão:
- `apps/stremio-addon/tests/release-matching-and-pair-quality.test.ts`: **8/8 passed**
- `apps/stremio-addon/tests/subtitle-discovery.test.ts`: **5/5 passed**
- `apps/stremio-addon/tests/network-reliability.test.ts`: **20/20 passed**
- `apps/stremio-addon/tests/safe-zip-extractor.test.ts`: **3/3 passed**
- `apps/stremio-addon/tests/subdl-provider.test.ts`: **6/6 passed**
- `apps/stremio-addon/tests/stremio-addon.test.ts`: **5/5 passed**
- `apps/stremio-addon/tests/dualsubs-replication.test.ts`: **2/2 passed**
- `tests/unit/subtitle-core.test.ts`: **7/7 passed**
- `tests/unit/subtitle-sync.test.ts`: **3/3 passed**

---

## 13. Limitações Conhecidas

- OpenSubtitles v3 (`opensubtitles-v3.strem.io`) não expõe flag estruturada `hearing_impaired` no JSON público; a preferência suave não-HI atua onde há evidência confiável (OpenSubtitles v1 e SubDL).
- As 2 falhas preexistentes de ambiente headless em `release-readiness.test.ts` permanecem idênticas aos baselines das Sprints 30.1 e 30.2.

---

## 14. Riscos Residuais

- Títulos muito raros contendo tokens exatos como `TS` ou `TC` isolados (ex.: sigla do título) podem receber penalização de qualidade caso apareçam sem outro contexto de fonte; como a regra é penalização (`-25`) e não rejeição, o candidato continua elegível como fallback.

---

## 15. Pendências

- Nenhuma pendência bloqueante para a Sprint 30.3.
- Sprint 30.4 (parser de entrada `.ass`/`.ssa` em `@subtitleme/subtitle-parser`) permanece pendente de aprovação.
