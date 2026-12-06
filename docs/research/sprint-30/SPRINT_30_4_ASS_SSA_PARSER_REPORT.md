# SPRINT 30.4 — ASS/SSA SUBTITLE PARSER REPORT

**Data:** 05/12/2026  
**Escopo:** `@subtitleme/subtitle-parser`, `@subtitleme/shared-types`, `apps/stremio-addon` (integração SubDL)  
**Escopo Funcional:** Parsing e normalização textual de Advanced SubStation Alpha (`.ass`) e SubStation Alpha (`.ssa`) para descoberta, sincronização e merge bilíngue — **não implementa renderização visual completa ASS/SSA**.

---

## 1. Resumo da Implementação

A Sprint 30.4 adicionou suporte nativo de detecção de formato e parsing textual de arquivos `.ass` e `.ssa` ao pacote `@subtitleme/subtitle-parser`, seguindo integralmente a API pública e o modelo de diagnósticos já adotados pelos parsers SRT e WebVTT. O provedor SubDL (`SubdlDiscoveryProvider`) foi integrado para encaminhar arquivos `.ass` e `.ssa` (tanto via `unpack_files` quanto extraídos de `.zip`) ao dispatcher de parsing, validando parseabilidade antes de disponibilizar o ativo para sincronização e merge bilíngue.

---

## 2. Arquivos Criados

- `packages/subtitle-parser/src/ass-parser.ts` — Parser dedicado de ASS/SSA (`parseAss`, `normalizeAssText`, `MAX_ASS_INPUT_BYTES`, `AssParseOptions`, `NormalizedAssTextResult`).
- `packages/subtitle-parser/tests/ass-parser.test.ts` — Suíte de 10 testes cobrindo detecção, parsing básico, formato dinâmico, timestamps, normalização de texto/tags, desenhos vetoriais, robustez, encoding e compatibilidade com `mergeSubtitleTracks`.
- `docs/research/sprint-30/SPRINT_30_4_ASS_SSA_PARSER_REPORT.md` — Este relatório técnico.

---

## 3. Arquivos Modificados

- `packages/shared-types/src/subtitle.ts` — Ampliação de `SubtitleFormat` para `'srt' | 'vtt' | 'ass' | 'ssa'`, novos códigos de diagnóstico (`INPUT_TOO_LARGE`, `MISSING_EVENTS_SECTION`, `INVALID_EVENTS_FORMAT`, `VECTOR_DRAWING_STRIPPED`) e campos opcionais de script em `SubtitleParseMetadata` (`scriptType`, `playResX`, `playResY`).
- `packages/subtitle-parser/src/timestamp.ts` — Adição de `parseAssTimestamp` e suporte a `'ass'`/`'ssa'` em `normalizeTimestamp` e `formatTimestamp`.
- `packages/subtitle-parser/src/detect-format.ts` — Detecção estrutural de ASS e SSA com precedência de evidência estrutural sobre extensão de arquivo e retorno explícito `null` para entradas vazias ou irreconhecíveis.
- `packages/subtitle-parser/src/index.ts` — Inclusão de `'ass'` e `'ssa'` em `SUPPORTED_SUBTITLE_FORMATS`, despacho em `parseSubtitle` e exportação dos novos símbolos.
- `apps/stremio-addon/src/discovery/subdl-discovery-provider.ts` — Suporte a `.ass`/`.ssa` em `selectZipEntryForIdentity`, `buildCandidates` e `downloadSubtitleAsset`, delegando detecção para `detectSubtitleFormat` e validando parseabilidade com `parseSubtitle` antes de retornar o ativo.
- `apps/stremio-addon/tests/subdl-provider.test.ts` — Novo teste de integração de ponta a ponta (SubDL `.ass` direto + `.ssa` via ZIP + rejeição de `.ass` corrompido e `.idx` + entrega bilíngue via `SubtitleFileService`).
- `tests/unit/foundation.test.ts` e `tests/unit/vtt-parser.test.ts` — Atualização das asserções de `SUPPORTED_SUBTITLE_FORMATS` para `['srt', 'vtt', 'ass', 'ssa']`.

---

## 4. Formatos Reconhecidos

- `srt` (SubRip)
- `vtt` (WebVTT)
- `ass` (Advanced SubStation Alpha v4.00+)
- `ssa` (SubStation Alpha v4.00)

A detecção em `detectSubtitleFormat` prioriza evidências estruturais confiáveis (`WEBVTT`, `[Events]` + `[Script Info]`/`Format:`/`Dialogue:`, linhas de timestamp SRT/VTT) sobre a extensão do arquivo. Arquivos vazios, compostos apenas por espaços ou INI arbitrários sem estrutura de legenda retornam `null`.

---

## 5. Estrutura ASS/SSA Suportada

- `[Script Info]`: interpreta `ScriptType`, `PlayResX`, `PlayResY`; ignora comentários `;` e `!:`.
- `[V4 Styles]` e `[V4+ Styles]`: identifica variante (`ssa` vs `ass`) e registra linhas `Style:` em `metadata.styles` (com limite de 256 linhas).
- `[Events]`: interpreta `Format:`, `Dialogue:` e contabiliza `Comment:` em `metadata.notesCount` (nunca exibido como cue).
- Seções desconhecidas (`[Fonts]`, `[Graphics]`, `[Aegisub Project Garbage]`, etc.): ignoradas com segurança sem interromper o parsing.

---

## 6. Estratégia de Parsing Dinâmico

O parser não assume ordem fixa de colunas em `Dialogue:`:
- Lê a linha `Format:` dentro de `[Events]` e mapeia dinamicamente os índices de `Start`, `End` e `Text` (suportando `Layer`, `Marked`, ordem customizada e omissão de campos opcionais).
- Exige `Start`, `End` e `Text`, com `Text` na última posição para preservar integralmente todas as vírgulas contidas no texto da legenda.
- Divide cada `Dialogue:` em exatamente `N - 1` vírgulas (`splitDialogueFields`), mantendo todo o restante da linha intacto como `Text`.
- Formatos duplicados válidos geram aviso (`INVALID_EVENTS_FORMAT` severity `warning`); formatos duplicados malformados geram erro sem sobrescrever um formato válido anterior.

---

## 7. Conversão de Timestamps

- `parseAssTimestamp` interpreta `H:MM:SS.cc` (incluindo horas com 1 a 3 dígitos, ex.: `12:34:56.99` e `100:00:00.00`).
- Converte centésimos `cc` (`00..99`) para milissegundos inteiros exatos (`cc * 10`), sem aritmética de ponto flutuante.
- Valida `0 <= minutos <= 59`, `0 <= segundos <= 59`, `0 <= cc <= 99`; rejeita negativos, `NaN`, incompletos e timestamps com mais de 2 dígitos fracionários.
- Eventos com `end < start` são rejeitados (`INVALID_TIMESTAMP_ORDER`); eventos com `end === start` são rejeitados por padrão (`ZERO_DURATION_CUE`), respeitando `allowZeroDuration: true` como nos parsers SRT/VTT.

---

## 8. Normalização de Texto e Tags

`normalizeAssText` executa uma varredura linear `O(N)` sem backtracking catastrófico:
- Remove blocos de override `{...}` (ex.: `{\i1}`, `{\b1}`, `{\pos(320,240)}`, `{\an8}`), incluindo tratamento seguro de tags incompletas `{\...` sem fechamento.
- `\N` → quebra de linha real (`\n`).
- `\n` → espaço normal (`' '`), conforme o comportamento de quebra suave (soft wrap) da especificação ASS/SSA.
- `\h` → espaço não separável (`\u00A0`), compatível com `SubtitleCue` e já utilizado no pipeline do SubtitleMe.
- Preserva vírgulas, acentuação, Unicode e blocos multilinha; remove blocos executáveis `<script>`/`<style>` se presentes.

---

## 9. Tratamento de Desenhos Vetoriais

- Uma máquina de estados acompanha o nível de desenho (`drawingLevel`) via `/\\p(\d+)(?![a-zA-Z])/g` dentro de `{...}`, garantindo que tags como `\pos(...)` e `\pbo` nunca disparem modo de desenho.
- Todo conteúdo entre `{\p1}` (ou `{\pN}`, `N > 0`) e `{\p0}` (ou fim da linha) é descartado com diagnóstico informativo `VECTOR_DRAWING_STRIPPED`.
- Suporta texto antes, depois e alternado com desenhos.
- Eventos compostos exclusivamente por desenho vetorial não geram cue vazia.

---

## 10. Metadados Preservados e Descartados

- **Preservados em `SubtitleParseMetadata`:** `hasBom`, `lineEnding`, `totalBlocks`, `skippedBlocks`, `header`, `scriptType`, `playResX`, `playResY`, `styles` (linhas `Style:`), `notesCount` (contagem de `Comment:`).
- **Descartados na normalização para `SubtitleCue`:** `Layer`, `Marked`, `Style`, `Name`, `MarginL`, `MarginR`, `MarginV`, `Effect` e overrides visuais inline (`{\pos}`, `{\c}`, `{\fn}`, etc.), preservando o contrato enxuto `{ id, start, end, text }` sem ampliar desnecessariamente o modelo público.

---

## 11. Estratégia de Tolerância a Erros

- **Arquivo inválido (`status: 'error'`):** entrada vazia (`EMPTY_INPUT`), acima do limite de 5 MiB (`INPUT_TOO_LARGE`), ausência de `[Events]` (`MISSING_EVENTS_SECTION`), ausência ou invalidez de `Format:` (`INVALID_EVENTS_FORMAT`), ou zero cues válidas resultantes.
- **Evento inválido (recuperação segura):** linhas `Dialogue:` com menos campos que o declarado (`MALFORMED_CUE_BLOCK`) ou timestamps inválidos/invertidos são contabilizadas em `skippedBlocks` com erro estruturado sem impedir a recuperação dos eventos válidos seguintes (`status: 'success-with-warnings'`).
- **Evento ignorado:** `Comment:`, linhas `;` e eventos exclusivamente vetoriais são ignorados de forma limpa.

---

## 12. Integração com o Dispatcher

`parseSubtitle` e `createSubtitleParser()` agora declaram `SUPPORTED_SUBTITLE_FORMATS = ['srt', 'vtt', 'ass', 'ssa']` e despacham `'ass'`/`'ssa'` para `parseAss` automaticamente ou por formato explícito, preservando 100% do comportamento de `parseSrt` e `parseVtt`. Fluxos baseados em bytes continuam usando `decodeSubtitleBytes` antes do parsing, sem duplicação de lógica de encoding.

---

## 13. Integração com SubDL

- `SubdlDiscoveryProvider` aceita `srt`, `vtt`, `ass` e `ssa` em `unpack_files`, URLs diretas e entradas de `.zip` (`selectZipEntryForIdentity`), mantendo bloqueio de extensões não suportadas (ex.: `.idx`, `.sub`, `.rar`, `.exe`).
- `downloadSubtitleAsset` decodifica bytes via `decodeSubtitleBytes`, detecta formato via `detectSubtitleFormat` e valida parseabilidade via `parseSubtitle` antes de devolver um `RawSubtitleAsset` — garantindo que arquivos ASS/SSA malformados nunca sejam marcados como prontos para entrega.

---

## 14. Compatibilidade com Sincronização e Merge

- Eventos fora de ordem são ordenados cronologicamente (`start` ascendente, `end` ascendente, ordem de origem ascendente) antes da validação final (`validateCues`).
- `apps/stremio-addon/src/delivery/auto-sync.ts` e `packages/subtitle-core/src/subtitle-merger.ts` **não foram alterados**.
- Compatibilidade verificada com `mergeSubtitleTracks`, `computeCueSyncPercent`, `alignCuesToAnchor`, `evaluateBilingualPairQuality` e `SubtitleFileService.generateCombinedVtt`.

---

## 15. Testes Executados

| Comando | Resultado | Detalhes |
| --- | --- | --- |
| `pnpm typecheck` | **PASS** | 0 erros em todos os pacotes e apps do monorepo (`shared-types`, `subtitle-core`, `subtitle-parser`, `subtitle-renderer`, `subtitle-storage`, `subtitle-sync`, `stremio-addon`, `landing-page`, `chrome-extension`). |
| `pnpm lint` | **PASS** | 0 erros e 0 avisos (`eslint .`). |
| `packages/subtitle-parser/tests/ass-parser.test.ts` | **PASS (10/10)** | Detecção de formato, parsing ASS/SSA, `Format:` dinâmico, timestamps, tags, desenhos vetoriais, robustez, 5.000 eventos, limite de tamanho, Windows-1252 e `mergeSubtitleTracks` (76ms). |
| `apps/stremio-addon/tests/subdl-provider.test.ts` | **PASS (7/7)** | Inclui o novo teste de integração `.ass` (direto) + `.ssa` (ZIP) + rejeição de `.ass` corrompido e `.idx` + entrega bilíngue via `SubtitleFileService`. |
| `pnpm test` (suíte completa) | **43/44 arquivos PASS** (`226 passed`, `1 skipped`, `2 failed` preexistentes) | Duração total 32.76s. |

---

## 16. Resultado da Regressão

- **Evolução vs. Sprint 30.3:** `215 → 226` testes aprovados (+11 novos testes), mantendo exatamente as mesmas **2 falhas preexistentes de ambiente headless Linux** em `apps/stremio-addon/tests/release-readiness.test.ts` (`VaultUnavailableError: linux-secret-service` e `dist/index.mjs` não pré-compilado).
- **Suítes críticas preservadas (100% PASS):**
  - `tests/unit/srt-parser.test.ts` (10/10)
  - `tests/unit/vtt-parser.test.ts` (11/11)
  - `tests/unit/timestamp.test.ts` (4/4)
  - `tests/unit/encoding.test.ts` (3/3)
  - `tests/unit/foundation.test.ts` (4/4)
  - `tests/unit/subtitle-core.test.ts` (7/7)
  - `tests/unit/subtitle-sync.test.ts` (3/3)
  - `apps/stremio-addon/tests/network-reliability.test.ts` (20/20)
  - `apps/stremio-addon/tests/safe-zip-extractor.test.ts` (3/3)
  - `apps/stremio-addon/tests/subdl-provider.test.ts` (7/7)
  - `apps/stremio-addon/tests/release-matching-and-pair-quality.test.ts` (8/8)
  - `apps/stremio-addon/tests/subtitle-discovery.test.ts` (5/5)
  - `apps/stremio-addon/tests/stremio-addon.test.ts` (5/5)

---

## 17. Limitações Conhecidas

- Esta sprint cobre estritamente **parsing e normalização textual** de ASS/SSA; posicionamento absoluto (`\pos`), karaokê frame-a-frame (`\k`), fontes embutidas (`[Fonts]`) e renderização vetorial (`\p1`) não são renderizados visualmente.
- Metadados por evento (`Style`, `Name`, `Layer`, `Margins`, `Effect`) são descartados na conversão para `SubtitleCue`.

---

## 18. Riscos Residuais

- Arquivos SSA muito antigos que usem formatação fora do padrão sem linha `Format:` em `[Events]` serão rejeitados com `INVALID_EVENTS_FORMAT` (comportamento intencional para evitar parsing heurístico inseguro).
- As 2 falhas preexistentes de ambiente headless Linux em `apps/stremio-addon/tests/release-readiness.test.ts` permanecem idênticas aos baselines das Sprints 30.1, 30.2 e 30.3.
