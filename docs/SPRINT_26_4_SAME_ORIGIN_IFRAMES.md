# Sprint 26.4 — Same-Origin Iframe Compatibility

**Branch:** `sprint-26-4-same-origin-iframes` (sem commit, push, tag, release ou deploy).  
**Decisão arquitetural:** Opção A da Sprint 26.3 — travessia de iframes same-origin a partir do documento principal, **sem novas permissões** (`storage`, `activeTab`, `scripting`; sem `allFrames`, `host_permissions`, `optional_host_permissions`, `webNavigation` ou `world: MAIN`).  
**Preservação:** `manifest.json`, pacote aprovado v1.0.0, Stremio Addon v1.0.1 e os pacotes `subtitle-core`, `subtitle-sync` e `subtitle-renderer` permaneceram intactos.

---

## 1. Fase 1 — Validação manual no Chrome Stable (Pendência registrada)

> [!IMPORTANT]
> **Pendência:** Esta sprint foi executada em uma VM Linux headless sem interação humana no navegador. Não foi possível executar a validação manual com gesto real (clique no ícone da extensão no Chrome Stable) nem medir o alcance efetivo do `activeTab` sob gesto real. **Nenhum resultado manual foi inventado ou substituído por documentação.**

**Checklist pendente para o proprietário no Chrome Stable:**
1. Servir `tools/qa-lab/` (dois servidores locais em portas distintas para cross-origin real).
2. Carregar a extensão compilada (`apps/chrome-extension/dist/`) e acionar o popup por clique real no ícone nos cenários:
   - `subframes/index.html?fx=main` (vídeo no documento principal)
   - `subframes/index.html?fx=same` (vídeo em iframe same-origin)
   - `subframes/index.html?fx=cross&xo=...` (vídeo em iframe cross-origin)
   - `subframes/index.html?fx=two&xo=...` (same-origin + cross-origin simultâneos)
3. Registrar comportamento observado, frames alcançados, erros do Chrome, diferença entre same-origin e cross-origin, fullscreen real em iframe e comportamento visual do popup.

---

## 2. Arquitetura implementada

```mermaid
flowchart TD
  Top[Documento principal - content/index.ts] --> PD[PlayerDetector]
  PD --> Walk[discoverVideosAndFrames]
  Walk --> Light[DOM principal + Shadow Roots abertos]
  Walk --> SameIfr[Iframes same-origin + aninhados + Shadow Roots internos]
  Walk -.->|contentDocument === null| Block[Iframes cross-origin / sandboxed - contabilizados sem acesso]
  PD --> LM[PlayerLifecycleManager]
  LM --> PR[PlatformRegistry]
  PR --> NA[NativeTextTrackAdapter - guards cross-realm]
  LM --> S1[Sessão isolada por vídeo - observer, sync, overlay no ownerDocument]
  LM --> Diag[collectAggregatedCompatibilityDiagnostics]
  Diag --> Popup[CompatibilityPanel.vue - chaves opacas e cobertura]
```

### 2.1 Compatibilidade entre realms (`dom-realm.ts`)

Auditoria realizada em `apps/chrome-extension/src/content/`, `packages/subtitle-renderer/` e `packages/subtitle-sync/`:

| Ponto auditado | Problema entre realms | Solução aplicada |
|---|---|---|
| `native-text-track-adapter.ts` (`matches`) | `video instanceof HTMLVideoElement` retornava `false` para `<video>` de iframe | Substituído por `isHtmlVideoElement(video)` (valida `nodeType === 1`, `namespaceURI` HTML, `localName === 'video'`, `style`, `getBoundingClientRect`, `play`, `pause`, `readyState`, `textTracks`) |
| `native-text-track-adapter.ts` (`getOverlayContainer`) | `root instanceof ShadowRoot` e `root.host instanceof HTMLElement` falhavam entre realms | Substituído por `isShadowRootNode(root) && isHtmlElement(root.host)` |
| `overlay-manager.ts` (`reconcileMountContainer`) | `fsEl instanceof HTMLElement` falhava para `fullscreenElement` do iframe | Substituído por `isHtmlElement(fsEl)` |
| `player-detector.ts` (`isComposedAncestor`, `nodeMayAffectVideos`) | `current instanceof ShadowRoot` e `node instanceof Element` falhavam entre realms | Substituídos por `isShadowRootNode` e `isElementNode` |
| `player-lifecycle.ts` (`registerVideo`, `getPlayerStatusSnapshot`) | `window.top === window` e `fsEl.contains(video)` não consideravam documento do iframe nem shadow boundaries | Substituídos por `isDocumentTopFrame(video.ownerDocument)` e `isComposedAncestor(fsEl, active.video)` |
| `packages/subtitle-renderer/src/shadow-renderer.ts` | `document.addEventListener('fullscreenchange')` escuta apenas o documento principal; `createElement` já usa `container.ownerDocument` | Mantido intacto (pacote de domínio preservado); `OverlayManager` já escuta `fullscreenchange` no `video.ownerDocument` |

### 2.2 Detecção e observação de iframes same-origin (`player-detector.ts`)

- `discoverVideosAndFrames(root)` percorre recursivamente o documento principal, shadow roots abertos (inclusive aninhados) e documentos internos de iframes same-origin acessíveis (`tryGetAccessibleIframeDocument`), contabilizando iframes inacessíveis (`inaccessibleIframeCount`) sem nunca tentar contornar restrições de origem.
- Um único `MutationObserver` observa o documento principal, os documentos de iframes same-origin ativos e os shadow roots abertos. Quando um iframe ou shadow root desaparece ou navega, o observer é reconstruído de forma limpa sem reter referências obsoletas.
- Cada `<iframe>` descoberto recebe um listener `load` (removido quando o iframe sai do DOM ou no `dispose()`), disparando `scheduleScan()` em carregamentos iniciais e navegações.
- `start()` inicializa o `MutationObserver` antes do `scanNow()` inicial, garantindo observação imediata de iframes e shadow roots já presentes no carregamento.
- Na remoção ou navegação de um iframe, `scanNow()` verifica `liveDocs.has(existing.ownerDocument)` além de `isConnected`, garantindo o descarte imediato do vídeo antigo antes de registrar o novo.

### 2.3 Ciclo de vida e isolamento (`player-lifecycle.ts`)

- Cada `<video>` continua gerando exatamente uma `PlayerSession` isolada (com seu próprio `NativeSubtitleObserver`, `TrackManager`, `SyncController` e `OverlayManager` montado no `ownerDocument` do vídeo).
- `registerVideo` envolve a inicialização em `try/catch`: uma falha em um vídeo ou iframe descarta recursos parciais e retorna `null` sem afetar a página principal ou outros iframes.
- `session.dispose()` protege `removeEventListener` contra documentos de iframe já descarregados.

---

## 3. Diagnóstico agregado no popup e privacidade

- `collectAggregatedCompatibilityDiagnostics` consolida todos os documentos acessíveis e contabiliza iframes inacessíveis em `CompatibilityReport`:
  - `coverage`: `'complete'` (0 iframes inacessíveis) ou `'partial'` (1+ iframes inacessíveis).
  - `evaluatedFrameCount`, `inaccessibleFrameCount`, `compatibleFrameCount`.
  - `frames`: lista com chave opaca (`frame-0`, `frame-1`, ...), status por frame e indicador `accessible`.
- **Regra de honestidade:** quando `inaccessibleFrameCount > 0`, `reasons` inclui `'inaccessible-frames'` e o status global **nunca** declara `'compatible'` (é rebaixado para `'partially-compatible'`), evitando falsa promessa de compatibilidade completa.
- `CompatibilityPanel.vue` exibe status, mensagem explicativa (incluindo o motivo de cobertura parcial em `en` e `pt-BR`), cobertura, quantidade de frames avaliados, frames com legendas e a lista opaca por frame quando há múltiplos frames.
- **Privacidade:** nenhuma URL, hostname, texto de legenda ou dado pessoal entra no relatório ou na UI; nenhuma telemetria foi adicionada.

---

## 4. Resultados por fixture (QA Lab — `tests/e2e/qa-lab-iframes.mjs`)

Todos os cenários foram executados em Chromium real injetando `apps/chrome-extension/dist/content/index.js` **somente no frame principal** (sem `allFrames`):

| # | Fixture (`subframes/index.html?fx=...`) | Resultado | Observação verificada |
|---|---|---|---|
| 1 | `main` (vídeo no documento principal) | PASS | 1 sessão, 1 overlay, 3 faixas, `coverage: 'complete'`, `status: 'compatible'` |
| 2 | `same` (vídeo em iframe same-origin) | PASS | 1 sessão, 1 overlay, 3 faixas (`en`/`es`/`pt-BR`), playback + seek renderizando legendas ao vivo dentro do iframe |
| 3 | `same-shadow` (iframe same-origin + Shadow DOM aberto) | PASS | 1 sessão, 1 overlay, 3 faixas, `coverage: 'complete'`, `status: 'compatible'` |
| 4 | `nested-same` (iframe aninhado same-origin) | PASS | 1 sessão, 1 overlay, `evaluatedFrameCount: 3`, `coverage: 'complete'` |
| 5 | `dynamic` (iframe inserido dinamicamente) | PASS | 0 → 1 sessão, 1 overlay, sem duplicatas, `status: 'compatible'` |
| 6 | `removal` (remoção e reinserção de iframe) | PASS | 1 → 0 sessões/overlays → 1 sessão/overlay após reinserção |
| 7 | `navigate` (substituição de documento por navegação) | PASS | `frame-video.html` → `frame-empty.html` (0 sessões/overlays) → `frame-video.html` (1 sessão/overlay válida) |
| 8 | `cross` e `two` (cross-origin isolado e misto) | PASS | `inaccessibleFrameCount: 1`, `coverage: 'partial'`, `reasons` contém `'inaccessible-frames'`; cenário misto reporta `'partially-compatible'` (nunca `'compatible'`) |
| 9 | `multi-doc` (múltiplos vídeos em documentos diferentes) | PASS | 2 vídeos únicos, 2 sessões, 2 overlays, 6 faixas, `evaluatedFrameCount: 2`, `compatibleFrameCount: 2`, `coverage: 'complete'` |
| 10 | Fullscreen em navegador real | Pendente | Coberto por validação de código/unitários (`isHtmlElement` + `isComposedAncestor`); fullscreen real em iframe depende de validação manual no Chrome Stable |

---

## 5. Resultados da regressão (Fase 7)

| Verificação | Comando | Resultado |
|---|---|---|
| TypeScript | `pnpm typecheck` | **PASS** (0 erros) |
| ESLint | `pnpm lint` | **PASS** (0 erros) |
| Build | `pnpm build` | **PASS** (0 erros) |
| Vitest | `pnpm test` | **224 passed, 1 skipped, 2 failed** (43/44 arquivos passaram; 8 novos testes em `tests/unit/same-origin-iframes.test.ts` passaram) |
| QA Lab 24.1 | `node tests/e2e/qa-lab.mjs` | **PASS** (0 consoleErrors, 0 pageErrors) |
| QA Lab Shadow DOM 26.2 | `node tests/e2e/qa-lab-shadow.mjs` | **PASS** (8/8 cenários) |
| Subframe Prototype 26.3 | `node tests/e2e/subframe-prototype.mjs` | **PASS** |
| QA Lab Same-Origin Iframes 26.4 | `node tests/e2e/qa-lab-iframes.mjs` | **PASS** (9/9 cenários) |
| Chrome Extension E2E | `node tests/e2e/chrome-extension.mjs` | **PASS** (`pageErrors=0`) |

**Classificação das 2 falhas no Vitest (preexistentes / ambiente):**
- `apps/stremio-addon/tests/release-readiness.test.ts` → `rejects symbolic links inside Companion data directory` (`VaultUnavailableError: linux-secret-service` indisponível nesta VM) e `executes native Linux launcher start-companion.sh end-to-end`.
- Arquivo não modificado; **0 falhas novas**. Por haver falhas na suíte Vitest completa, não se declara aprovação integral.

---

## 6. Limitações que continuam existindo

1. **Iframes cross-origin e sandboxed (origem opaca)** continuam inacessíveis por design das permissões atuais (`activeTab` + `scripting`), sendo reportados como cobertura parcial.
2. **Shadow DOM fechado** continua inacessível por design do navegador.
3. **Validação manual no Chrome Stable** (gesto real do `activeTab`, popup real e fullscreen real em iframe) continua pendente.
4. **Players proprietários de streaming** que renderizam legendas fora de `TextTrack` continuam fora do escopo desta sprint.
