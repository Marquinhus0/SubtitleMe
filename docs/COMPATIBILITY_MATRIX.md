# SubtitleMe — Compatibility Matrix (Sprint 26.9)

**Data:** 2026-11-28  
**Branch atual:** `sprint-26-6-custom-caption-renderer` (acumulando Sprints `26.0` a `26.9`, baseada em `829b905`).  
**Regra de separação estrita:** Evidências automatizadas, testes manuais da implementação atual (Chrome Stable, `2026-11-28`), testes manuais históricos da `v1.0.0`, cenários ainda não testados e limitações estruturais são apresentados separadamente.

---

## 1. Matriz — Implementação Atual (Branch `sprint-26-6-custom-caption-renderer`)

| Player / Cenário | Adaptador | Legendas Nativas (`TextTrack`) | Overlay Local (`.srt`/`.vtt`) | Fullscreen | Cobertura de Frames | Testes Automatizados (Atual) | Testes Manuais (Atual — Chrome Stable) |
|---|---|---|---|---|---|---|---|
| **HTML5 Native `<video>`** | `html5-generic` | Compatível (`pt-BR`, `en`, `es`) | Compatível | Wrapper: Compatível / `<video>` direto: Não suportado | `complete` | **PASS** (`qa-lab.mjs`, `chrome-extension.mjs`) | **PASS** (`MQA-P01`, `MQA-F01..F04`, `MQA-FS03` — `2026-11-28`) |
| **Video.js** (`.video-js` / `.vjs-tech`) | `videojs` | Compatível (via `TextTrack`) | Compatível | Compatível (`.video-js`) | `complete` (top + iframe + Shadow aberto) | **PASS** (`qa-lab-adapters.mjs`, `multi-player-adapters.test.ts`) | **PASS** (`MQA-P02`, `MQA-D08`, `MQA-FS01`, `MQA-FS02` — `2026-11-28`) |
| **Plyr** (`.plyr` / `.plyr__video-wrapper`) | `plyr` | Compatível (via `TextTrack`) | Compatível | Compatível (`.plyr`) | `complete` | **PASS** (`qa-lab-adapters.mjs`, `multi-player-adapters.test.ts`) | **PASS** (`MQA-P03`, `MQA-FS01`, `MQA-FS02` — `2026-11-28`) |
| **HLS.js** (`<video>` + `addTextTrack`) | `html5-generic` | Compatível (dinâmico, ABR, reinit) | Compatível | Wrapper: Compatível | `complete` | **PASS** (`qa-lab-adapters.mjs`) | **PASS** (`MQA-P04` — `2026-11-28`) |
| **Shaka (`NativeTextDisplayer`)** | `shaka-player` | Compatível (3 faixas nativas) | Compatível | Compatível (`.shaka-video-container`) | `complete` | **PASS** (`qa-lab-adapters.mjs`, `multi-player-adapters.test.ts`) | **PASS** (`MQA-P05` — `2026-11-28`) |
| **Shaka (`UITextDisplayer` — padrão UI)** | `shaka-player` (`partially-compatible`, `custom-caption-renderer`) | Não suportado (renderizador próprio em `.shaka-text-container`) | Compatível (SRT + VTT, play/pause, seek, speed `2x`, reinit) | Compatível (`.shaka-video-container`) | `complete` (top + Shadow aberto + iframe same-origin) | **PASS** (`qa-lab-custom-renderer.mjs`, `custom-caption-renderer.test.ts`) | **PASS** (`MQA-P06`, `MQA-FS04` — `2026-11-28`) |
| **Shaka (sem faixas nativas)** | `shaka-player` (`partially-compatible`, `no-text-tracks`) | Indisponível | Compatível (SRT + VTT) | Compatível (`.shaka-video-container`) | `complete` | **PASS** (`qa-lab-custom-renderer.mjs`) | Coberto via fluxo local (`MQA-F01`) |
| **Open Shadow DOM (simples e aninhado)** | Conforme player | Compatível (se expostas) | Compatível | Wrapper: Compatível | `complete` | **PASS** (`qa-lab-shadow.mjs` 8/8) | **PASS** (`MQA-D01`, `MQA-D02` — `2026-11-28`) |
| **Same-Origin Iframe (simples, aninhado, dinâmico, multi-doc)** | Conforme player | Compatível (se expostas) | Compatível | Wrapper: Compatível | `complete` | **PASS** (`qa-lab-iframes.mjs` 9/9 — estável 6/6) | **PASS** (`MQA-D03`..`MQA-D06`, `MQA-D08` — `2026-11-28`) |
| **Iframe cross-origin / sandboxed** | — | Não suportado | Não suportado | Não suportado | `partial` (`inaccessible-frames`) | **PASS** (`qa-lab-iframes.mjs` 8) | **PASS** (`MQA-D07` — cobertura parcial exibida corretamente, `2026-11-28`) |

---

## 2. Referência Histórica — Testes Manuais da Versão Publicada `v1.0.0` (Separado)

| Escopo Histórico (`v1.0.0`) | Resultado Histórico | Referência |
|---|---|---|
| Chrome Stable (`158.0.8127.88`) — HTML5 básico, popup, opções, acessibilidade NVDA (`2026.3.1`) | PASS (histórico `v1.0.0`) | Sprints 22.2 (`CGA-01`, `CGA-02`) e 24.1.1 |

---

## 3. Cenários Ainda Não Testados (`NOT TESTED`)

- **Plataformas comerciais externas de streaming** (YouTube, Netflix, Prime Video, Disney+, etc.) — **não testadas e não declaradas compatíveis**.

---

## 4. Limitações Estruturais (Não Suportadas por Design / Segurança)

| Limitação | Motivo Técnico / Política | Diagnóstico Exibido |
|---|---|---|
| **Iframe cross-origin / sandboxed** | Same-Origin Policy do navegador; sem `allFrames` e sem `host_permissions`. | `coverage: 'partial'`, `inaccessible-frames`, nunca `compatible` integral. |
| **Shadow DOM fechado (`mode: 'closed'`)** | Encapsulamento do navegador preservado (validado em `qa-lab-shadow.mjs` FX7). | Vídeo não detectado (`unknown`). |
| **Fullscreen direto em `<video>`** | Navegadores ocultam filhos DOM quando o próprio `<video>` entra em fullscreen (`fs: 'vjs-video-primary'` confirmado no DevTools). | `videoElementFullscreen: true` + orientação clara no Popup. |
| **Contêiner desconectado ou inválido** | `isValidOverlayContainer()` impede montagem insegura. | `unsupported`, `overlay-container-unavailable`, `localOverlayAvailable: false`. |
| **Legendas internas de renderizadores próprios / DRM** | Sem scraping (`.shaka-text-container`), sem `world: "MAIN"`, sem acesso a instâncias privadas, sem interceptação de rede e sem contorno de DRM. | `partially-compatible` + `custom-caption-renderer` (overlay local `.srt`/`.vtt` disponível quando há contêiner válido). |
