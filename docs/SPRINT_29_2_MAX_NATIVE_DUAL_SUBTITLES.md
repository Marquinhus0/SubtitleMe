# Sprint 29.2 — Max / HBO Max Native Dual Subtitles Pilot

## 1. Resumo executivo

A **Sprint 29.2** implementou e validou **ao vivo no Chrome Stable (`Chrome/158.0.0.0`)** a exibição simultânea de **duas legendas nativas da Max / HBO Max** (`hbomax.com` e `max.com`) sob a política opt-in definida no [ADR_001_OTT_NATIVE_SUBTITLE_CAPTURE_POLICY.md](file:///e:/SubtitleMe/SubtitleMe/docs/ADR_001_OTT_NATIVE_SUBTITLE_CAPTURE_POLICY.md), usando **100% `PerformanceObserver` nativo** (zero alteração em `XMLHttpRequest`, `fetch`, `Response` ou `JSON`), com suporte completo a manifestos DASH multi-Period e **compensação automática de anúncios SSAI** (pré-roll e mid-roll).

Com esta validação, as **3 principais plataformas OTT** (**Netflix**, **Prime Video** e **Max**) estão todas validadas ao vivo com **2 legendas nativas simultâneas**.

---

## 2. Arquitetura implementada e aprendizados de campo

| Componente | Arquivo | Responsabilidade |
|---|---|---|
| **Observador MAIN-world** | `apps/chrome-extension/src/content/max-main-observer.ts` | Usa exclusivamente `PerformanceObserver({ type: 'resource', buffered: true })` em `/video/watch` (compatível com o WAF/anti-bot da Akamai na HBO Max, sem tocar em nenhum protótipo nativo). Lê o `.mpd`, ignora bumpers `-free.`, une todos os capítulos/Periods do filme por idioma, calcula automaticamente `offsetMs = (periodStart - cumulativeFeatureSec) × 1000` para compensar anúncios SSAI e reseta o estado na troca de rota SPA. |
| **Adapter Max** | `apps/chrome-extension/src/content/adapters/max-adapter.ts` | Casa exclusivamente com `#layer-root-player-screen` ou `/video/watch`, ignorando previews da Home. |
| **Bridge Isolada** | `apps/chrome-extension/src/content/max-bridge.ts` | Valida mensagens `window.postMessage`, baixa e concatena os segmentos `.vtt` (ou `.ttml`) apenas dos 2 idiomas selecionados aplicando o `offsetMs` SSAI de cada capítulo, trata `MAX_SESSION_RESET` na troca de filme/série e oculta reversivelmente `[data-testid="caption_renderer_overlay"]`. |
| **Overlay `fixed` sem interferência React** | `apps/chrome-extension/src/content/overlay-manager.ts` | Aplica `position: fixed; inset: 0; z-index: 2147483647` no host sobre `#layer-root-player-screen` sem mutar `video.parentElement` nem `style.position`. |
| **Permissão Opt-in & SW** | `apps/chrome-extension/public/manifest.json`, `apps/chrome-extension/src/background/service-worker.ts`, `apps/chrome-extension/src/popup/App.vue` | `optional_host_permissions` incluindo `*://*.max.com/*` e `*://*.hbomax.com/*`, registro dinâmico de `content/max-main.js` + `content/index.js` apenas após opt-in no Popup. |

---

## 3. Validação executada

- **Automatizado**: `typecheck` PASS, `lint` PASS (`0` erros), `51/51` suítes Vitest (`258 passed | 1 skipped`, incluindo `tests/unit/max-native-pilot.test.ts` com teste de `.mpd` SSAI pré-roll + mid-roll), `build` PASS (`dist/content/max-main.js` gerado).
- **Manual ao vivo (Max / HBO Max no Chrome Stable)**: **PASS** — filmes e séries com e sem anúncios SSAI, troca de títulos SPA e 2 legendas nativas sincronizadas validadas pelo proprietário do projeto.

---

## 4. Segurança, privacidade e integridade

- `permissions`: preservadas (`storage`, `activeTab`, `scripting`).
- `optional_host_permissions`: `*://*.netflix.com/*`, `*://*.primevideo.com/*`, `*://*.max.com/*`, `*://*.hbomax.com/*` (opt-in individual e revogável no Popup).
- Zero DRM bypass, zero coleta de credenciais/cookies, zero backend, zero telemetria.
- Artefatos `v1.0.0` e `v1.0.1` preservados intactos; nenhum `commit`, `push`, `merge`, `tag` ou release executado.
