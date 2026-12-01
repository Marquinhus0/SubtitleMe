# SPRINT 29.7 — FINAL ARCHITECTURE & SECURITY AUDIT

**Projeto:** SubtitleMe (TypeScript + pnpm + Vue 3 + Vite — Chrome Extension Manifest V3 + Stremio Addon)  
**Branch auditada:** `sprint-29-4-hardening`  
**HEAD auditado:** `2ba03ccbcfcf469d953da46fad0a4546ab023a22`  
**Data:** 2026-11-29  
**Tipo:** Auditoria independente somente-leitura (nenhum arquivo de código de produção, manifest ou release foi alterado)  
**Veredito Geral de Maturidade Técnica:** **APROVADO COM RESSALVAS MENORES** (**0 achados Críticos**, **0 Altos**, **0 Médios**, **4 achados Baixos / Defesa em Profundidade**, **2 achados Operacionais/Governança**).

---

## 1. Fase 1 — Estado Git e Integridade dos Releases

### 1.1 Branch, HEAD e Commits Consolidados
- **Branch ativa:** `sprint-29-4-hardening`
- **HEAD atual:** `2ba03ccbcfcf469d953da46fad0a4546ab023a22`
- **6 commits locais da Sprint 29.5B confirmados íntegros:**
  1. `88cf0dd` — `fix(extension): stabilize dual subtitle lifecycle and store (Sprint 28.4)`
  2. `1b87380` — `feat(parser): add TTML2 timed-text parser for OTT native subtitles`
  3. `3750130` — `feat(ott): add hardened Netflix, Prime Video, and Max native bridges & observers`
  4. `b3590cb` — `feat(extension): wire OTT opt-in permissions, shell lifecycle, and popup UI`
  5. `f6081da` — `test(ott): add unit, hardening, and Prime QA Lab E2E suites + QA hygiene`
  6. `2ba03cc` — `docs(ott): add Sprints 28–29.5A research, audit, hardening, and compatibility docs`

### 1.2 Alterações posteriores à Sprint 29.5B (Working Tree)
- **Sprint 29.6 (Advanced Appearance Customization — não commitada, conforme restrição):**
  - 9 arquivos modificados (`M`): `packages/shared-types/src/{settings,settings-validation}.ts`, `packages/subtitle-renderer/src/{index,shadow-renderer}.ts`, `apps/chrome-extension/src/stores/settings.store.ts`, `apps/chrome-extension/src/components/SubtitlePreview.vue`, `apps/chrome-extension/src/options/App.vue`, `apps/chrome-extension/src/i18n/{en,pt-BR}.ts`.
  - 5 arquivos novos (`??`): `packages/subtitle-renderer/src/style-engine.ts`, `apps/chrome-extension/src/components/{TrackStyleEditor,AppearanceEditor}.vue`, `tests/unit/advanced-appearance.test.ts`, `docs/SPRINT_29_6_ADVANCED_APPEARANCE_CUSTOMIZATION.md`.
- **Arquivos não rastreados preservados:** 11 PNGs em `artifacts/chrome-web-store/`, 38 relatórios históricos pré-Sprint 28, `docs/SPRINT_29_5B_LOCAL_CONSOLIDATION.md` e este relatório `docs/SPRINT_29_7_FINAL_ARCHITECTURE_SECURITY_AUDIT.md`.

### 1.3 Integridade dos Releases Históricos (SHA-256)
- `dist/release/subtitleme-chrome-v1.0.0.zip`: `1AD6F228390B3CE17E77A4A863BABD2655D281F9F4B3A7AEC01D58DDC9DC0F99` (**Intacto**)
- `dist/release/subtitleme-stremio-v1.0.1.tar.gz`: `AE0C27694B609C9585266AF4A8F72F55A9E1412E78A58A1BE2C6061A08B40E5D` (**Intacto**)

---

## 2. Fase 2 — Auditoria Arquitetural

### 2.1 Avaliação por Camada e Componente

| Componente / Pacote | Responsabilidade | Acoplamento | Ciclo de Vida / Memória | Parecer |
| :--- | :--- | :--- | :--- | :--- |
| `PlayerDetector` | Descoberta e ranking de `<video>` (DOM, Shadow DOM aberto, same-origin iframes) | Baixo | Listeners por `<video>` removidos no `dispose()` | **Sólido** |
| `PlayerLifecycleManager` | Orquestração de sessão por vídeo, sync engine, bridges OTT e mensagens runtime | Moderado (orquestrador central esperado) | Dispose idempotente de bridges, overlays e timers | **Sólido** |
| `PlatformRegistry` + `PlayerAdapter` | Registro de adapters (Netflix, Prime, Max, Video.js, Plyr, Shaka, Native) | Baixo | Stateless por seleção de adapter | **Sólido** |
| `TrackManager` (`subtitle-core`) | Gestão de faixas nativas/locais e seleção dual | Baixo | Sem vazamentos | **Sólido** |
| `OverlayManager` + `ShadowSubtitleRenderer` | Montagem Shadow DOM, re-parenting em fullscreen, guard `#dv-web-player`, host fixo Max | Baixo | `ResizeObserver` + `fullscreenchange` limpos em `unmount()`/`dispose()` | **Sólido** |
| `StyleEngine` (`style-engine.ts`) | Cálculo puro de CSS/posicionamento compartilhado entre Renderer e Live Preview | Zero acoplamento a DOM/Vue | Funções puras stateless | **Excelente** |
| `AppearanceEditor` + `TrackStyleEditor` + `SubtitlePreview` | Editor visual hierárquico + pré-visualização em tempo real | Baixo | Reatividade Vue limpa; zero divergence com o renderer | **Excelente** |
| `SettingsStore` + `SubtitleStore` | Estado Pinia, persistência em `chrome.storage.local` e IndexedDB, sincronização entre abas | Baixo | Subscribe externo único (`unsubscribeExternalChanges`), fallback gracioso em erro de storage | **Sólido** |
| `SubtitleParser` (SRT, VTT, TTML2) | Parsing puro de legendas sem `DOMParser` | Zero dependências externas | Stateless | **Excelente** |
| OTT Bridges & Observers (Netflix, Prime, Max) | Descoberta read-only em `world: MAIN` + fetch/parse lazy em `ISOLATED` | Baixo (`ott-bridge-utils.ts` + `main-observer-lifecycle.ts`) | `pagehide`/`pageshow` (bfcache) no Netflix/Max; `MutationObserver` + `sessionEpoch` + `PRIME_SESSION_RESET` no Prime | **Sólido** (ver `ARCH-29.7-01`) |
| `Stremio Addon` (`apps/stremio-addon`) | Addon local + página de configuração + cofre OS nativo (Windows Credential Manager) | Isolado | Testado em 11 suítes dedicadas | **Sólido** (ver `SEC-29.7-01`) |

### 2.2 Análise de Dependências Circulares (112 arquivos `.ts` escaneados)
- **Ciclos reais em runtime:** **0**.
- **Ciclo de tipos apenas (`ARCH-29.7-02` — Informativo):** `native-text-track-adapter.ts` ↔ `player-adapter.ts` (importação exclusivamente de tipos em uma direção, apagada na compilação TypeScript; sem impacto em runtime).

### 2.3 Consistência Preview ↔ Renderer e Popup ↔ Options ↔ Content
- **Preview vs. Renderer:** Ambos chamam `computeOverlayStyles(appearance, order, options)` em `packages/subtitle-renderer/src/style-engine.ts`, eliminando divergência visual.
- **Popup ↔ Options ↔ Content:** Compartilham o mesmo `SETTINGS_STORAGE_KEY` (`chrome.storage.local`) com propagação reativa via `chrome.storage.onChanged` e espelhamento automático de campos legados v1 (`fontSize`, `primaryColor`, `secondaryColor`, `position`, etc.) em `SettingsStore`, preservando compatibilidade total com os controles rápidos do Popup.

---

## 3. Fase 3 — Auditoria de Segurança e Privacidade

| Superfície | Controle Verificado | Status |
| :--- | :--- | :--- |
| **Manifest V3 & CSP** | `manifest_version: 3`, `script-src 'self'; object-src 'self'`, sem `unsafe-eval`, sem scripts remotos, sem fontes remotas | **PASS** |
| **Permissões** | `permissions: ["storage", "activeTab", "scripting"]`; `host_permissions` ausente; `optional_host_permissions` estrito aos 4 domínios OTT (`netflix.com`, `primevideo.com`, `max.com`, `hbomax.com`) sob opt-in explícito | **PASS** (ver `GOV-29.7-01`) |
| **Injeção `world: MAIN`** | Registrada dinamicamente pelo `service-worker.ts` apenas quando `chrome.permissions.contains` retorna `true`; removida automaticamente em `chrome.permissions.onRemoved`; Netflix e Max sem prototype wrapping (somente `PerformanceObserver`); Prime escopado a `PlaybackResources`/`StartSession`/`UpdateSession` | **PASS** |
| **Canal `window.postMessage`** | Todos os bridges e observers verificam `event.source === win && event.origin === win.location.origin` e `source` discriminado; Max valida `segments` com limites (`<= 40`, URL `<= 4096`, `offsetMs` finito `<= 24h`) | **PASS** (ver `SEC-29.7-03`) |
| **Parsing TTML / XML / VTT** | `ttml-parser.ts` usa parsing puro por regex/normalizador sem `DOMParser` nem `innerHTML` — imune a XXE, Billion Laughs e execução de scripts em XML | **PASS** |
| **Renderização & Prevenção de XSS** | Extensão Chrome: **0 ocorrências** de `innerHTML`, `outerHTML`, `document.write`, `eval`, `new Function` ou `v-html`; todas as legendas renderizadas estritamente via `textContent` em Shadow DOM isolado | **PASS** (ver `SEC-29.7-01` no Stremio Addon) |
| **Fetch de Legendas & Payload** | `createFetchSubtitleText(4 MB)` usa `{ credentials: 'omit' }` (zero envio de cookies/credenciais) e teto de 4 MB | **PASS** (ver `SEC-29.7-02`) |
| **Armazenamento & Privacidade** | 100% local (`chrome.storage.local` + IndexedDB na extensão; OS Vault no Stremio Addon); zero telemetria, zero analytics, zero backend na extensão, zero bypass de DRM | **PASS** |

---

## 4. Registro Consolidado de Achados

| ID | Severidade | Localização | Descrição / Evidência | Recomendação (para próxima sprint de hardening) |
| :--- | :--- | :--- | :--- | :--- |
| `SEC-29.7-01` | **Baixa** | `apps/stremio-addon/src/configure/configure-page.ts:1041` | `d.innerHTML = '<strong>' + it.title + '</strong>...' + msg` interpola `String(data.v1?.status \|\| '')` vindo do probe `/companion/opensubtitles/test` (servidor local `127.0.0.1`). | Substituir `innerHTML` por `document.createElement` + `textContent` para defesa em profundidade contra resposta externa malformada. |
| `SEC-29.7-02` | **Baixa** | `apps/chrome-extension/src/content/ott-bridge-utils.ts:39`, `max-main-observer.ts:590` | `fetch(url, { credentials: 'omit' })` valida HTTPS na URL inicial, mas não verifica `response.url.startsWith('https://')` pós-redirect 3xx; `max-main-observer.ts` não aplica limite explícito de bytes no texto do manifesto `.mpd`. | Checar `if (response.url && !isSafeHttpsUrl(response.url)) throw ...` e impor teto de tamanho (ex.: 2 MB) na leitura do `.mpd` em `max-main-observer.ts`. |
| `SEC-29.7-03` | **Baixa** | `apps/chrome-extension/src/content/netflix-bridge.ts:249` | `NETFLIX_TRACK_URL_RESOLVED` valida `url.startsWith('https://')` em vez de `isSafeHttpsUrl(url)` (já importado no arquivo). | Trocar por `isSafeHttpsUrl(url)` para uniformidade com o restante dos bridges. |
| `ARCH-29.7-01` | **Baixa** | `netflix-bridge.ts`, `prime-video-bridge.ts`, `max-bridge.ts`, `max-main-observer.ts` | Caches em memória (`cueCacheByUrl`, `cueCacheByKey`, `seenMpdUrls`) não possuem limite máximo de entradas em sessões contínuas muito longas na mesma aba. | Adotar limite simples FIFO/LRU (ex.: 24 entradas) nos caches em memória. |
| `ARCH-29.7-02` | **Informativa** | `native-text-track-adapter.ts` ↔ `player-adapter.ts` | Ciclo de importação apenas de tipos (zero impacto em runtime). | Opcional: extrair a interface `PlayerAdapter` para arquivo dedicado se o pacote crescer. |
| `GOV-29.7-01` | **Operacional** | `apps/chrome-extension/public/manifest.json` | Versão ainda em `"1.0.0"` com `optional_host_permissions` dos 4 domínios OTT já presentes. | Antes de publicar na Chrome Web Store: incrementar versão (ex.: `2.0.0`), atualizar Política de Privacidade e preparar justificativa de `optional_host_permissions` + `world: MAIN`. |

---

## 5. Qualidade Automatizada e Veredito Final

- **Baseline verificado:** `typecheck` (9/9 PASS), `lint` (0 erros/warnings), **53/53** arquivos Vitest (**279 passed | 1 skipped**), `build` (9/9 + 5 alvos Vite da extensão) e **7/7** suítes E2E em **PASS** + validação manual aprovada (Netflix, Prime Video, Max e Appearance 29.6.1).
- **Veredito:**
  - **Pronto para consolidação local da Sprint 29.6:** **SIM** (aguardando autorização explícita do proprietário; os 4 achados de severidade Baixa podem ser endereçados em uma mini-sprint de hardening opcional antes ou depois da consolidação).
  - **Pronto para publicação imediata na Chrome Web Store:** **NÃO** até concluir os itens operacionais de `GOV-29.7-01` (bump de versão, Política de Privacidade e pacote de release novo).
