# SubtitleMe — Sprint 26.9: Chrome Stable Manual Validation Report

**Data:** 2026-11-28  
**Branch:** `sprint-26-6-custom-caption-renderer` (baseada em `origin/sprint-26-4-same-origin-iframes` @ `829b905`)  
**Ambiente manual:** Google Chrome Stable (Windows 11), build local `apps/chrome-extension/dist`, QA Lab local `http://127.0.0.1:4173/`.  
**Baseline preservado:** Chrome Extension `v1.0.0` (`SHA-256 1AD6F228...`) e Stremio Addon `v1.0.1` GA (`SHA-256 AE0C2769...`) — 100% intocados.

---

## 1. Resumo Executivo

Todos os **22 cenários manuais** definidos na Sprint 26.7 (`MQA-P01..P06`, `MQA-F01..F04`, `MQA-D01..D08`, `MQA-FS01..FS04`) foram executados pelo proprietário no **Chrome Stable** sobre o QA Lab local (`http://127.0.0.1:4173/`).

- **Resultado final manual:** **`22/22 PASS`** (`0 FAIL`, `0 BLOCKED`, `0 NOT TESTED`).
- **Resultado final automatizado:** **10/10 suítes PASS** (`typecheck`, `lint`, `vitest` 46/46 `240 passed | 1 skipped`, `build` e 6 suítes E2E em Chromium).
- **Veredito técnico:** **`GO`** para consolidação das branches `26.4`–`26.9` mediante aprovação explícita do proprietário (nenhum commit, push, merge, tag ou publicação foi executado).

---

## 2. Consolidação dos 22 Cenários Manuais

Detalhes completos por cenário registrados em [docs/SPRINT_26_8_MANUAL_QA_RESULTS.md](file:///e:/SubtitleMe/SubtitleMe/docs/SPRINT_26_8_MANUAL_QA_RESULTS.md):

| Bloco | Cenários | PASS | FAIL | BLOCKED | NOT TESTED |
|---|---|---|---|---|---|
| **Bloco 1 — Players** | `MQA-P01` a `MQA-P06` (HTML5, Video.js, Plyr, HLS.js, Shaka Native, Shaka UITextDisplayer) | 6 | 0 | 0 | 0 |
| **Bloco 2 — Funcionalidades** | `MQA-F01` a `MQA-F04` (SRT+VTT, Aparência, Persistência, Sync/Offsets) | 4 | 0 | 0 | 0 |
| **Bloco 3 — DOM e Frames** | `MQA-D01` a `MQA-D08` (Shadow aberto/aninhado, iframe same-origin/aninhado/dinâmico/remove, cross-origin parcial, multi-vídeo) | 8 | 0 | 0 | 0 |
| **Bloco 4 — Fullscreen** | `MQA-FS01` a `MQA-FS04` (Fullscreen wrapper Video.js/Plyr, retorno ESC, fullscreen direto `<video>`, fullscreen Shaka local) | 4 | 0 | 0 | 0 |
| **Total** | **22 cenários** | **22** | **0** | **0** | **0** |

---

## 3. Ocorrência Investigada e Correção Autorizada (Fase 3)

- **Relato inicial no Bloco 4:** Legendas não apareceram em fullscreen inicialmente (`MQA-FS01` / `MQA-FS04`), reaparecendo ao sair com `ESC`.
- **Investigação e evidência (DevTools Console):**
  - O log do Console registrou `fs: 'vjs-video-primary'` (o próprio elemento `<video>` acionado pelo ícone nativo da barra do vídeo), confirmando que nesse modo o navegador coloca o `<video>` em camada exclusiva e oculta overlays DOM (`MQA-FS03` — comportamento esperado do padrão HTML5).
  - Adicionalmente, mediante **aprovação explícita do proprietário**, foi aplicado hardening isolado de composição/posicionamento fullscreen em:
    - `apps/chrome-extension/src/content/overlay-manager.ts`: promoção inline de `host` para `position: fixed; inset: 0; z-index: 2147483647; transform: translateZ(0); pointer-events: none;` durante fullscreen no wrapper (restaurado ao sair) + re-render imediato.
    - `packages/subtitle-renderer/src/shadow-renderer.ts`: `z-index: 2147483647; transform: translateZ(0); will-change: transform; isolation: isolate;` no `:host` e `padding-bottom: max(8%, 72px)` em fullscreen para evitar sobreposição com controles.
- **Reteste manual após correção e usando o botão do wrapper (`Fullscreen (.video-js)` e `Fullscreen (.shaka-video-container)`):** **`PASS`** confirmado pelo proprietário ("dessa forma deu certo").

---

## 4. Regressão Pós-Correção

| Suíte | Resultado |
|---|---|
| `corepack pnpm -r typecheck` | **PASS** (`0`) |
| `corepack pnpm lint` (`eslint .`) | **PASS** (`0`) |
| `corepack pnpm test` (`vitest run`) | **PASS** (`46/46` arquivos, `240 passed \| 1 skipped`) |
| `corepack pnpm -r build` | **PASS** (`0`) |
| `node tests/e2e/qa-lab.mjs` (24.1) | **PASS** (`0`) |
| `node tests/e2e/qa-lab-shadow.mjs` (26.2) | **PASS** (`8/8`) |
| `node tests/e2e/qa-lab-iframes.mjs` (26.4) | **PASS** (`9/9`) |
| `node tests/e2e/qa-lab-adapters.mjs` (26.5) | **PASS** (`6/6`) |
| `node tests/e2e/chrome-extension.mjs` | **PASS** (`pageErrors=0`) |
| `node tests/e2e/qa-lab-custom-renderer.mjs` (26.6) | **PASS** (`5/5`) |

---

## 5. Conformidade, Restrições e Prontidão Técnica

- **Restrições integralmente respeitadas:** nenhum commit, push, merge, tag, release, deploy ou publicação na Chrome Web Store; nenhuma permissão adicionada; `manifest.json`, `v1.0.0` ZIP (`1AD6F228...`) e Stremio Addon `v1.0.1` (`AE0C2769...`) preservados intactos.
- **Avaliação de prontidão técnica:** **GO** — tanto a validação automatizada quanto os 22 cenários manuais no Chrome Stable estão aprovados.
- **Próximo passo sugerido (somente após sua autorização explícita):** consolidação controlada das alterações em commits atômicos na branch de desenvolvimento e planejamento dedicado da futura versão `v1.1.0`.
