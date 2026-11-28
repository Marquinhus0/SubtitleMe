# SubtitleMe — Sprint 26.6: Custom Caption Renderer Compatibility

**Data:** 2026-11-28  
**Branch:** `sprint-26-6-custom-caption-renderer` (baseada na Sprint 26.5)  
**Escopo:** Estratégia de overlay local independente (`.srt`/`.vtt`) para players com renderizador próprio de legendas (prioridade: **Shaka Player com `UITextDisplayer`**)  
**Fora de escopo:** Pacote aprovado `v1.0.0` (`dist/release/subtitleme-chrome-v1.0.0.zip`), Stremio Addon `v1.0.1` GA e pacotes de domínio (`subtitle-core`, `subtitle-sync`, `subtitle-renderer`)

---

## 1. Resumo Executivo

A Sprint 26.6 auditou, endureceu e validou a estratégia de **overlay local independente de `HTMLTextTrack`** para players que expõem um `HTMLVideoElement` acessível e um contêiner válido de overlay, mas renderizam suas legendas por um mecanismo próprio (como o **Shaka Player com `UITextDisplayer`**, que desenha cues em `.shaka-text-container` sem popular `video.textTracks`).

A solução garante que usuários possam importar e sincronizar simultaneamente legendas locais `.srt` e `.vtt` diretamente sobre o relógio de reprodução do `<video>` (`currentTime`, `play`/`pause`, `seeked`, `playbackRate`, fullscreen, Shadow DOM aberto e iframes same-origin), sem scraping, sem acesso a instâncias privadas, sem `world: "MAIN"`, sem `allFrames` e sem declarar compatibilidade integral falsa no diagnóstico.

---

## 2. Auditoria e Decisões Arquiteturais (Fases 1 e 2)

### Separação das 6 Responsabilidades
A auditoria confirmou que a arquitetura do SubtitleMe já separa conceitualmente os seis planos sem acoplamento obrigatório a `TextTrack`:

1. **Detecção de vídeo:** `PlayerDetector` (`player-detector.ts`) descobre `HTMLVideoElement` em DOM, Shadow DOM aberto e iframes same-origin.
2. **Detecção de faixas nativas:** `NativeSubtitleObserver` (`subtitle-observer.ts`) observa `video.textTracks` de forma não bloqueante; quando não há faixas nativas, a sessão permanece operacional.
3. **Renderização de legendas nativas:** `TrackManager` (`source: 'player'`).
4. **Renderização de legendas locais:** `TrackManager` (`source: 'local'`) via `SYNC_LOCAL_TRACKS` / `IMPORT_LOCAL_TRACK` (totalmente independente de `video.textTracks`).
5. **Sincronização temporal:** `MediaSyncController` (`packages/subtitle-sync`) sincroniza exclusivamente contra o relógio do `HTMLVideoElement` (`currentTime`, `play`, `pause`, `seeked`, `ratechange`, `rAF`).
6. **Posicionamento universal do overlay:** `OverlayManager` (`overlay-manager.ts`) + `ShadowSubtitleRenderer` (`pointer-events: none`, `z-index: 2147483640`).

### Decisão sobre `LocalSubtitleOverlayAdapter`
- **Decisão:** Não criar uma segunda hierarquia paralela (`LocalSubtitleOverlayAdapter`), pois ela duplicaria `PlatformRegistry` e resolução de contêineres.
- **Estratégia adotada:** Preservar `PlayerAdapter` como contrato único e endurecer:
  - `isValidOverlayContainer(container, video)` em `overlay-manager.ts` (exige `HTMLElement` conectado, distinto de `<video>` e ancestral composto do vídeo ou `ownerDocument.body`).
  - Proteção idempotente em `OverlayManager.attachToVideo()` contra anexação duplicada e reconciliação automática quando o contêiner anterior é desconectado.
  - Método `OverlayManager.isVideoElementFullscreen()` para identificar explicitamente quando o próprio `<video>` entrou em fullscreen (estado em que o navegador não exibe filhos DOM dentro de `<video>`).

---

## 3. Posicionamento Universal (Fase 4)

| Cenário de Contêiner | Comportamento do `OverlayManager` | Proteções Garantidas |
|---|---|---|
| Contêiner do player (`.shaka-video-container`, `.video-js`, `.plyr`) | Monta diretamente no contêiner do player (`position: relative` preservando valor original no `dispose()`). | Sem overlay duplicado; `pointer-events: none` preserva interação total com controles; `z-index: 2147483640` acima de `.shaka-text-container`. |
| Fullscreen do wrapper (`.shaka-video-container`, `.video-js`, `.plyr`) | `reconcileMountContainer()` mantém ou reanexa o overlay dentro de `fullscreenElement` e restaura na saída. | Overlay permanece visível durante fullscreen e retorna ao contêiner original. |
| Fullscreen do próprio `<video>` | Detectado via `isVideoElementFullscreen()`; não tenta anexar filhos dentro de `<video>` e não lança exceção. | Limitação inerente do padrão HTML5 documentada com transparência. |
| Shadow DOM aberto | `isComposedAncestor()` atravessa shadow boundaries abertas; contêiner validado normalmente. | Nunca tenta acessar Shadow DOM fechado. |
| Iframe same-origin | Injeção apenas no frame principal; `video.ownerDocument` usado para `fullscreenchange` e fallback `body`. | Cross-origin permanece respeitado (`coverage: 'partial'`). |
| Contêiner desconectado / inválido | `isValidOverlayContainer()` rejeita nós desconectados ou o próprio `<video>`; fallback seguro para `doc.body` ou reporte `overlay-container-unavailable`. | Nunca declara `localOverlayAvailable: true` em contêiner inválido. |

---

## 4. Diagnóstico e Experiência do Usuário (Fase 6)

Em `packages/shared-types/src/player.ts`, `compatibility-diagnostics.ts`, `player-lifecycle.ts`, `CompatibilityPanel.vue`, `en.ts` e `pt-BR.ts`:

- Adicionados `localOverlayAvailable?: boolean` e `localOverlayActive?: boolean` em `CompatibilityReport`.
- O Popup distingue os 6 estados exigidos (em EN e PT-BR):
  1. **NativeTextTrack disponível** → `compatible` + `localOverlayAvailable: true`.
  2. **Custom caption renderer detectado (Shaka `UITextDisplayer`)** → `partially-compatible` + `reasons: ['no-text-tracks', 'custom-caption-renderer']` + `localOverlayAvailable: true`.
  3. **Overlay local disponível** → rótulo `Available (.srt/.vtt)` / `Disponível (.srt/.vtt)`.
  4. **Overlay local ativo** → `localOverlayActive: true`, rótulo `Active (.srt/.vtt)` / `Ativo (.srt/.vtt)`, mensagem clara informando que o overlay local independente está ativo — **preservando `status: 'partially-compatible'`** (nunca declarando suporte integral quando apenas o overlay local está ativo).
  5. **Vídeo inacessível** → `unknown` (`no-video-detected` / `inaccessible-frames` / `text-tracks-inaccessible`).
  6. **Contêiner incompatível** → `unsupported` (`overlay-container-unavailable`, `localOverlayAvailable: false`, rótulo `Unavailable` / `Indisponível`).

---

## 5. Resultados de QA e Regressão (Fases 3, 5 e 7)

| Suíte | Comando | Resultado | Evidência |
|---|---|---|---|
| Typecheck | `corepack pnpm -r typecheck` | **PASS** (`0`) | 6 pacotes + 3 apps sem erros. |
| Lint | `corepack pnpm lint` | **PASS** (`0`) | `0` erros, `0` warnings. |
| Unit & Integration | `corepack pnpm test` | **PASS** (`0`) | `46/46` arquivos, `239 passed \| 1 skipped (240)` — inclui `tests/unit/custom-caption-renderer.test.ts (4/4)`. |
| Build | `corepack pnpm -r build` | **PASS** (`0`) | `apps/chrome-extension/dist/content/index.js` compilado sem erros. |
| QA Lab 24.1 | `node tests/e2e/qa-lab.mjs` | **PASS** (`0`) | 3 faixas (`pt-BR`, `en`, `es`), `consoleErrors: 0`, `pageErrors: 0`. |
| QA Lab Shadow DOM 26.2 | `node tests/e2e/qa-lab-shadow.mjs` | **PASS** (`0`) | `8/8` cenários aprovados. |
| QA Lab Same-Origin Iframes 26.4 | `node tests/e2e/qa-lab-iframes.mjs` | **PASS** (`0`) | `9/9` cenários aprovados. |
| QA Lab Multi-Player 26.5 | `node tests/e2e/qa-lab-adapters.mjs` | **PASS** (`0`) | `6/6` cenários aprovados. |
| Chrome Extension E2E | `node tests/e2e/chrome-extension.mjs` | **PASS** (`0`) | `mount=26ms`, `srtImport=89ms`, `fiveVideos=233ms`, `pageErrors=0`. |
| **Custom Renderer E2E (26.6)** | `node tests/e2e/qa-lab-custom-renderer.mjs` | **PASS** (`0`) | `5/5` cenários aprovados: Shaka `UITextDisplayer` (SRT+VTT, play/pause, seek, speed `2x`, `pointer-events: none`, remove/reinit), Shaka sem faixas, Shadow DOM aberto, iframe same-origin e multi-vídeo. |

> **Falhas novas ou preexistentes:** `0` falhas novas e `0` falhas preexistentes.

---

## 6. Matriz de Compatibilidade Atualizada

| Player / Modo | Adaptador | Status | Legendas Nativas | Overlay Local (`.srt`/`.vtt`) | Fullscreen | Shadow DOM Aberto | Iframe Same-Origin |
|---|---|---|---|---|---|---|---|
| HTML5 `<video>` nativo | `html5-generic` | `compatible` | Sim | Disponível / Ativo | Sim | Sim | Sim |
| Video.js | `videojs` | `compatible` | Sim | Disponível / Ativo | Sim (`.video-js`) | Sim | Sim |
| Plyr | `plyr` | `compatible` | Sim | Disponível / Ativo | Sim (`.plyr`) | Sim | Sim |
| HLS.js | `html5-generic` | `compatible` | Sim | Disponível / Ativo | Sim | Sim | Sim |
| Shaka (`NativeTextDisplayer`) | `shaka-player` | `compatible` | Sim | Disponível / Ativo | Sim (`.shaka-video-container`) | Sim | Sim |
| **Shaka (`UITextDisplayer`)** | `shaka-player` | `partially-compatible` (`custom-caption-renderer`) | Não (renderizador próprio) | **Disponível / Ativo (SRT + VTT)** | Sim (`.shaka-video-container`) | Sim | Sim |
| Shaka (sem faixas nativas) | `shaka-player` | `partially-compatible` (`no-text-tracks`) | Não | **Disponível / Ativo (SRT + VTT)** | Sim (`.shaka-video-container`) | Sim | Sim |
| Fullscreen direto no `<video>` | Qualquer | Dependente de faixas | — | Limitado pelo navegador durante fullscreen | Não (limitação HTML5) | — | — |

---

## 7. Limitações Conhecidas

1. **Fullscreen direto em `<video>`:** Quando um player solicita fullscreen no próprio `<video>` em vez de um wrapper contêiner, navegadores não exibem filhos DOM sobre o vídeo.
2. **Legendas internas de `UITextDisplayer`:** Por política de privacidade e conformidade, o SubtitleMe nunca faz scraping de `.shaka-text-container`, nunca acessa instâncias privadas do Shaka e nunca intercepta rede; o usuário mantém controle total importando arquivos `.srt`/`.vtt` locais.
3. **Validação manual em Chrome Stable:** Testes automatizados foram executados em Chromium via Playwright; a verificação visual do Popup oficial com a extensão carregada no perfil do responsável permanece como etapa manual.

---

## 8. Recomendações para a Sprint 26.7

1. **Validação manual unificada (Sprints 26.4 + 26.5 + 26.6)** no Chrome Stable usando `node tools/qa-lab/server.mjs` em `http://127.0.0.1:4173/players/shaka.html?mode=custom`, importando um `.srt` e um `.vtt` pelo Popup e validando visualmente o badge `Parcialmente compatível` + `Overlay local: Ativo (.srt/.vtt)`.
2. **Consolidação de release (`v1.1.0` futura):** após validação manual completa, consolidar Sprints 26.0–26.6 em plano de revisão e empacotamento dedicado sem alterar o artefato `v1.0.0` já aprovado.
3. **UX de atalho no Popup:** quando `custom-caption-renderer` estiver ativo e `localOverlayActive === false`, oferecer destaque visual discreto no botão **"Importar Arquivo"** já existente no Popup.
