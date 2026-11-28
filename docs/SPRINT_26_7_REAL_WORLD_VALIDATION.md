# SubtitleMe — Sprint 26.7: Real-World Compatibility Validation & UX

**Data:** 2026-11-28  
**Branch ativa:** `sprint-26-6-custom-caption-renderer` (baseada em `origin/sprint-26-4-same-origin-iframes` @ `829b905`)  
**Baseline imutável preservado:** Chrome Extension `v1.0.0` (Chrome Web Store, restrita a testers) e Stremio Addon `v1.0.1` GA.  
**Restrição de release:** Nenhuma publicação, distribuição, commit, push, merge, tag ou início da versão `1.1.0` foi executado.

---

## 1. Auditoria Técnica Aprofundada (Fase 1 — Sprints 26.0 a 26.6)

| Área Auditada | Resultado | Achados & Evidências |
|---|---|---|
| **PlayerDetector ↔ PlayerLifecycleManager ↔ PlatformRegistry** | **Conforme** | `PlayerLifecycleManager` inicializa `createDefaultPlatformRegistry()` com prioridade determinística (`videojs: 30` → `plyr: 25` → `shaka-player: 20` → `html5-generic: 0`). |
| **Prevenção de sessões duplicadas** | **Conforme** | `videoToPlayerId = new WeakMap<HTMLVideoElement, string>()` garante 1 sessão por `<video>`; `OverlayManager.attachToVideo()` possui guarda idempotente contra anexação duplicada. |
| **Cleanup de observers e listeners** | **Conforme** | Todos os `addEventListener`, `MutationObserver`, `ResizeObserver`, `subDocumentCleanups`, `watchedIframes`, `videoListeners` e `debounceTimer` possuem remoção simétrica em `dispose()`. |
| **Shadow DOM aberto e fechado** | **Conforme** | Travessia recursiva apenas em `el.shadowRoot` (open); `pointerdown` capturado em documento raiz e subdocumentos trata `attachShadow` tardio; Shadow DOM fechado nunca é acessado. |
| **Same-origin iframes e cobertura parcial** | **Conforme** | Injeção exclusiva no frame principal (sem `allFrames`); `try/catch` isola frames cross-origin e força `coverage: 'partial'` + `inaccessible-frames`, impedindo falso `compatible`. |
| **Sincronização e Fullscreen** | **Conforme** | `MediaSyncController` sincroniza pelo relógio do `<video>`; `OverlayManager.reconcileMountContainer()` move o overlay para `fullscreenElement` quando é wrapper e sinaliza `videoElementFullscreen: true` quando o próprio `<video>` entra em fullscreen. |
| **Comunicação Popup ↔ Content Script** | **Conforme** | Mensagens validadas por `isValidExtensionMessage()`; `CompatibilityReport` não expõe texto de legendas, URLs ou hostnames. |
| **Duplicações / Código legado** | **Baixo risco** | Re-export de compatibilidade `NativeTextTrackAdapter as Html5VideoAdapter` em `player-adapter.ts` (zero custo em runtime, mantido por retrocompatibilidade). Zero `TODO`/`FIXME`/`@deprecated`. |
| **Possíveis memory leaks / concorrência** | **Nenhum crítico** | `WeakMap` usado em `videoToPlayerId` e `originalModes`; debounce de `80ms` evita tempestades de mutação; `try/catch` em `registerVideo` faz rollback completo em caso de erro de frame descarregado. |
| **Limitações não documentadas anteriormente** | **Documentada agora** | Fullscreen direto no `<video>` (vs. wrapper) agora exposto via `videoElementFullscreen` no diagnóstico e explicado em linguagem amigável no Popup (EN e PT-BR). |

---

## 2. Revisão de UX — Todos os 10 Estados de Compatibilidade (Fase 4)

Revisados [CompatibilityPanel.vue](file:///e:/SubtitleMe/SubtitleMe/apps/chrome-extension/src/components/CompatibilityPanel.vue), [FileImporter.vue](file:///e:/SubtitleMe/SubtitleMe/apps/chrome-extension/src/components/FileImporter.vue), [popup/App.vue](file:///e:/SubtitleMe/SubtitleMe/apps/chrome-extension/src/popup/App.vue), [en.ts](file:///e:/SubtitleMe/SubtitleMe/apps/chrome-extension/src/i18n/en.ts) e [pt-BR.ts](file:///e:/SubtitleMe/SubtitleMe/apps/chrome-extension/src/i18n/pt-BR.ts) sem jargão técnico excessivo e sem promessa de compatibilidade universal:

| # | Estado | Badge | Linha `Overlay local` | Comportamento / Mensagem (EN e PT-BR) |
|---|---|---|---|---|
| 1 | Player compatível | `Compatible` / `Compatível` | `Available` / `Active` | Informa detecção de legendas nativas. |
| 2 | Player parcialmente compatível | `Partially compatible` / `Parcialmente compatível` | `Available` / `Active` | Explica limitação específica sem inflar status. |
| 3 | Renderizador próprio (`custom-caption-renderer`, inativo) | `Partially compatible` / `Parcialmente compatível` | `Available (.srt/.vtt)` / `Disponível (.srt/.vtt)` | Explica por que faixas nativas não estão disponíveis, que legendas locais funcionam e instrui clicar em **"Import File" / "Importar Arquivo"** (botão com destaque discreto `data-highlighted="true"`). |
| 4 | Trilhas nativas indisponíveis (`no-text-tracks`) | `Partially compatible` / `Parcialmente compatível` | `Available (.srt/.vtt)` / `Disponível (.srt/.vtt)` | Orienta importação de arquivo `.srt`/`.vtt` local. |
| 5 | Overlay local disponível | Conforme estado | `Available (.srt/.vtt)` / `Disponível (.srt/.vtt)` | Indica disponibilidade clara no painel. |
| 6 | Overlay local ativo | Mantém estado (`Partially compatible` se sem nativas) | `Active (.srt/.vtt)` / `Ativo (.srt/.vtt)` | Confirma que o overlay local `.srt`/`.vtt` está ativo e remove o destaque do botão. |
| 7 | Frame inacessível | `Partially compatible` / `Unknown` | — | Informa restrição de origem do navegador. |
| 8 | Cobertura parcial | `Partially compatible` / `Unknown` | — | Exibe `Cobertura: Parcial (N inacessível)` + breakdown por frame. |
| 9 | Contêiner incompatível | `Not compatible` / `Não compatível` | `Unavailable` / `Indisponível` | Explica que não há contêiner compatível para overlay nesta página (inclusive quando combinado com `custom-caption-renderer`). |
| 10 | Fullscreen diretamente no `<video>` | Mantém status | — | Explica claramente que em tela cheia direta do `<video>` o navegador oculta overlays da extensão e orienta sair ou usar o botão de tela cheia do player. |

---

## 3. Auditoria de Segurança e Privacidade (Fase 5)

| Restrição Obrigatória | Status | Evidência |
|---|---|---|
| Manifest V3 (`apps/chrome-extension/public/manifest.json`) | **PASS** | `manifest_version: 3`, inalterado. |
| Permissões estritamente `storage`, `activeTab`, `scripting` | **PASS** | Nenhuma permissão adicionada. |
| Sem `host_permissions` e sem `optional_host_permissions` | **PASS** | Ausentes no `manifest.json`. |
| Sem `allFrames` e sem `world: "MAIN"` | **PASS** | Injeção apenas no frame principal, mundo isolado padrão. |
| Sem interceptação de rede / telemetria / upload de legendas | **PASS** | `0` ocorrências de `fetch(`, `XMLHttpRequest`, `WebSocket`, `sendBeacon` em `apps/chrome-extension/src/`. |
| Sem bypass de DRM ou extração/scraping de legendas privadas | **PASS** | `0` ocorrências de `window.Hls`, `window.videojs`, `shakaPlayer` ou leitura de `.shaka-text-container`. |
| Sem texto de legendas ou dados pessoais nos diagnósticos | **PASS** | `CompatibilityReport` contém apenas contagens, idiomas, `adapterId`, `playerName`, chaves opacas `frame-N` e motivos enumerados. |

---

## 4. Consolidação de Branches (Análise Sem Execução de Merge)

- **Histórico linear sem conflitos:** `main (4a777e2)` → `origin/sprint-26-4-same-origin-iframes (829b905)` → working tree atual em `sprint-26-6-custom-caption-renderer` (acumulando Sprints `26.5`, `26.6` e `26.7`).
- **Nenhum merge, commit ou push executado.**

---

## 5. Resultados Automatizados e Guia Manual

- **Guia Manual Reproduzível (Chrome Stable):** [docs/SPRINT_26_7_MANUAL_QA_GUIDE.md](file:///e:/SubtitleMe/SubtitleMe/docs/SPRINT_26_7_MANUAL_QA_GUIDE.md) (`22` cenários: `MQA-P01..P06`, `MQA-F01..F04`, `MQA-D01..D08`, `MQA-FS01..FS04` — todos marcados como `NOT TESTED` aguardando execução real no Chrome Stable).
- **Matriz de Compatibilidade Atualizada (7 dimensões, sem misturar `v1.0.0`):** [docs/COMPATIBILITY_MATRIX.md](file:///e:/SubtitleMe/SubtitleMe/docs/COMPATIBILITY_MATRIX.md).
- **Suíte Automatizada Completa:** executada na Fase 2 (`typecheck`, `lint`, `vitest`, `build`, `qa-lab 24.1`, `qa-lab-shadow 26.2`, `qa-lab-iframes 26.4`, `qa-lab-adapters 26.5`, `chrome-extension E2E`, `qa-lab-custom-renderer 26.6`) — todos **PASS** com `0` falhas.

---

## 6. Integridade dos Produtos de Produção

- `dist/release/subtitleme-chrome-v1.0.0.zip`: SHA-256 `1AD6F228390B3CE17E77A4A863BABD2655D281F9F4B3A7AEC01D58DDC9DC0F99` (**Intacto**).
- `dist/release/subtitleme-stremio-v1.0.1.tar.gz`: SHA-256 `AE0C27694B609C9585266AF4A8F72F55A9E1412E78A58A1BE2C6061A08B40E5D` (**Intacto**).
