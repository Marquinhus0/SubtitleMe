# Sprint 29.0 — Netflix Native Dual Subtitles Pilot

## 1. Resumo executivo

A **Sprint 29.0** implementou e validou **ao vivo no Chrome Stable (`Chrome/158.0.0.0`)** a exibição simultânea de **duas legendas nativas da Netflix** sob a política opt-in definida no [ADR_001_OTT_NATIVE_SUBTITLE_CAPTURE_POLICY.md](file:///e:/SubtitleMe/SubtitleMe/docs/ADR_001_OTT_NATIVE_SUBTITLE_CAPTURE_POLICY.md), sem monkey-patching de `fetch`/`XHR`/`JSON.parse`, sem bypass de DRM, sem backend e com processamento 100% local.

O proprietário do projeto validou o fluxo real completo na Netflix (`/browse` → `/watch` → troca de títulos/episódios → fullscreen → seek → 2 idiomas nativos simultâneos) com resultado **`PASS`**.

---

## 2. Arquitetura implementada

| Componente | Arquivo | Responsabilidade |
|---|---|---|
| **Parser TTML/DFXP** | `packages/subtitle-parser/src/ttml-parser.ts` | Parse puro e seguro (sem `innerHTML`) de legendas TTML/DFXP (`imsc1.1/text`) com ticks (`ttp:tickRate`), `s`/`ms`/`m`/`h`, `HH:MM:SS.mmm`, `<br/>` e entidades HTML. |
| **Observador MAIN-world** | `apps/chrome-extension/src/content/netflix-main-observer.ts` | Ativo exclusivamente em `/watch` após opt-in; lista idiomas via `player.getTimedTextTrackList()`, observa URLs `nflxvideo.net/?o=...` via `PerformanceObserver` padrão (`type: 'resource'`), resolve sob demanda as URLs dos 2 idiomas escolhidos e reseta estado ao sair de `/watch` ou trocar de `movieId`. |
| **Adapter Netflix** | `apps/chrome-extension/src/content/adapters/netflix-adapter.ts` | Casa exclusivamente com `.watch-video--player-view` ou `/watch` (ignora trailers da home `/browse`) e fornece contêiner estável para o overlay. |
| **Bridge Isolada** | `apps/chrome-extension/src/content/netflix-bridge.ts` | Valida mensagens `window.postMessage` (origem + esquema), baixa apenas os 2 idiomas ativos (limite de segurança 2 MB, `credentials: 'omit'`), alimenta `TrackManager` e oculta reversivelmente `.player-timedtext`. |
| **Permissão Opt-in & SW** | `apps/chrome-extension/public/manifest.json`, `apps/chrome-extension/src/background/service-worker.ts`, `apps/chrome-extension/src/popup/App.vue` | `optional_host_permissions: ["*://*.netflix.com/*"]`, registro dinâmico de `content/netflix-main.js` (`world: 'MAIN'`, `document_start`) + `content/index.js` apenas após consentimento explícito no Popup. |

---

## 3. Validação executada

- **Automatizado**: `typecheck` PASS, `lint` PASS (`0` erros), `49/49` suítes Vitest (`253 passed | 1 skipped`, incluindo `tests/unit/netflix-native-pilot.test.ts`), `build` PASS (`dist/content/netflix-main.js` gerado), `7/7` suítes E2E PASS.
- **Manual ao vivo (Netflix no Chrome Stable)**: **PASS** — 2 legendas nativas simultâneas, sem captura indevida em `/browse`, limpeza limpa entre títulos/episódios, fullscreen e seek validados pelo proprietário do projeto.

---

## 4. Segurança, privacidade e integridade

- `permissions`: preservadas (`storage`, `activeTab`, `scripting`).
- `optional_host_permissions`: apenas `*://*.netflix.com/*` (opt-in revogável a qualquer momento no Popup).
- Zero DRM bypass, zero coleta de credenciais/cookies, zero backend, zero telemetria.
- Artefatos `v1.0.0` e `v1.0.1` preservados intactos; nenhum `commit`, `push`, `merge`, `tag` ou release executado.

---

## 5. Próximo passo sugerido

Replicar o mesmo padrão opt-in (ADR-001) para **Prime Video** (`Sprint 29.1`) e **Max** (`Sprint 29.2`), usando o mesmo `parseTtml` / `parseVtt`, `TrackManager` e `OverlayManager`.
