# ADR-001 — OTT Native Subtitle Capture Policy (Opt-In Read-Only Architecture)

- **Data**: 2026-11-28
- **Status**: Aprovado pelo proprietário do projeto
- **Contexto**: Sprints 28.1.1 (Prime Video), 28.2 (Max) e 28.3 (Netflix) comprovaram com evidência real que 3/3 grandes plataformas OTT DRM retornam `video.textTracks.length === 0`, exibem apenas 1 legenda por vez na UI e não expõem faixas nativas via APIs públicas HTML5 (`Classe C`).
- **Piloto inicial aprovado**: **Netflix** (Sprint 29.0).

---

## 1. Decisão

Flexibilizar controladamente **duas restrições técnicas específicas** para viabilizar a exibição de **duas legendas nativas simultâneas** em plataformas OTT selecionadas pelo usuário:

1. **Permissões opcionais sob demanda (`optional_host_permissions`)**:
   - Solicitar acesso por domínio somente quando o usuário optar explicitamente por ativar a integração daquela plataforma (ex.: `*://*.netflix.com/*` no piloto da Sprint 29.0).
   - Nunca solicitar `<all_urls>` nem permissões amplas permanentes na instalação.
2. **Observação read-only de metadados de legenda em `world: "MAIN"` + ponte validada**:
   - Permitir um adaptador isolado por plataforma que observa exclusivamente metadados/URLs de faixas de legenda em texto (TTML/DFXP/WebVTT) já entregues ao navegador autenticado do usuário, encaminhando apenas dados de legenda sanitizados para o content script (`ISOLATED` world) via `window.postMessage` com validação estrita de origem e esquema.

---

## 2. Linhas Vermelhas Inegociáveis (Continuam Proibidas)

- **Zero bypass de DRM**: fluxos de vídeo/áudio Widevine/PlayReady/EME nunca são interceptados, modificados ou contornados.
- **Zero backend / zero upload / zero telemetria**: todo parsing e sincronização ocorrem 100% localmente no navegador.
- **Zero coleta de credenciais, cookies, tokens de sessão ou dados pessoais**.
- **Zero modificação de requisições de autenticação, billing ou licença**.
- **Preservação do release `v1.0.0`**: os artefatos publicados (`subtitleme-chrome-v1.0.0.zip` e `subtitleme-stremio-v1.0.1.tar.gz`) permanecem intocados até decisão futura de release `v2.0`.

---

## 3. Arquitetura do Piloto #1 — Netflix (Sprint 29.0)

1. **Manifesto (`apps/chrome-extension/public/manifest.json`)**:
   - Manter `permissions: ["storage", "activeTab", "scripting"]`.
   - Adicionar `optional_host_permissions: ["*://*.netflix.com/*"]` (opt-in explícito do usuário).
2. **Parser TTML/DFXP (`packages/subtitle-parser`)**:
   - Implementar parser puro, sanitizado (sem `innerHTML`, apenas `textContent`) para legendas TTML/DFXP da Netflix (`<p begin="..." end="...">` com suporte a `t` ticks, `s`/`ms` e `hh:mm:ss.mmm`), reutilizando `SubtitleCue` e `TrackManager`.
3. **Observador Netflix Read-Only (`world: "MAIN"` → `ISOLATED`)**:
   - Injetado sob demanda apenas em `netflix.com` após consentimento do usuário.
   - Captura a lista de faixas de legenda (idioma, label, URL de legenda em texto) do título em reprodução e envia via `postMessage` validado para o `PlayerLifecycleManager`.
4. **Reutilização do Core Existente**:
   - `TrackManager` (2 slots independentes), `MediaSyncController` (sync por `video.currentTime`), `OverlayManager` + `ShadowRenderer` (Shadow DOM + fullscreen) permanecem como motor único de renderização.
   - Fallbacks (HTML5 `TextTrack` + `.srt`/`.vtt` local) permanecem intactos para todos os demais sites.

---

## 4. Riscos Aceitos e Mitigações

- **Quebra por mudança de formato da plataforma**: mitigada por isolamento estrito em adaptador específico (`netflix-adapter`) com fallback gracioso para overlay local `.srt`/`.vtt`.
- **Revisão da Chrome Web Store**: mitigada pelo uso de `optional_host_permissions` (opt-in), política de privacidade transparente e processamento 100% local.
