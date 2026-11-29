# Sprint 29.1 — Prime Video Native Dual Subtitles Pilot

## 1. Resumo executivo

A **Sprint 29.1** implementou e validou **ao vivo no Chrome Stable (`Chrome/158.0.0.0`)** a exibição simultânea de **duas legendas nativas do Amazon Prime Video** sob a política opt-in definida no [ADR_001_OTT_NATIVE_SUBTITLE_CAPTURE_POLICY.md](file:///e:/SubtitleMe/SubtitleMe/docs/ADR_001_OTT_NATIVE_SUBTITLE_CAPTURE_POLICY.md), com processamento 100% local e zero bypass de DRM.

O proprietário do projeto validou a reprodução ao vivo no Prime Video (Home intacta, player `#dv-web-player` em tela normal, 2 legendas nativas TTML2 simultâneas) com resultado **`PASS`**.

---

## 2. Arquitetura implementada e correções de campo

| Componente | Arquivo | Responsabilidade |
|---|---|---|
| **Observador MAIN-world** | `apps/chrome-extension/src/content/prime-video-main-observer.ts` | Filtrado exclusivamente para endpoints de playback (`PlaybackResources`, `/cdp/playback/pes/StartSession`, `/cdp/playback/pes/UpdateSession`), deixando 100% das requisições da Home/catálogo intocadas. Extrai `subtitleUrls` (TTML2/WebVTT) e envia via `window.postMessage`. |
| **Bridge Isolada** | `apps/chrome-extension/src/content/prime-video-bridge.ts` | Valida mensagens por origem e esquema, baixa apenas os 2 idiomas selecionados (limite de 4 MB para TTML2 de filme inteiro, `credentials: 'omit'`), faz parse com `parseTtml` e oculta reversivelmente `.atvwebplayersdk-captions-overlay` / `.atvwebplayersdk-captions-text`. |
| **Proteção de layout `#dv-web-player`** | `apps/chrome-extension/src/content/overlay-manager.ts` | Evita aplicar `style.position = 'relative'` inline sobre `#dv-web-player`, preservando o `position: fixed` dinâmico da classe `.dv-player-fullscreen` do Prime Video. |
| **Permissão Opt-in & SW** | `apps/chrome-extension/public/manifest.json`, `apps/chrome-extension/src/background/service-worker.ts`, `apps/chrome-extension/src/popup/App.vue` | `optional_host_permissions` incluindo `*://*.primevideo.com/*`, registro dinâmico de `content/prime-video-main.js` + `content/index.js` apenas após consentimento explícito no Popup. |

---

## 3. Validação executada

- **Automatizado**: `typecheck` PASS, `lint` PASS (`0` erros), `50/50` suítes Vitest (`255 passed | 1 skipped`, incluindo `tests/unit/prime-video-native-pilot.test.ts`), `build` PASS (`dist/content/prime-video-main.js` gerado).
- **Manual ao vivo (Prime Video no Chrome Stable)**: **PASS** — Home normal, player `#dv-web-player` em tela cheia/normal sem regressão de layout e 2 legendas nativas simultâneas validadas pelo proprietário do projeto.

---

## 4. Segurança, privacidade e integridade

- `permissions`: preservadas (`storage`, `activeTab`, `scripting`).
- `optional_host_permissions`: `*://*.netflix.com/*` e `*://*.primevideo.com/*` (opt-in revogável individualmente no Popup).
- Zero DRM bypass, zero coleta de credenciais/cookies, zero backend, zero telemetria.
- Artefatos `v1.0.0` e `v1.0.1` preservados intactos; nenhum `commit`, `push`, `merge`, `tag` ou release executado.

---

## 5. Próximo passo sugerido

Avançar para a **Sprint 29.2 — Max Native Dual Subtitles Pilot** (`max.com` / `hbomax.com`), completando as 3 plataformas prioritárias já investigadas!
