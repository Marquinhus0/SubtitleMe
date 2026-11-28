# SubtitleMe — Sprint 26.5: Multi-Player Adapter Expansion

**Data:** 2026-11-28  
**Branch:** `sprint-26-5-multi-player-adapters` (baseada em `origin/sprint-26-4-same-origin-iframes` @ `829b905`)  
**Escopo:** Chrome Extension (expansão de adaptadores de players preservando MV3, permissões e privacidade)  
**Fora de escopo:** Pacote aprovado `v1.0.0` (`dist/release/subtitleme-chrome-v1.0.0.zip`) e Stremio Addon `v1.0.1` GA (ambos intocados)

---

## 1. Resumo Executivo

A Sprint 26.5 expandiu a compatibilidade do SubtitleMe com bibliotecas populares de reprodução de vídeo (**Video.js**, **Plyr**, **HLS.js** e **Shaka Player**), preservando a arquitetura modular de `PlatformRegistry`, `PlayerAdapter`, `NativeSubtitleObserver`, `OverlayManager`, `subtitle-core`, `subtitle-sync` e `subtitle-renderer`.

Todas as integrações utilizam exclusivamente convenções públicas de DOM e a API padrão HTML5 `TextTrack`, sem acesso a variáveis privadas (`window.*`), sem `world: "MAIN"`, sem `allFrames`, sem alteração de `manifest.json` ou permissões e sem contorno de DRM/autenticação.

---

## 2. Arquitetura e Adaptadores Implementados

### Registro Padrão (`createDefaultPlatformRegistry`)

Em `apps/chrome-extension/src/content/adapters/index.ts`, o `PlatformRegistry` consulta adaptadores por prioridade decrescente antes de recorrer ao fallback genérico `NativeTextTrackAdapter`:

| Prioridade | `adapterId` | `playerName` | Arquivo | Estratégia |
|---|---|---|---|---|
| `30` | `videojs` | `Video.js` | `adapters/videojs-adapter.ts` | Corresponde a `.vjs-tech` ou ancestrais `.video-js` / `[data-vjs-player]`; monta o overlay no contêiner `.video-js` (alinhado com barra de controles e fullscreen) e reutiliza `NativeTextTrackAdapter` + `NativeSubtitleObserver`. |
| `25` | `plyr` | `Plyr` | `adapters/plyr-adapter.ts` | Corresponde a ancestrais `.plyr` / `.plyr__video-wrapper`; monta o overlay na raiz `.plyr` (garantindo estabilidade em fullscreen e posicionamento sobre `.plyr__video-wrapper`) e reutiliza `NativeTextTrackAdapter` + `NativeSubtitleObserver`. |
| `20` | `shaka-player` | `Shaka Player` | `adapters/shaka-adapter.ts` | Corresponde a `.shaka-video-container`, `[data-shaka-player-container]` ou `[data-shaka-player]`; monta o overlay em `.shaka-video-container` e inspeciona `.shaka-text-container` via DOM público para reportar `custom-caption-renderer` quando o Shaka UI não expõe cues em `video.textTracks`. |
| `0` (fallback) | `html5-generic` | `HTML5 Native` | `native-text-track-adapter.ts` | Fallback genérico para `<video>` HTML5 padrão e **HLS.js** (que injeta `TextTrack`s nativas diretamente via `video.addTextTrack()`). |

### Decisão Técnica — HLS.js (Fase 4)

- **Avaliação:** O HLS.js anexa-se diretamente a um `HTMLVideoElement` padrão via Media Source Extensions (MSE) e não impõe classes ou contêineres DOM próprios. Para legendas WebVTT, popula `video.textTracks` nativamente (`addTextTrack` + `VTTCue`), disparando `addtrack`, `removetrack` e `cuechange`.
- **Decisão:** **Não criar adaptador dedicado para HLS.js.** Detectar HLS.js exigiria inspecionar `window.Hls` ou propriedades privadas no `<video>`, o que viola a Restrição #4. O `NativeTextTrackAdapter` + `NativeSubtitleObserver` já atendem integralmente fluxos HLS.js, incluindo troca de qualidade ABR, adição dinâmica de faixas, seeks e reinicialização — comportamento validado em `tools/qa-lab/public/players/hlsjs.html` e `tests/e2e/qa-lab-adapters.mjs`.

### Evolução do Diagnóstico (Fase 7)

- `CompatibilityReport` e `FrameCompatibilitySummary` (`packages/shared-types/src/player.ts`) passaram a incluir:
  - `playerName?: string | null` — identificação legível do player sem expor URLs ou hostnames.
  - Novo motivo de limitação `'custom-caption-renderer'` em `CompatibilityReason`.
- `PlayerAdapter` recebeu o gancho opcional `getLimitationReasons?(video: HTMLVideoElement): CompatibilityReason[]`.
- `CompatibilityPanel.vue` e os dicionários `en.ts` / `pt-BR.ts` exibem `playerName` e orientação clara quando o player usa renderizador próprio de legendas (como Shaka UI `UITextDisplayer`), mantendo os 4 estados oficiais (`compatible`, `partially-compatible`, `unsupported`, `unknown`) sem declarar compatibilidade falsa.

---

## 3. Matriz de Compatibilidade Atualizada

| Player / Ambiente | Adaptador | `playerName` | Estado Esperado | Legendas Nativas Duplas | Overlay Local (`.srt`/`.vtt`) | Fullscreen | Shadow DOM Aberto | Iframe Same-Origin | Limitações Documentadas |
|---|---|---|---|---|---|---|---|---|---|
| HTML5 `<video>` nativo | `html5-generic` | `HTML5 Native` | `compatible` | Sim | Sim | Sim | Sim | Sim | Exige faixas `subtitles`/`captions` acessíveis para estado `compatible`. |
| **Video.js** | `videojs` | `Video.js` | `compatible` | Sim | Sim | Sim (`.video-js`) | Sim | Sim | Depende de faixas expostas via `video.textTracks`; emulação pura em JS sem `TextTrack` recai para `partially-compatible`. |
| **Plyr** | `plyr` | `Plyr` | `compatible` | Sim | Sim | Sim (`.plyr`) | Sim | Sim | Provedores incorporados cross-origin (YouTube/Vimeo via iframe externo) permanecem inacessíveis por política de origem. |
| **HLS.js** | `html5-generic` | `HTML5 Native` | `compatible` | Sim | Sim | Sim | Sim | Sim | Sem assinatura DOM própria; funciona nativamente quando o fluxo WebVTT popula `video.textTracks`. |
| **Shaka Player (NativeTextDisplayer)** | `shaka-player` | `Shaka Player` | `compatible` | Sim | Sim | Sim (`.shaka-video-container`) | Sim | Sim | Requer `NativeTextDisplayer` ou elementos `<track>` nativos. |
| **Shaka Player (UITextDisplayer / padrão UI)** | `shaka-player` | `Shaka Player` | `partially-compatible` | Não (`custom-caption-renderer`) | Sim | Sim (`.shaka-video-container`) | Sim | Sim | Shaka UI renderiza legendas em `.shaka-text-container` fora de `video.textTracks`. Não fazemos scraping nem acesso a instâncias privadas; o overlay local continua funcional e o diagnóstico informa a limitação honestamente. |
| Iframe Cross-Origin / Shadow DOM Fechado | — | — | `partially-compatible` / `unknown` | Não | Não | — | Não | Não | Restrição de segurança do navegador preservada (`coverage: 'partial'`). |

---

## 4. Fixtures de QA Lab e Testes Criados (Fase 6)

### Fixtures locais (sem dependências externas)
- `tools/qa-lab/public/players/index.html` — Hub multi-player e hospedagem em iframe same-origin.
- `tools/qa-lab/public/players/videojs.html` — Estrutura `.video-js` / `.vjs-tech` com 3 `<track>` WebVTT, seek, troca de faixa, fullscreen, multi-vídeo, remoção/reinicialização e Shadow DOM aberto.
- `tools/qa-lab/public/players/plyr.html` — Estrutura `.plyr` / `.plyr__video-wrapper` com 3 `<track>` WebVTT, seek, fullscreen e remoção/reinicialização.
- `tools/qa-lab/public/players/hlsjs.html` — Comportamento HLS.js com `video.addTextTrack()` dinâmico, simulação de troca ABR (`720p → 1080p`), adição dinâmica de faixa `es`, seek e reinicialização.
- `tools/qa-lab/public/players/shaka.html` — Dois modos controlados (`?mode=custom` com `.shaka-text-container` sem `TextTrack`, e `?mode=native` com 3 `<track>` nativos).

### Suítes automatizadas adicionadas
- `tests/unit/multi-player-adapters.test.ts` — 9 testes unitários cobrindo prioridade do registro, detecção, contêineres de overlay, deduplicação de sessões, remoção/reinicialização, Shaka custom vs. native, HLS.js fallback e `CompatibilityPanel`.
- `tests/e2e/qa-lab-adapters.mjs` — 6 cenários reais em Chromium (Playwright) injetando apenas `apps/chrome-extension/dist/content/index.js` no frame principal.

---

## 5. Resultados da Regressão Completa (Fase 8)

| Verificação | Comando | Resultado | Detalhes / Evidências |
|---|---|---|---|
| Typecheck | `corepack pnpm -r typecheck` | **PASS** (`0`) | Todos os 6 pacotes + 3 apps (`chrome-extension`, `landing-page`, `stremio-addon`) sem erros. |
| Lint | `corepack pnpm lint` (`eslint .`) | **PASS** (`0`) | `0` erros, `0` warnings. |
| Unit & Integration | `corepack pnpm test` (`vitest run`) | **PASS** (`0`) | `45/45` arquivos, `235 passed \| 1 skipped (236)` — inclui `multi-player-adapters.test.ts (9/9)`. |
| Build | `corepack pnpm -r build` | **PASS** (`0`) | `apps/chrome-extension/dist/content/index.js` (`54.08 kB`), `landing-page` e `stremio-addon` compilados sem erros. |
| QA Lab 24.1 | `node tests/e2e/qa-lab.mjs` | **PASS** (`0`) | 3 faixas (`pt-BR`, `en`, `es`), 4 checagens de sincronização, `consoleErrors: 0`, `pageErrors: 0`. |
| QA Lab Shadow DOM 26.2 | `node tests/e2e/qa-lab-shadow.mjs` | **PASS** (`0`) | `8/8` cenários (DOM, Shadow aberto, aninhado, dinâmico, remoção, fechado preservado). |
| QA Lab Same-Origin Iframes 26.4 | `node tests/e2e/qa-lab-iframes.mjs` | **PASS** (`0`) | `9/9` cenários (same-origin, aninhado, Shadow em iframe, remoção, navegação, cross-origin parcial). |
| Chrome Extension E2E | `node tests/e2e/chrome-extension.mjs` | **PASS** (`0`) | `mount=24ms`, `srtImport=86ms`, `fiveVideos=233ms`, `pageErrors=0`. |
| **Adapters E2E (26.5)** | `node tests/e2e/qa-lab-adapters.mjs` | **PASS** (`0`) | `6/6` cenários (Video.js + multi-vídeo + Shadow DOM, Plyr, HLS.js ABR/dinâmico, Shaka custom, Shaka native, iframe same-origin com Video.js). |

> **Nota sobre falhas preexistentes vs. novas:** Nenhuma falha nova ou preexistente nos testes automatizados. Durante o desenvolvimento, 2 ajustes foram necessários e resolvidos antes da aprovação final: (1) tipagem ampla (`: string` / `: number`) nos campos `readonly` de `NativeTextTrackAdapter` para herança limpa em TypeScript; (2) na fixture `videojs.html`, anexar o open ShadowRoot ao nó antes de inseri-lo no DOM para acionar imediatamente o `MutationObserver`.

---

## 6. Verificação de Integridade e Conformidade

- `apps/chrome-extension/manifest.json`: **intocado** (MV3, `storage`, `activeTab`, `scripting`, sem `host_permissions`, sem `allFrames`, sem `world: "MAIN"`).
- `packages/subtitle-core`, `packages/subtitle-sync`, `packages/subtitle-renderer`: **intocados**.
- `apps/stremio-addon`: **intocado**.
- `dist/release/subtitleme-chrome-v1.0.0.zip`: SHA-256 `1AD6F228390B3CE17E77A4A863BABD2655D281F9F4B3A7AEC01D58DDC9DC0F99` (**intacto**).
- `dist/release/subtitleme-stremio-v1.0.1.tar.gz`: SHA-256 `AE0C27694B609C9585266AF4A8F72F55A9E1412E78A58A1BE2C6061A08B40E5D` (**intacto**).
- Nenhum commit, push, tag, release, upload ou deploy foi executado.

---

## 7. Recomendações para a Sprint 26.6

1. **Validação manual em Chrome Stable** dos 4 players via `node tools/qa-lab/server.mjs` em `http://127.0.0.1:4173/players/` (incluindo confirmação visual do `CompatibilityPanel` no Popup exibindo `Video.js`, `Plyr`, `Shaka Player` e o aviso de `custom-caption-renderer`).
2. **Testes em sites reais controlados (opcional / manual)** com players Video.js, Plyr e HLS.js públicos sem DRM para confirmar posicionamento de overlay acima das barras de controle reais (z-index / margem inferior configurável).
3. **Estratégia futura para Shaka `UITextDisplayer`:** avaliar apenas se houver interesse em modo explícito de importação local assistida no Popup quando `custom-caption-renderer` for detectado (mantendo proibição estrita de scraping ou acesso a instâncias privadas).
