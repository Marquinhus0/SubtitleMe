# Sprint 29.3 — Current Architecture Audit & Stabilization

## 1. Resumo executivo

A **Sprint 29.3** realizou uma auditoria técnica, arquitetural, de segurança/privacidade e de regressão sobre o estado atual do SubtitleMe após as Sprints 29.0 (Netflix), 29.1 (Prime Video) e 29.2 (Max / HBO Max), preservando integralmente o código funcional, as permissões e os artefatos históricos de release.

- **Regressão automatizada**: **100% PASS** (`typecheck`, `lint`, `51/51` Vitest com `258 passed | 1 skipped`, `build` e `7/7` suítes E2E, todos com `exit code 0`).
- **Integridade de releases**: `subtitleme-chrome-v1.0.0.zip` e `subtitleme-stremio-v1.0.1.tar.gz` **100% intactos** (SHA-256 confirmados).
- **Achados concretos identificados para estabilização na Sprint 29.4** (sem alteração de código nesta sprint):
  1. **Validação incompleta de `segments` em `max-bridge.ts`** (severidade média): `isValidDiscoveredTrack` valida `urls` (`https://`), mas não valida o array opcional `segments` consumido prioritariamente por `ensureTrackLoaded`.
  2. **Divergência de mecanismo entre plataformas**: Netflix e Max operam com **zero monkey-patching de protótipos**, enquanto Prime Video ainda envolve `Response.prototype.json`, `Response.prototype.text`, `XMLHttpRequest.prototype.open` e `XMLHttpRequest.prototype.send` (mesmo filtrado estritamente a endpoints de playback).
  3. **Higiene de ciclo de vida / listeners**: `PerformanceObserver` em `netflix-main-observer.ts` e `max-main-observer.ts` não é desconectado no `pagehide`; `prime-video-main-observer.ts` não limpa `state.lastPayload` ao retornar à Home.
  4. **Duplicação controlada entre as 3 bridges** (`netflix-bridge.ts`, `prime-video-bridge.ts`, `max-bridge.ts`).
  5. **Divergência documental na matriz e versionamento do `manifest.json`**: a tabela inferior da matriz ainda mostrava `NT` para Netflix/Prime/Max (corrigida nesta sprint), e `manifest.json` ainda declara `"version": "1.0.0"` apesar de já conter `optional_host_permissions` (diferente do ZIP histórico `v1.0.0`).
  6. **Riscos de políticas Chrome Web Store e interfaces não documentadas**: todas as 3 integrações OTT dependem de comportamento não documentado das plataformas (detalhado na Seção 8) e exigirão justificativa de *Single Purpose*, atualização da política de privacidade e revisão manual na CWS antes de qualquer publicação futura (`v2.0.0`).

---

## 2. Estado Git inicial

- **Branch atual**: `sprint-29-2-max-native-dual-subtitles`
- **HEAD**: `d3e62f2119472f526222be1e343a29f109b6df1b`
- **Alterações locais preservadas (sem commits, sem reset/clean)**:
  - **Modificados (14 arquivos)**: `apps/chrome-extension/package.json`, `apps/chrome-extension/public/manifest.json`, `apps/chrome-extension/src/background/service-worker.ts`, `apps/chrome-extension/src/content/adapters/index.ts`, `apps/chrome-extension/src/content/overlay-manager.ts`, `apps/chrome-extension/src/content/player-detector.ts`, `apps/chrome-extension/src/content/player-lifecycle.ts`, `apps/chrome-extension/src/i18n/en.ts`, `apps/chrome-extension/src/i18n/pt-BR.ts`, `apps/chrome-extension/src/popup/App.vue`, `apps/chrome-extension/src/stores/subtitle.store.ts`, `packages/subtitle-parser/src/index.ts`, `tests/unit/multi-player-adapters.test.ts`, e `docs/screenshots/qa-lab-evidence.png` *(arquivo regenerado automaticamente pela suíte E2E `qa-lab.mjs` — alteração não relacionada à implementação OTT)*.
  - **Novos (Sprints 28–29)**:
    - Adapters & bridges: `netflix-adapter.ts`, `prime-video-adapter.ts`, `max-adapter.ts`, `netflix-main-observer.ts`, `netflix-bridge.ts`, `prime-video-main-observer.ts`, `prime-video-bridge.ts`, `max-main-observer.ts`, `max-bridge.ts`.
    - Build configs: `vite.netflix.config.ts`, `vite.prime.config.ts`, `vite.max.config.ts`.
    - Parser: `packages/subtitle-parser/src/ttml-parser.ts`.
    - Testes & fixtures: `tests/unit/dual-subtitle-experience.test.ts`, `tests/unit/netflix-native-pilot.test.ts`, `tests/unit/prime-video-native-pilot.test.ts`, `tests/unit/prime-video-pilot.test.ts`, `tests/unit/max-native-pilot.test.ts`, `tests/e2e/qa-lab-prime-video.mjs`, `tools/qa-lab/public/players/prime-video.html`.
    - Docs Sprints 28–29: `ADR_001_OTT_NATIVE_SUBTITLE_CAPTURE_POLICY.md`, `STREAMING_PLATFORM_COMPATIBILITY_MATRIX.md`, `SPRINT_27_1_PR_DESCRIPTION.md`, `SPRINT_28_0..29_2_*.md`.
  - **Arquivos históricos locais não relacionados (preservados)**: `artifacts/chrome-web-store/` e `docs/SPRINT_17_1..23_6_*.md`.
- **Arquivos compartilhados entre as 3 integrações OTT**: `manifest.json`, `service-worker.ts`, `popup/App.vue`, `i18n/en.ts`, `i18n/pt-BR.ts`, `adapters/index.ts`, `player-lifecycle.ts`, `overlay-manager.ts`, `packages/subtitle-parser/src/ttml-parser.ts`.

---

## 3. Arquitetura atual

```
[Popup Vue 3] ──(chrome.permissions.request opt-in)──▶ [Service Worker]
                                                          │ registers (document_start, MAIN)
                                                          │ + (document_idle, ISOLATED)
                                                          ▼
[MAIN World: {netflix,prime-video,max}-main.js] ──(window.postMessage, same-origin)──▶
  [ISOLATED World: content/index.js]
    ├── PlayerDetector (DOM + Open Shadow DOM + Same-Origin Iframes)
    ├── PlatformRegistry (Video.js > Netflix > Prime Video > Max > Plyr > Shaka > HTML5 Generic)
    ├── PlayerLifecycleManager (1 sessão isolada por <video>)
    │     ├── {Netflix,PrimeVideo,Max}TrackBridge (lazy fetch 2 idiomas + parseTtml/parseVtt)
    │     ├── NativeSubtitleObserver (HTML5 video.textTracks para players padrão)
    │     ├── TrackManager (2 slots independentes: primary + secondary, offsets independentes)
    │     ├── MediaSyncController (rAF sincronizado em video.currentTime)
    │     └── OverlayManager + ShadowRenderer (Shadow DOM isolado + fullscreen)
```

---

## 4. Auditoria Netflix

- **Arquivos**: `netflix-main-observer.ts`, `netflix-adapter.ts`, `netflix-bridge.ts`, `vite.netflix.config.ts`.
- **Captura de faixas**: `player.getTimedTextTrackList()` via `window.netflix.appContext.state.playerApp.getAPI().videoPlayer` (interface interna não documentada do player) + `PerformanceObserver({ type: 'resource', buffered: true })` observando URLs `nflxvideo.net/?o=...` (sem `/range/`).
- **Resolução de URL do 2º idioma**: `resolveTrackUrl` serializa chamadas em `resolveChain` e alterna brevemente via `player.setTimedTextTrack(target)` (timeout `4500ms`), restaurando `previous` logo após capturar a URL.
- **Identificação de idiomas**: usa `bcp47` e `displayName`, filtrando `isNoneTrack`, `isImageBased`, `:none` e rótulos `Off`/`Desligadas`. Prioriza faixas regulares antes de `[CC]`/`SDH` e `Forced`.
- **Tratamento TTML**: `parseTtml` (`packages/subtitle-parser/src/ttml-parser.ts`) suporta `ttp:tickRate` (padrão `10_000_000`), `s`/`ms`/`m`/`h`, `HH:MM:SS.mmm`, `<br/>`, decodificação de entidades e remoção de `<script>`/`<style>` sem `innerHTML`.
- **Escopo de rota & reconstrução**: restrito a `location.pathname.startsWith('/watch')` e `.watch-video--player-view`; limpa estado (`lastPayload`, `resolvedUrls`, `observedSubUrls`) ao sair de `/watch` ou mudar `movieId`.
- **Pontos de atenção encontrados**:
  1. `perfObserver` e `window.addEventListener('message')` não são desconectados no `pagehide` (apenas `pollTimer` é limpo).
  2. `setTimedTextTrack(target)` provoca troca momentânea da faixa ativa interna da Netflix (comportamento funcional aceito no piloto, porém observável se o menu de legendas estiver aberto no exato momento da carga inicial).
  3. `extractNetflixTracksFromManifest` permanece no arquivo como código legado não chamado no runtime (mantido apenas porque possui testes unitários).

---

## 5. Auditoria Prime Video

- **Arquivos**: `prime-video-main-observer.ts`, `prime-video-adapter.ts`, `prime-video-bridge.ts`, `vite.prime.config.ts`.
- **Captura de faixas**: envolve `Response.prototype.json`, `Response.prototype.text`, `XMLHttpRequest.prototype.open` e `XMLHttpRequest.prototype.send`, filtrados estritamente pelo regex `/PlaybackResources|\/cdp\/playback\/pes\/(?:StartSession|UpdateSession)/i`.
- **Processamento TTML2**: baixa o arquivo completo `.ttml2` (limite de segurança `4 MB`, `credentials: 'omit'`) apenas para os 2 idiomas selecionados e processa com `parseTtml` (ou `parseVtt` se `.vtt`).
- **Layout & ciclo de vida**: `OverlayManager` não escreve `style.position = 'relative'` em `#dv-web-player` (preservando `.dv-player-fullscreen { position: fixed }`). `PrimeVideoTrackBridge` ignora `<video>` ociosos (`readyState === 0 && !video.closest('#dv-web-player')`).
- **Pontos de atenção encontrados**:
  1. **Única integração que ainda usa prototype wrapping** (`Response.prototype.*` e `XMLHttpRequest.prototype.*`). Embora restrito aos endpoints de playback e sem regressão observada na Home após o filtro, apresenta risco maior de detecção por scripts anti-tamper futuros do que `PerformanceObserver` puro.
  2. `prime-video-main-observer.ts` não limpa `state.lastPayload` quando `#dv-web-player` é fechado (depende de novo `StartSession` ao abrir outro título).
  3. Em `XMLHttpRequest.prototype.open`, a assinatura passa `async ?? true` explicitamente (diferente de `Reflect.apply`, embora compatível com a maioria dos clientes).

---

## 6. Auditoria Max / HBO Max

- **Arquivos**: `max-main-observer.ts`, `max-adapter.ts`, `max-bridge.ts`, `vite.max.config.ts`.
- **Captura de faixas**: **100% `PerformanceObserver({ type: 'resource', buffered: true })`** (zero prototype wrapping — compatível com o WAF/anti-bot da Akamai). Detecta URLs compatíveis com `/\.mpd(?:\?|$)|\/manifest/i` exclusivamente em `/video/watch`, realiza um único `fetch(url, { credentials: 'omit' })` do `.mpd` e analisa `<Period>` / `<AdaptationSet>` / `<Representation>`.
- **Multi-Period & compensação SSAI**:
  - Ignora `<Period>`s de vinheta `-free.` quando existem Periods do conteúdo principal.
  - Calcula `durationSec` por `Period@duration`, diferença `next.start - start` ou `MPD@mediaPresentationDuration`.
  - Une capítulos cronologicamente por `(language, isForcedNarrative, isSdh)` (limite `40` segmentos) e calcula `offsetMs = (period.startSec - cumulativeFeatureSec) * 1000` (ignorando desvios `< 50ms`).
  - Em `max-bridge.ts`, cada segmento aplica `start + shiftMs` e `end + shiftMs` antes de deduplicar e ordenar.
- **Renderização & ciclo de vida**: `OverlayManager` aplica `position: fixed; inset: 0; z-index: 2147483647` sobre `#layer-root-player-screen` sem alterar `style.position` e sem injetar em `video.parentElement`. Troca de rota `/video/watch/<id>` dispara `MAX_SESSION_RESET` (intervalo `500ms`), limpando caches e faixas.
- **Pontos de atenção encontrados**:
  1. **Defeito concreto de validação em `max-bridge.ts` (`isValidDiscoveredTrack`, linhas 26–44)**: valida `item.urls` (`https://`), **mas não valida `item.segments`**. Como `ensureTrackLoaded` prioriza `meta.segments` quando presente, um `postMessage` forjado na página poderia injetar `segments: [{ url: "http://..." / "file://...", offsetMs: 0 }]`.
  2. `perfObserver` em `max-main-observer.ts` não é desconectado no `pagehide`.
  3. `MPD_URL_RE` (`/\.mpd(?:\?|$)|\/manifest/i`) pode disparar um `fetch` extra inofensivo se a página tiver algum endpoint JSON com `/manifest` no caminho (descartado em `inspectMpd` por não conter `<AdaptationSet`).

---

## 7. Auditoria transversal

- **Isolamento entre plataformas**: excelente — cada plataforma tem seu próprio bundle `*-main.js` registrado apenas para seus domínios opt-in, seu próprio `PlayerAdapter` e sua própria bridge anexada condicionalmente por `adapter.id`.
- **PlayerDetector / PlatformRegistry / TrackManager / MediaSyncController**: estáveis, sem regressões; `PlayerDetector` limpa listeners em `untrackVideo` e `dispose`; `MediaSyncController` cancela `rAF` em `pause`/`ended`/`dispose`.
- **OverlayManager**: contém 2 exceções pontuais por ID/adapter (`dv-web-player`, `layer-root-player-screen`, `adapter.id === 'max'`). Funcionais e justificadas por evidência real, porém acoplam `OverlayManager` a detalhes de plataforma que futuramente podem virar propriedades declarativas no `PlayerAdapter` (ex.: `preserveContainerPosition`, `useFixedViewportHost`).
- **Duplicação de código**: `netflix-bridge.ts`, `prime-video-bridge.ts` e `max-bridge.ts` repetem ~60% de lógica idêntica (`defaultFetchText`, `applyVisualSuppression`, `isRecord`, estado de mapa/cache/supressão).
- **Falhas silenciosas**: blocos `catch {}` vazios nos `fetch` das bridges falham graciosamente sem quebrar o vídeo, mas não sinalizam ao `CompatibilityPanel` quando o download de uma legenda falha (ex.: `403`/timeout).
- **Corridas assíncronas**: `NetflixTrackBridge` serializa `resolveTrackUrl` via `resolveChain`; `MaxMainObserver` verifica `win.location.pathname === capturedPath` antes de publicar após o `fetch` do `.mpd`; `PrimeVideoTrackBridge` ainda não verifica mudança de `titleId` durante um `fetch` em voo (mitigado por `inflightTrackIds`, mas pode sobrescrever brevemente se o usuário trocar de título no meio do download).

---

## 8. Segurança e privacidade

### Permissões do Manifest V3 (`apps/chrome-extension/public/manifest.json`)
- `permissions`: `["storage", "activeTab", "scripting"]` (inalteradas).
- `optional_host_permissions`: `["*://*.netflix.com/*", "*://*.primevideo.com/*", "*://*.max.com/*", "*://*.hbomax.com/*"]` (opt-in explícito e revogável no Popup).
- **Divergência crítica para distribuição**: o `manifest.json` atual mantém `"version": "1.0.0"`, enquanto o pacote histórico `v1.0.0` aprovado não possui `optional_host_permissions`.

### Matriz de auditoria dos 3 mecanismos de captura

| Dimensão | Netflix | Prime Video | Max / HBO Max |
|---|---|---|---|
| **1. Interface utilizada** | `window.netflix...videoPlayer` (`getTimedTextTrackList`, `setTimedTextTrack`) + `PerformanceObserver` | `Response.prototype.{json,text}` + `XMLHttpRequest.prototype.{open,send}` | `PerformanceObserver({ type: 'resource', buffered: true })` + `fetch` |
| **2. Origem dos dados** | CDN `nflxvideo.net/?o=...` (TTML `imsc1.1/text`) | CDN `pv-cdn.net` / `aiv-cdn.net` (TTML2/VTT via `subtitleUrls`) | CDN `media.max.com` / `*.e.hbo` (`.mpd` + `.vtt`) |
| **3. Contexto de execução** | `MAIN` (descoberta) → `postMessage` → `ISOLATED` (`fetch` + parse) | `MAIN` (descoberta) → `postMessage` → `ISOLATED` (`fetch` + parse) | `MAIN` (`PerformanceObserver` + `fetch .mpd`) → `postMessage` → `ISOLATED` (`fetch .vtt` + parse) |
| **4. Dados acessados** | Lista de idiomas, `movieId`, URLs HTTPS de legendas em texto | `titleId` e `subtitleUrls` em respostas `PlaybackResources`/`StartSession`/`UpdateSession` | URLs `.mpd` em `/video/watch` e segmentos `.vtt` de legendas |
| **5. Dados armazenados** | Somente em memória da aba (cache de cues); nunca gravado em disco/IndexedDB | Somente em memória da aba | Somente em memória da aba |
| **6. Dados transmitidos** | Zero transmissão externa; apenas `fetch` local (`credentials: 'omit'`) das 2 faixas selecionadas | Zero transmissão externa; apenas `fetch` local (`credentials: 'omit'`) das 2 faixas selecionadas | Zero transmissão externa; apenas `fetch` local (`credentials: 'omit'`) do `.mpd` e das 2 faixas selecionadas |
| **7. Dependência não documentada** | **Sim** — API interna `window.netflix...videoPlayer` e padrão de URL `nflxvideo.net/?o=...` | **Sim** — endpoints `StartSession`/`PlaybackResources` e campo `subtitleUrls` + prototype wrapping | **Sim** — estrutura multi-Period e convenção `-free.` dos `.mpd` da Max |
| **8. Riscos técnicos e de distribuição** | Quebra se Netflix renomear API interna ou exigir auth/cookies no `.xml`; revisão manual CWS por `optional_host_permissions` + `world: MAIN` | Quebra se Prime mudar schema ou adotar anti-tamper contra prototype wrapping; revisão manual CWS | Validação pendente de `segments` no `postMessage`; quebra se Max mudar schema `.mpd`; revisão manual CWS |

- **Classificação honesta (evidência vs. risco pendente)**:
  - **Evidência técnica confirmada**: zero DRM bypass, zero coleta de credenciais/cookies, zero backend/telemetria, renderização via `textContent` (XSS-safe), opt-in granular por plataforma.
  - **Risco pendente de revisão**: compatibilidade com políticas da **Chrome Web Store** (uso de `world: "MAIN"`, `optional_host_permissions` para domínios de terceiros e termos de serviço das plataformas OTT) **não pode ser declarada aprovada** apenas por testes técnicos — exige revisão de política de privacidade, justificativa de *Single Purpose* e avaliação formal na CWS.

---

## 9. Dependências

- **Zero novas dependências externas** adicionadas em `package.json` raiz ou `apps/chrome-extension/package.json` (mantidas exclusivamente `vue`, `pinia`, pacotes internos `@subtitleme/*` e toolchain de build/testes existente).
- Zero SDKs de terceiros, zero serviços de tradução, zero backend/cloud.

---

## 10. Resultados automatizados

Todos os comandos executados em `2026-11-28` na branch `sprint-29-2-max-native-dual-subtitles`:

| Comando / Suíte | Exit Code | Resultado | Detalhes |
|---|---|---|---|
| `corepack pnpm -r typecheck` | `0` | **PASS** | Todos os pacotes e apps sem erros |
| `corepack pnpm lint` | `0` | **PASS** | `0` erros, `0` warnings |
| `corepack pnpm test` | `0` | **PASS** | `51/51` arquivos, `258 passed \| 1 skipped` *(+6 testes vs. Sprint 29.0: +2 Prime Video native, +3 Max native, +1 Netflix browse guard; 1 teste skipped pré-existente em `apps/stremio-addon/tests/release-readiness.test.ts`)* |
| `corepack pnpm -r build` | `0` | **PASS** | Inclui `dist/content/{index,netflix-main,prime-video-main,max-main}.js` |
| `node tests/e2e/qa-lab.mjs` | `0` | **PASS** | `consoleErrors: 0`, `pageErrors: 0` |
| `node tests/e2e/qa-lab-shadow.mjs` | `0` | **PASS** | `8/8` cenários |
| `node tests/e2e/qa-lab-iframes.mjs` | `0` | **PASS** | `9/9` cenários |
| `node tests/e2e/qa-lab-adapters.mjs` | `0` | **PASS** | `6/6` cenários |
| `node tests/e2e/chrome-extension.mjs` | `0` | **PASS** | Chromium real (`dist/`, `pageErrors: 0`) |
| `node tests/e2e/qa-lab-custom-renderer.mjs` | `0` | **PASS** | `5/5` cenários |
| `node tests/e2e/qa-lab-prime-video.mjs` | `0` | **PASS** | `4/4` cenários (fixture local) |

---

## 11. Evidências manuais

Revisão crítica dos relatórios `SPRINT_29_0`, `SPRINT_29_1` e `SPRINT_29_2`:

- **Evidência real confirmada pelo proprietário no Chrome Stable (`Chrome/158.0.0.0`)**:
  - **Netflix** (`SPRINT_29_0`): 2 legendas nativas TTML ao vivo, bloqueio de captura na Home (`/browse`), troca de título/episódio, seek e fullscreen confirmados pelo proprietário (`"ficou perfeito da netflix"`), apoiados por logs reais de Console (`timedTextCount: 32`, XML `imsc1.1/text` `10.063 bytes`).
  - **Prime Video** (`SPRINT_29_1`): Home intacta, player `#dv-web-player` com layout preservado após correção de `position: fixed`, e 2 legendas nativas TTML2 ao vivo confirmadas pelo proprietário (`"ficou perfeito a do prime video"`), apoiados por logs reais (`StartSession`, `.ttml2` `594.220 bytes`) e prints.
  - **Max / HBO Max** (`SPRINT_29_2`): 2 legendas nativas WebVTT ao vivo em filmes e séries (com e sem anúncios SSAI pré-roll/mid-roll), sem bloqueio Akamai após migração para `PerformanceObserver`, confirmadas pelo proprietário (`"deu super certo"`), apoiadas por logs reais (`mpdHits: 1`, `8` capítulos `.vtt`, `status: 200`, `overlayRect: 1536×729.6`).
- **Divergências / ressalvas documentais registradas**:
  1. As validações ao vivo foram confirmações funcionais globais do proprietário, **não** um protocolo granular item-a-item com logs individuais para `playbackRate 1.5x/2x`, offset independente por faixa ou troca de episódio no Prime Video.
  2. Fixtures (`qa-lab-prime-video.mjs` e testes Vitest) permanecem claramente separadas dos testes reais nos serviços.
  3. A tabela inferior de `STREAMING_PLATFORM_COMPATIBILITY_MATRIX.md` estava defasada (`NT` para as 3 plataformas) e foi sincronizada nesta sprint, mantendo **Disney+** e **Apple TV+** como `NOT TESTED`.

---

## 12. Problemas encontrados

| ID | Severidade | Componente | Descrição |
|---|---|---|---|
| **AUD-29.3-01** | **Média (Segurança)** | `max-bridge.ts` | `isValidDiscoveredTrack` não valida o array `segments` (`url` HTTPS + `offsetMs` finito) consumido em `ensureTrackLoaded`. |
| **AUD-29.3-02** | **Baixa/Média (Robustez)** | `prime-video-main-observer.ts` | Único observador que ainda faz prototype wrapping (`Response.prototype.*` / `XMLHttpRequest.prototype.*`) e não reseta `lastPayload` ao fechar `#dv-web-player`. |
| **AUD-29.3-03** | **Baixa (Higiene)** | `netflix-main-observer.ts`, `max-main-observer.ts` | `PerformanceObserver` não chama `disconnect()` no evento `pagehide`. |
| **AUD-29.3-04** | **Baixa (Manutenibilidade)** | `netflix-bridge.ts`, `prime-video-bridge.ts`, `max-bridge.ts` | ~60% de código duplicado (fetch, supressão CSS, validação, cache). |
| **AUD-29.3-05** | **Média (Release/CWS)** | `apps/chrome-extension/public/manifest.json` | Mantém `"version": "1.0.0"` apesar da adição de `optional_host_permissions` (divergente do ZIP `v1.0.0` aprovado). |
| **AUD-29.3-06** | **Baixa (Git Hygiene)** | `docs/screenshots/qa-lab-evidence.png` | Sobrescrito automaticamente a cada execução de `qa-lab.mjs`. |

---

## 13. Riscos

1. **Quebra por mudança das plataformas OTT**: dependência de interfaces/formatos não documentados (`window.netflix...videoPlayer`, `StartSession`/`subtitleUrls`, estrutura multi-Period `.mpd` da Max).
2. **Revisão na Chrome Web Store**: `optional_host_permissions` + `world: "MAIN"` exigem atualização do texto de privacidade, justificativa de *Single Purpose* e revisão manual mais rigorosa.
3. **Detecção anti-tamper futura no Prime Video**: prototype wrapping de `Response`/`XHR` pode vir a ser sinalizado por WAF/anti-bot (como ocorreu na HBO Max com `XHR`), caso o Prime Video endureça verificações.
4. **Risco de perda de trabalho local**: 14 arquivos modificados e dezenas de novos arquivos ainda sem commit em `sprint-29-2-max-native-dual-subtitles`.

---

## 14. Recomendações

Para a **Sprint 29.4 (Hardening & Consolidação Local)**:
1. Corrigir **AUD-29.3-01** (validação estrita de `segments` em `max-bridge.ts` + teste unitário de rejeição de `segments` maliciosos).
2. Corrigir **AUD-29.3-03** (`perfObserver.disconnect()` no `pagehide` em Netflix e Max) e **AUD-29.3-02** (reset de estado ao fechar `#dv-web-player` no Prime Video).
3. Extrair utilitário interno compartilhado mínimo para `defaultFetchText` e `applyVisualSuppression` entre as 3 bridges (sem alterar comportamento funcional).
4. Rever e decidir sobre bump de versão (`2.0.0`) + política de privacidade antes de qualquer empacotamento futuro.
5. Consolidar as Sprints 28.1–29.4 em commits atômicos locais somente após aprovação explícita do proprietário.

---

## 15. Estado Git final

- **Branch**: `sprint-29-2-max-native-dual-subtitles`
- **HEAD**: `d3e62f2119472f526222be1e343a29f109b6df1b`
- **Arquivos criados/modificados nesta sprint**:
  - Criado: `docs/SPRINT_29_3_CURRENT_ARCHITECTURE_AUDIT.md`
  - Atualizado: `docs/STREAMING_PLATFORM_COMPATIBILITY_MATRIX.md` (cabeçalho + sincronização da tabela inferior)
  - Código de produção / `manifest.json` / permissões / dependências: **0 alterações**.
- **Operações remotas/commits**: nenhuma executada.

---

## 16. Integridade dos releases

- `dist/release/subtitleme-chrome-v1.0.0.zip`: `1AD6F228390B3CE17E77A4A863BABD2655D281F9F4B3A7AEC01D58DDC9DC0F99` (**Intacto**)
- `dist/release/subtitleme-stremio-v1.0.1.tar.gz`: `AE0C27694B609C9585266AF4A8F72F55A9E1412E78A58A1BE2C6061A08B40E5D` (**Intacto**)

---

## Atualização pós-auditoria (Sprint 29.4 — Hardening)

Todos os 6 achados desta auditoria foram endereçados na branch `sprint-29-4-hardening` e documentados em detalhes em [`docs/SPRINT_29_4_HARDENING.md`](./SPRINT_29_4_HARDENING.md):
- **AUD-29.3-01:** Corrigido (`isValidDiscoveredMaxTrack` em `max-bridge.ts` + testes unitários).
- **AUD-29.3-02:** Corrigido (`createPrimeSessionLifecycle` em `prime-video-main-observer.ts` + `PRIME_SESSION_RESET` em `prime-video-bridge.ts`).
- **AUD-29.3-03:** Corrigido (`createManagedResourceObserver` em `main-observer-lifecycle.ts`, integrado ao Netflix e ao Max).
- **AUD-29.3-04:** Corrigido (`ott-bridge-utils.ts` compartilhado entre os três bridges).
- **AUD-29.3-05:** Auditado e documentado (diff exato `v1.0.0` vs. working tree sem alteração do `manifest.json`).
- **AUD-29.3-06:** Corrigido (`tests/e2e/qa-lab.mjs` grava screenshots efêmeros em `os.tmpdir()`).
