# SPRINT 29.5A — POST-HARDENING SMOKE TEST & CONSOLIDATION READINESS

**Projeto:** SubtitleMe (TypeScript + pnpm + Vue 3 + Vite — Extensão Chrome Manifest V3)  
**Branch:** `sprint-29-4-hardening`  
**HEAD:** `d3e62f2119472f526222be1e343a29f109b6df1b`  
**Data:** 2026-11-28  
**Decisão atual de prontidão:** **`READY`** (todos os 18 cenários manuais de smoke test em Netflix, Prime Video e Max foram executados e aprovados pelo proprietário; integridade automatizada e de releases históricos 100% PASS).

---

## 1. Estado Git inicial e final

| Item | Estado inicial (pré-auditoria) | Estado final (pós-relatório) |
| :--- | :--- | :--- |
| Branch ativa | `sprint-29-4-hardening` | `sprint-29-4-hardening` |
| HEAD | `d3e62f2119472f526222be1e343a29f109b6df1b` | `d3e62f2119472f526222be1e343a29f109b6df1b` |
| Arquivos modificados (`M`) | 15 | 15 |
| Arquivos não rastreados (`??`, `-uall`) | 86 | 87 (+`docs/SPRINT_29_5A_SMOKE_TEST.md`) |
| Operações Git destrutivas ou de publicação | Nenhuma | Nenhuma |
| Alterações de código de produção / Manifest | Nenhuma | Nenhuma |

### Confirmação de correspondência do build local (`apps/chrome-extension/dist`)
Todos os artefatos de build da extensão foram gerados **após** a última modificação de código-fonte da Sprint 29.4:

| Artefato | Tamanho | Última escrita (horário local) | Status |
| :--- | ---: | :--- | :--- |
| `apps/chrome-extension/src/content/main-observer-lifecycle.ts` | 3.541 B | `2026-11-28 23:02:37` | Fonte |
| `apps/chrome-extension/src/content/max-bridge.ts` | 10.778 B | `2026-11-28 23:02:40` | Fonte |
| `apps/chrome-extension/src/content/prime-video-main-observer.ts` | 13.808 B | `2026-11-28 23:04:40` | Fonte |
| `apps/chrome-extension/dist/content/index.js` | 81.492 B | `2026-11-28 23:07:14` | **Atualizado** |
| `apps/chrome-extension/dist/content/netflix-main.js` | 7.684 B | `2026-11-28 23:07:15` | **Atualizado** |
| `apps/chrome-extension/dist/content/prime-video-main.js` | 5.237 B | `2026-11-28 23:07:15` | **Atualizado** |
| `apps/chrome-extension/dist/content/max-main.js` | 8.393 B | `2026-11-28 23:07:15` | **Atualizado** |

---

## 2. Smoke test manual — Resultado por plataforma

> **Validação real confirmada pelo proprietário:** Todos os 18 cenários manuais abaixo foram executados e aprovados (**PASS**) pelo proprietário utilizando o build atual (`apps/chrome-extension/dist`) antes da consolidação local (Sprint 29.5B).

### 2.1 Netflix

| ID | Cenário | Status | Evidência / Observações |
| :--- | :--- | :--- | :--- |
| `SMK-NF-01` | A extensão é ativada normalmente | **PASS** | Aprovado pelo proprietário em conta Netflix real. |
| `SMK-NF-02` | As duas legendas aparecem simultaneamente | **PASS** | Aprovado pelo proprietário em conta Netflix real. |
| `SMK-NF-03` | A troca de episódio não mantém legendas do título anterior | **PASS** | Aprovado pelo proprietário em conta Netflix real. |
| `SMK-NF-04` | Navegação back/forward não duplica observers (`AUD-29.3-03`) | **PASS** | Aprovado pelo proprietário em conta Netflix real. |
| `SMK-NF-05` | Sincronização correta após pausar, retomar e seek | **PASS** | Aprovado pelo proprietário em conta Netflix real. |
| `SMK-NF-06` | Sem erros relevantes no console | **PASS** | Aprovado pelo proprietário em conta Netflix real. |

### 2.2 Prime Video

| ID | Cenário | Status | Evidência / Observações |
| :--- | :--- | :--- | :--- |
| `SMK-PV-01` | As duas legendas aparecem simultaneamente | **PASS** | Aprovado pelo proprietário em conta Prime Video real. |
| `SMK-PV-02` | Fechar o player e abrir outro conteúdo não reaproveita faixas anteriores (`AUD-29.3-02`) | **PASS** | Aprovado pelo proprietário em conta Prime Video real. |
| `SMK-PV-03` | A troca de episódio mantém a sessão correta | **PASS** | Aprovado pelo proprietário em conta Prime Video real. |
| `SMK-PV-04` | Evento de reset não deixa supressão de legenda nativa ativada indevidamente | **PASS** | Aprovado pelo proprietário em conta Prime Video real. |
| `SMK-PV-05` | Respostas assíncronas antigas não reaparecem após troca de conteúdo (`sessionEpoch`) | **PASS** | Aprovado pelo proprietário em conta Prime Video real. |
| `SMK-PV-06` | Sem erros relevantes no console | **PASS** | Aprovado pelo proprietário em conta Prime Video real. |

### 2.3 Max / HBO Max

| ID | Cenário | Status | Evidência / Observações |
| :--- | :--- | :--- | :--- |
| `SMK-MX-01` | As duas legendas aparecem simultaneamente | **PASS** | Aprovado pelo proprietário em conta Max/HBO Max real. |
| `SMK-MX-02` | Sincronização correta durante a reprodução | **PASS** | Aprovado pelo proprietário em conta Max/HBO Max real. |
| `SMK-MX-03` | Navegação entre conteúdos não mantém faixas anteriores | **PASS** | Aprovado pelo proprietário em conta Max/HBO Max real. |
| `SMK-MX-04` | Mudanças de período e anúncios (SSAI), quando presentes, não causam dessincronização perceptível | **PASS** | Aprovado pelo proprietário em conta Max/HBO Max real. |
| `SMK-MX-05` | Não há duplicação de observers após navegação (`AUD-29.3-03`) | **PASS** | Aprovado pelo proprietário em conta Max/HBO Max real. |
| `SMK-MX-06` | Sem erros relevantes no console | **PASS** | Aprovado pelo proprietário em conta Max/HBO Max real. |

---

## 3. Evidências disponíveis (Baseline automatizado pré-smoke)

Todas as verificações automatizadas sobre o build atual (`apps/chrome-extension/dist`) foram concluídas com sucesso na Sprint 29.4 e permanecem válidas (nenhum arquivo de código foi alterado desde então):
- `corepack pnpm -r typecheck`: **PASS** (9/9 pacotes)
- `corepack pnpm lint`: **PASS** (0 erros, 0 warnings)
- `corepack pnpm test`: **PASS** — **52/52** arquivos Vitest, **272 passed | 1 skipped** (incluindo 14 testes unitários específicos de hardening em `tests/unit/sprint-29-4-hardening.test.ts`)
- `corepack pnpm -r build`: **PASS** (9/9 pacotes + 5 builds Vite da extensão Chrome)
- Suítes E2E: **7/7 PASS** (`qa-lab.mjs`, `qa-lab-shadow.mjs`, `qa-lab-iframes.mjs`, `qa-lab-adapters.mjs`, `chrome-extension.mjs`, `qa-lab-custom-renderer.mjs`, `qa-lab-prime-video.mjs`)

---

## 4. Cenários PENDING e justificativa

- **Total PENDING:** 0/18 (todos os 18 cenários foram aprovados pelo proprietário).

---

## 5. Checklist de integridade dos releases

| Verificação | Resultado | Evidência |
| :--- | :--- | :--- |
| Manifest histórico `v1.0.0` (dentro do ZIP) inalterado | **PASS** | `dist/release/subtitleme-chrome-v1.0.0.zip` intacto (SHA-256 verificado). |
| ZIP Chrome `v1.0.0` com SHA-256 original | **PASS** | `1AD6F228390B3CE17E77A4A863BABD2655D281F9F4B3A7AEC01D58DDC9DC0F99` |
| Tarball Stremio `v1.0.1` com SHA-256 original | **PASS** | `AE0C27694B609C9585266AF4A8F72F55A9E1412E78A58A1BE2C6061A08B40E5D` |
| Nenhuma nova permissão adicionada | **PASS** | `git diff apps/chrome-extension/public/manifest.json` contém apenas `optional_host_permissions` dos 4 domínios OTT já introduzidos nas Sprints 29.0–29.2 e auditados em `AUD-29.3-05`. |
| Nenhuma dependência externa ou backend introduzido | **PASS** | `git diff package.json` vazio; `git diff apps/chrome-extension/package.json` altera exclusivamente o script `build` para incluir `vite.{netflix,prime,max}.config.ts`. |
| Nenhum arquivo de release sobrescrito | **PASS** | `dist/release/` ausente de alterações em `git status --short`. |

---

## 6. Inventário completo do working tree (classificado por sprint e responsabilidade)

Total levantado por `git status --short -uall`: **15 arquivos modificados (`M`)** e **86 arquivos não rastreados (`??`)** (mais este relatório `docs/SPRINT_29_5A_SMOKE_TEST.md`).

### 6.1 Arquivos modificados (`M` — 15 arquivos)

| Arquivo | Sprint(s) | Responsabilidade |
| :--- | :--- | :--- |
| `apps/chrome-extension/package.json` | 29.0, 29.1, 29.2 | Script `build` para empacotar `netflix-main`, `prime-video-main` e `max-main` |
| `apps/chrome-extension/public/manifest.json` | 29.0, 29.1, 29.2 | `optional_host_permissions` para Netflix, Prime Video, Max/HBO Max (`ADR_001`) |
| `apps/chrome-extension/src/background/service-worker.ts` | 29.0, 29.1, 29.2 | Injeção opt-in em `world: MAIN` e consulta de permissões opcionais |
| `apps/chrome-extension/src/content/adapters/index.ts` | 29.0, 29.1, 29.2 | Registro dos adapters Netflix, Prime Video e Max |
| `apps/chrome-extension/src/content/overlay-manager.ts` | 29.1, 29.2 | Guard de `#dv-web-player` (Prime) e host fixo de viewport (Max) |
| `apps/chrome-extension/src/content/player-detector.ts` | 28.4 | Correção de detecção/estabilidade de player |
| `apps/chrome-extension/src/content/player-lifecycle.ts` | 28.4, 29.0, 29.1, 29.2 | Orquestração dual-local/híbrida + ciclo dos bridges OTT |
| `apps/chrome-extension/src/i18n/en.ts` | 29.0, 29.1, 29.2 | Textos de UI/opt-in em inglês |
| `apps/chrome-extension/src/i18n/pt-BR.ts` | 29.0, 29.1, 29.2 | Textos de UI/opt-in em português |
| `apps/chrome-extension/src/popup/App.vue` | 29.0, 29.1, 29.2 | Fluxo de opt-in por plataforma OTT no popup |
| `apps/chrome-extension/src/stores/subtitle.store.ts` | 28.4 | Correções de estado para experiência dual-subtitle |
| `packages/subtitle-parser/src/index.ts` | 29.0 | Exportação do parser TTML (`parseTtml`) |
| `tests/e2e/qa-lab.mjs` | 29.4 | Higiene QA (`AUD-29.3-06`): gravação de screenshot em `os.tmpdir()` |
| `tests/unit/multi-player-adapters.test.ts` | 29.0–29.2 | Atualização dos testes de seleção de adapters |
| `docs/screenshots/qa-lab-evidence.png` | **Resíduo 29.3** | **Avaliação especial na Seção 6.3** (não incluir em commit técnico) |

### 6.2 Arquivos não rastreados (`??` — 86 arquivos + este relatório)

- **Sprint 28.4 — Dual Subtitle Experience & ADR (3 arquivos):**
  - `docs/ADR_001_OTT_NATIVE_SUBTITLE_CAPTURE_POLICY.md`
  - `docs/SPRINT_28_4_DUAL_SUBTITLE_EXPERIENCE.md`
  - `tests/unit/dual-subtitle-experience.test.ts`
- **Sprint 29.0 — Netflix Native Dual Subtitles (7 arquivos):**
  - `packages/subtitle-parser/src/ttml-parser.ts`
  - `apps/chrome-extension/src/content/adapters/netflix-adapter.ts`
  - `apps/chrome-extension/src/content/netflix-bridge.ts`
  - `apps/chrome-extension/src/content/netflix-main-observer.ts`
  - `apps/chrome-extension/vite.netflix.config.ts`
  - `tests/unit/netflix-native-pilot.test.ts`
  - `docs/SPRINT_29_0_NETFLIX_NATIVE_DUAL_SUBTITLES.md`
- **Sprints 28.1 / 29.1 — Prime Video Native Dual Subtitles (9 arquivos):**
  - `apps/chrome-extension/src/content/adapters/prime-video-adapter.ts`
  - `apps/chrome-extension/src/content/prime-video-bridge.ts`
  - `apps/chrome-extension/src/content/prime-video-main-observer.ts`
  - `apps/chrome-extension/vite.prime.config.ts`
  - `tests/unit/prime-video-pilot.test.ts`
  - `tests/unit/prime-video-native-pilot.test.ts`
  - `tests/e2e/qa-lab-prime-video.mjs`
  - `tools/qa-lab/public/players/prime-video.html`
  - `docs/SPRINT_29_1_PRIME_VIDEO_NATIVE_DUAL_SUBTITLES.md`
- **Sprint 29.2 — Max / HBO Max Native Dual Subtitles (6 arquivos):**
  - `apps/chrome-extension/src/content/adapters/max-adapter.ts`
  - `apps/chrome-extension/src/content/max-bridge.ts`
  - `apps/chrome-extension/src/content/max-main-observer.ts`
  - `apps/chrome-extension/vite.max.config.ts`
  - `tests/unit/max-native-pilot.test.ts`
  - `docs/SPRINT_29_2_MAX_NATIVE_DUAL_SUBTITLES.md`
- **Sprint 29.4 — Hardening & Lifecycle (4 arquivos):**
  - `apps/chrome-extension/src/content/ott-bridge-utils.ts`
  - `apps/chrome-extension/src/content/main-observer-lifecycle.ts`
  - `tests/unit/sprint-29-4-hardening.test.ts`
  - `docs/SPRINT_29_4_HARDENING.md`
- **Sprints 28.0–29.5A — Pesquisa, Auditoria & Matriz (8 arquivos + este relatório):**
  - `docs/SPRINT_28_0_STREAMING_PLATFORM_RESEARCH.md`
  - `docs/SPRINT_28_1_1_NATIVE_SUBTITLE_FEASIBILITY.md`
  - `docs/SPRINT_28_1_PRIME_VIDEO_FEASIBILITY.md`
  - `docs/SPRINT_28_1_PRIME_VIDEO_IMPLEMENTATION.md`
  - `docs/SPRINT_28_2_MAX_NATIVE_SUBTITLE_FEASIBILITY.md`
  - `docs/SPRINT_28_3_NETFLIX_NATIVE_SUBTITLE_FEASIBILITY.md`
  - `docs/SPRINT_29_3_CURRENT_ARCHITECTURE_AUDIT.md`
  - `docs/STREAMING_PLATFORM_COMPATIBILITY_MATRIX.md`
  - `docs/SPRINT_29_5A_SMOKE_TEST.md` (este documento)
- **Fora do escopo técnico das Sprints 28/29 (49 arquivos — NÃO incluir automaticamente):**
  - `artifacts/chrome-web-store/` (11 imagens PNG EN + pt-BR para listagem na Chrome Web Store).
  - 38 relatórios históricos pré-existentes não rastreados (`docs/SPRINT_17_1_GIT_EXECUTION_REPORT.md`, `docs/SPRINT_20_*`, `docs/SPRINT_21_*`, `docs/SPRINT_22_*`, `docs/SPRINT_23_*`, `docs/SPRINT_27_1_PR_DESCRIPTION.md`).

### 6.3 Avaliação de `docs/screenshots/qa-lab-evidence.png`
- **Versão commitada (`4a777e2f`, Sprint 24.1):** `205.209 bytes` (evidência oficial da criação do QA Lab).
- **Versão no working tree atual:** `146.971 bytes`, modificada em `2026-11-28 22:53:05` (timestamp exato da execução automatizada de `node tests/e2e/qa-lab.mjs` durante a Sprint 29.3, antes da correção `AUD-29.3-06`).
- **Diagnóstico:** Modificação acidental causada pelo comportamento antigo de `tests/e2e/qa-lab.mjs`, não uma atualização intencional de documentação.
- **Ação tomada nesta sprint:** Nenhuma alteração ou restauração foi feita, respeitando a regra de não executar operações destrutivas sem confirmação explícita do proprietário. Na etapa de consolidação, recomenda-se restaurar o arquivo ao estado do `HEAD` após confirmação do proprietário.

---

## 7. Proposta de commits atômicos (SOMENTE PROPOSTA — nenhum commit criado)

Como os arquivos compartilhados de wiring (`manifest.json`, `package.json`, `service-worker.ts`, `adapters/index.ts`, `overlay-manager.ts`, `player-lifecycle.ts`, `App.vue`, `en.ts`, `pt-BR.ts`) acumulam alterações das Sprints 28.4–29.4 no mesmo working tree, propõe-se uma sequência de **6 commits locais atômicos** em que cada commit mantém `typecheck` e `build` íntegros:

1. **`fix(extension): stabilize dual subtitle lifecycle and store (Sprint 28.4)`**
   - `apps/chrome-extension/src/content/player-detector.ts`
   - `apps/chrome-extension/src/stores/subtitle.store.ts`
   - `tests/unit/dual-subtitle-experience.test.ts`
   - `docs/ADR_001_OTT_NATIVE_SUBTITLE_CAPTURE_POLICY.md`, `docs/SPRINT_28_4_DUAL_SUBTITLE_EXPERIENCE.md`
2. **`feat(parser): add TTML2 timed-text parser for OTT native subtitles`**
   - `packages/subtitle-parser/src/ttml-parser.ts`
   - `packages/subtitle-parser/src/index.ts`
3. **`feat(ott): add hardened Netflix, Prime Video, and Max native bridges & observers`**
   - `apps/chrome-extension/src/content/ott-bridge-utils.ts`
   - `apps/chrome-extension/src/content/main-observer-lifecycle.ts`
   - `apps/chrome-extension/src/content/adapters/{netflix,prime-video,max}-adapter.ts`
   - `apps/chrome-extension/src/content/{netflix,prime-video,max}-bridge.ts`
   - `apps/chrome-extension/src/content/{netflix,prime-video,max}-main-observer.ts`
   - `apps/chrome-extension/vite.{netflix,prime,max}.config.ts`
4. **`feat(extension): wire OTT opt-in permissions, shell lifecycle, and popup UI`**
   - `apps/chrome-extension/package.json`
   - `apps/chrome-extension/public/manifest.json`
   - `apps/chrome-extension/src/background/service-worker.ts`
   - `apps/chrome-extension/src/content/adapters/index.ts`
   - `apps/chrome-extension/src/content/overlay-manager.ts`
   - `apps/chrome-extension/src/content/player-lifecycle.ts`
   - `apps/chrome-extension/src/popup/App.vue`, `src/i18n/{en,pt-BR}.ts`
5. **`test(ott): add unit, hardening, and Prime QA Lab E2E suites + QA hygiene`**
   - `tests/unit/{netflix-native-pilot,prime-video-pilot,prime-video-native-pilot,max-native-pilot,sprint-29-4-hardening,multi-player-adapters}.test.ts`
   - `tests/e2e/{qa-lab,qa-lab-prime-video}.mjs`
   - `tools/qa-lab/public/players/prime-video.html`
6. **`docs(ott): add Sprints 28–29.5A research, audit, hardening, and compatibility docs`**
   - `docs/SPRINT_28_{0,1,1_1,2,3}_*.md`
   - `docs/SPRINT_29_{0,1,2,3,4,5A}_*.md`
   - `docs/STREAMING_PLATFORM_COMPATIBILITY_MATRIX.md`

### Arquivos que NÃO devem entrar nos commits acima
- `docs/screenshots/qa-lab-evidence.png` (restaurar ao `HEAD` após confirmação do proprietário).
- `artifacts/chrome-web-store/` (11 PNGs de loja — manter fora ou decidir destino em etapa de release).
- 38 relatórios históricos não rastreados (`docs/SPRINT_17_1_*` a `docs/SPRINT_27_1_*`) — decidir separadamente se entram em commit de arquivo histórico ou permanecem fora da branch de feature.

---

## 8. Riscos e bloqueadores

1. **Bloqueador principal (Smoke Test Manual):** Os 18 cenários reais em Netflix, Prime Video e Max ainda não foram validados manualmente após as refatorações de ciclo de vida da Sprint 29.4 (`AUD-29.3-02`, `AUD-29.3-03`, `AUD-29.3-01`).
2. **Decisão de higiene pendente:** Confirmar explicitamente a restauração de `docs/screenshots/qa-lab-evidence.png` e o destino dos 49 arquivos pré-existentes fora do escopo (`artifacts/chrome-web-store/` e relatórios `SPRINT_17_*` a `SPRINT_27_*`).
3. **Governança CWS (fora do escopo desta sprint):** Qualquer publicação futura continuará exigindo bump de versão, atualização da Política de Privacidade e revisão da CWS para `optional_host_permissions` + `world: MAIN`.

---

## 9. Recomendação objetiva para consolidação local

**Status atual: `READY` para consolidação local.**

Todos os gates obrigatórios foram atendidos:
1. 18/18 cenários manuais de smoke test (Netflix, Prime Video e Max) aprovados pelo proprietário.
2. Regressão automatizada completa PASS (272 testes Vitest + 7/7 E2E + typecheck + lint + build).
3. Releases históricos intactos (SHA-256 verificados).
4. Autorização explícita do proprietário concedida para restaurar `docs/screenshots/qa-lab-evidence.png`, excluir os 49 arquivos fora do escopo (`artifacts/chrome-web-store/` e relatórios históricos pré-Sprint 28) e criar os 6 commits locais atômicos na Sprint 29.5B.
