# SubtitleMe — Sprint 29.9: Chrome Web Store Compliance & Release Readiness Audit

**Data:** 2026-12-01  
**Branch auditada:** `sprint-29-7-1-security-hardening`  
**HEAD auditado:** `8f6bf4a9bd828705dd15b4717855a5d31e8611f3` (14 commits consolidados preservados intactos; branch `main` intocada)  
**Tipo:** Auditoria técnica, de segurança, privacidade e conformidade com a Chrome Web Store (somente-leitura — nenhum código de produção, Manifest, versão ou pacote de release foi alterado)

---

## 1. Veredito Executivo de Prontidão

**Veredito:** **`NOT READY FOR PUBLIC CWS DISTRIBUTION`** *(Pronto tecnicamente em segurança/estabilidade, porém **bloqueado** para publicação pública na Chrome Web Store por **3 bloqueadores objetivos** de privacidade, versão e listagem da loja, além de **1 risco alto de política/ToS** que requer decisão explícita do proprietário).*

### Resumo dos Bloqueadores e Riscos
- **Bloqueadores obrigatórios (3):**
  1. **`CWS-29.9-01` (Critical):** Contradição direta entre a Política de Privacidade (`docs/CHROME_PRIVACY_POLICY.md`) / UI de Privacidade (`en.ts`, `pt-BR.ts`) — que ainda declaram *"zero requisições de rede externas (`fetch`)"* e omitem `optional_host_permissions` — e o comportamento real das integrações opt-in OTT (que executam `fetch(..., { credentials: 'omit' })` para baixar legendas/MPDs e injetam scripts em `world: MAIN`).
  2. **`CWS-29.9-02` (Critical):** `apps/chrome-extension/public/manifest.json` mantém `"version": "1.0.0"` (colide com o release `v1.0.0` já aprovado/publicado e será rejeitado automaticamente no upload da CWS).
  3. **`CWS-29.9-03` (High):** `docs/STORE_LISTING.md` ainda descreve o produto da `v1.0.0`, declarando que Netflix, Prime Video e HBO Max *"não foram validados"* e omitindo `optional_host_permissions`, o suporte opt-in OTT e o Editor Avançado de Aparência.
- **Risco que exige avaliação jurídica / de política (1):**
  - **`CWS-29.9-04` (High):** Uso de `world: MAIN`, acesso a API interna não documentada da Netflix (`window.netflix.appContext...videoPlayer`) e instrumentação de protótipos (`Response.prototype.{json,text}` e `XMLHttpRequest.prototype.{open,send}`) no Prime Video. Embora funcional, 100% local e sem bypass de DRM, aciona revisão manual estendida da CWS e envolve considerações de Termos de Uso das plataformas.

---

## 2. Estado Inicial e Integridade dos Releases Históricos

- **Branch / HEAD:** `sprint-29-7-1-security-hardening` @ `8f6bf4a9bd828705dd15b4717855a5d31e8611f3` (14 commits locais preservados intactos; `main` intocada).
- **Integridade SHA-256 confirmada:**
  - `dist/release/subtitleme-chrome-v1.0.0.zip`: `1AD6F228390B3CE17E77A4A863BABD2655D281F9F4B3A7AEC01D58DDC9DC0F99` (**Intacto**)
  - `dist/release/subtitleme-stremio-v1.0.1.tar.gz`: `AE0C27694B609C9585266AF4A8F72F55A9E1412E78A58A1BE2C6061A08B40E5D` (**Intacto**)
- **Baseline técnico vigente:** `typecheck` (9/9 PASS), `lint` (0 erros/warnings), **54/54** Vitest (**289 passed | 1 skipped**), `build` (9/9 + 5 alvos Vite) e **7/7** suítes E2E em **PASS**.

---

## 3. Auditoria Detalhada por Área

### A. Manifest V3 e Permissões (`apps/chrome-extension/public/manifest.json`)

| Campo / Permissão | Tipo | Justificativa Técnica | Pode ser removida? | Coerência com Docs |
| :--- | :--- | :--- | :--- | :--- |
| `storage` | Obrigatória | Salva preferências locais em `chrome.storage.local` (`subtitleme.settings`). | Não | Coerente |
| `activeTab` | Obrigatória | Acesso sob demanda à aba ativa quando o usuário abre o popup em sites HTML5 genéricos. | Não | Coerente |
| `scripting` | Obrigatória | Injeta `content/index.js` sob demanda em players HTML5 e registra/remove dinamicamente os scripts opt-in OTT via `chrome.scripting.registerContentScripts`. | Não | Parcial (docs não mencionam registro dinâmico OTT) |
| `optional_host_permissions` (`*://*.netflix.com/*`, `*://*.primevideo.com/*`, `*://*.max.com/*`, `*://*.hbomax.com/*`) | Opcional (opt-in explícito) | Permite captura nativa de duas legendas nos 3 serviços OTT somente após consentimento explícito do usuário no popup, revogável via botão *Disable*. | Somente se as integrações OTT nativas forem removidas | **Incoerente** (`CHROME_PRIVACY_POLICY.md`, `STORE_LISTING.md` e aba Privacidade omitem estas permissões) |
| `world: MAIN` (via `service-worker.ts`) | Dinâmico (opt-in) | Necessário para observar `PerformanceObserver` / metadados de legendas em páginas OTT onde `HTMLVideoElement.textTracks` não expõe as faixas nativas. | Não, sem abandonar captura nativa OTT | **Incoerente** (não divulgado na Política de Privacidade) |
| `content_security_policy` (`script-src 'self'; object-src 'self'`) | Obrigatória | Impede execução de scripts remotos/inline nas páginas da extensão. | Não | Coerente |

**Observação de menor privilégio:** Não existe `host_permissions` obrigatório, nem `<all_urls>`, nem `cookies`, `tabs`, `webRequest` ou `history`. `service-worker.ts` registra os scripts dinâmicos com `persistAcrossSessions: true` e remove-os automaticamente em `chrome.permissions.onRemoved`.

---

### B. Auditoria das Integrações OTT (Separada por Plataforma)

| Dimensão | Netflix (`netflix-main-observer.ts` + `netflix-bridge.ts`) | Prime Video (`prime-video-main-observer.ts` + `prime-video-bridge.ts`) | Max / HBO Max (`max-main-observer.ts` + `max-bridge.ts`) |
| :--- | :--- | :--- | :--- |
| **APIs / Interfaces utilizadas** | `window.netflix.appContext.state.playerApp.getAPI().videoPlayer` (`getAllPlayerSessionIds`, `getVideoPlayerBySessionId`, `getMovieId`, `getTimedTextTrackList`, `getTimedTextTrack`, `setTimedTextTrack`) + `PerformanceObserver` (`resource`). | `Response.prototype.json`, `Response.prototype.text`, `XMLHttpRequest.prototype.open`, `XMLHttpRequest.prototype.send`, `MutationObserver` em `#dv-web-player`. | `PerformanceObserver` (`resource`) puro + `fetchBoundedMpdText` (`credentials: 'omit'`, 2 MB) em manifestos DASH `.mpd` multi-Period (SSAI). |
| **Natureza da API** | **Privada / não documentada** (`window.netflix.appContext`) + pública (`PerformanceObserver`). | **Instrumentação de protótipos Web padrão** sobre endpoints internos (`PlaybackResources`, `StartSession`, `UpdateSession`). | **Pública** (`PerformanceObserver` + `fetch`), porém parsing sobre estrutura DASH `.mpd` do serviço. |
| **Uso de `PerformanceObserver`** | Sim — observa entradas `resource` para `nflxvideo.net/?o=` (gerenciado via `createManagedResourceObserver` com `pagehide`/`pageshow`). | Não. | Sim — observa entradas `resource` para URLs `.mpd`/`/manifest` apenas em `/video/watch` (gerenciado via `createManagedResourceObserver`). |
| **Observação de recursos de rede** | Passiva via `PerformanceObserver`; fetch lazy com `credentials: 'omit'` (4 MB) no `ISOLATED` world apenas para as 2 faixas selecionadas. | Passiva (somente leitura) sobre respostas de `PlaybackResources`/`StartSession`/`UpdateSession`; fetch lazy com `credentials: 'omit'` (4 MB) no `ISOLATED` world. | Passiva via `PerformanceObserver` + fetch do `.mpd` (2 MB, `credentials: 'omit'`) no `MAIN` world + fetch lazy das 2 faixas VTT/TTML (4 MB, `credentials: 'omit'`) no `ISOLATED` world. |
| **Interceptação / instrumentação de funções** | **Nenhuma** (0 prototype wrapping). Chama `setTimedTextTrack` sob demanda para resolver a URL da segunda faixa. | **Sim** — envolve `Response.prototype.{json,text}` e `XMLHttpRequest.prototype.{open,send}` (somente leitura, filtrado por regex de URL de playback). | **Nenhuma** (0 prototype wrapping — projetado assim para não disparar anti-bot Akamai). |
| **Comunicação MAIN ↔ ISOLATED** | `window.postMessage` com `source: 'subtitleme-netflix-main'`, `event.source === win`, `event.origin === win.location.origin`, `isSafeHttpsUrl`. | `window.postMessage` com `source: 'subtitleme-prime-main'`, `PRIME_TRACKS_DISCOVERED` / `PRIME_SESSION_RESET`, `sessionEpoch`. | `window.postMessage` com `source: 'subtitleme-max-main'`, `MAX_TRACKS_DISCOVERED` / `MAX_SESSION_RESET`, validação estrita de `segments` (`<= 40`, `offsetMs` finito `<= 24h`). |
| **Dependências de estruturas internas** | `netflix.appContext`, `.watch-video--player-view`, `.player-timedtext`, padrão de URL `nflxvideo.net/?o=`. | `#dv-web-player`, `.atvwebplayersdk-captions-overlay`, campo JSON `subtitleUrls`, endpoints `PlaybackResources`/`StartSession`. | `#layer-root-player-screen`, `[data-testid="caption_renderer_overlay"]`, rota `/video/watch`, estrutura XML `<Period>`/`<AdaptationSet>` do `.mpd`. |
| **Risco de quebra pós-update da plataforma** | **Alto** — Netflix pode renomear/ocultar `appContext`, alterar `setTimedTextTrack` ou criptografar/autenticar URLs de legenda. | **Alto** — Amazon pode migrar `PlaybackResources` para formato binário/Worker, alterar `subtitleUrls` ou detectar prototype wrapping. | **Médio** — Max pode exigir cookies/tokens no `.mpd` (quebrando `credentials: 'omit'`) ou mudar seletores de overlay. |
| **Risco de conformidade CWS / ToS** | **Médio-Alto** — `world: MAIN` + invocação de método interno `setTimedTextTrack`. Sem bypass de DRM. | **Alto** — prototype wrapping em `Response`/`XMLHttpRequest` costuma receber escrutínio rigoroso de revisores CWS. Sem bypass de DRM. | **Médio** — abordagem mais limpa das três (0 prototype wrapping), mas ainda usa `world: MAIN` + `optional_host_permissions`. Sem bypass de DRM. |

---

### C. Auditoria de Segurança (Revisão Consolidada)

- **`window.postMessage` e fronteira MAIN/ISOLATED:** Todos os bridges verificam `event.source === win`, `event.origin === win.location.origin`, `source` discriminado e validam estritamente os schemas. Como documentado na Sprint 29.7.1, `event.source`/`origin` não autenticam contra scripts da própria página, mas o *blast radius* é contido pelo modelo Zero Trust (nenhuma mensagem do `MAIN` world acessa `chrome.*`, storage ou DOM inseguro).
- **URLs HTTPS e Redirecionamentos:** `isSafeHttpsUrl` (`https:` estrito, `<= 4096` chars) aplicado em todos os bridges (inclusive `NETFLIX_TRACK_URL_RESOLVED` pós-Sprint 29.7.1). `createFetchSubtitleText` valida URL inicial, aplica `{ credentials: 'omit', redirect: 'follow' }` (com opção `'error'`), valida `response.url` pós-redirect e cancela o body se não-HTTPS.
- **Limites de tamanho:** `readBoundedResponseText` aplica fast-fail em `Content-Length` e cancelamento em streaming via `getReader()` (2 MB para `.mpd`, 4 MB para legendas).
- **Parsers TTML / TTML2 / WebVTT:** 100% puros sem `DOMParser` nem `innerHTML` — imunes a XXE e Billion Laughs.
- **Renderização segura:** 0 ocorrências de `innerHTML`/`v-html`/`eval` na extensão Chrome; renderização estritamente via `textContent` em Shadow DOM isolado. No Stremio Addon, o probe de `/configure` foi migrado para `textContent` e validado em Chromium real na Sprint 29.7.2.
- **Ciclo de vida e caches:** `createManagedResourceObserver` (`pagehide`/`pageshow` bfcache) em Netflix/Max; `createPrimeSessionLifecycle` (`MutationObserver` + `sessionEpoch`) no Prime; `BoundedLruCache` (24 entradas) nos 3 bridges e `BoundedFifoSet` (24 entradas) em `seenMpdUrls`, todos limpos no `dispose()`.

---

### D. Auditoria de Privacidade

- **Dados acessados:** Em páginas HTML5 comuns, apenas `<video>` e `TextTrack`s sob demanda (`activeTab`). Em domínios OTT **somente após opt-in**, observa em memória URLs/metadados de faixas de legenda da mídia em reprodução e faz `fetch(..., { credentials: 'omit' })` para baixar apenas as 2 faixas selecionadas (e `.mpd` no Max). Não lê cookies, senhas, formulários, histórico de navegação nem dados pessoais.
- **Dados armazenados localmente:** Preferências em `chrome.storage.local` (`subtitleme.settings`) e arquivos `.srt`/`.vtt` importados manualmente em `IndexedDB` (`subtitleme-local-subtitles`). Legendas capturadas de OTT permanecem **somente em memória volátil** (cache LRU de até 24 entradas, descartado ao fechar a aba/player).
- **Telemetria / Analytics / Backend:** **Zero** (nenhum servidor próprio, nenhum SDK de terceiros, nenhuma fonte remota).
- **Divergência crítica encontrada (`CWS-29.9-01`):** `docs/CHROME_PRIVACY_POLICY.md` e a seção *Privacidade* da própria extensão (`en.ts`, `pt-BR.ts`) ainda afirmam *"zero requisições de rede externas (`fetch`, `XMLHttpRequest`...)"* e não mencionam `optional_host_permissions`, `world: MAIN` nem o download local de faixas de legenda das CDNs OTT após opt-in.

---

### E. Documentação e Experiência de Instalação

- **Listagem da loja (`docs/STORE_LISTING.md`):** Desatualizada em relação ao código atual (`CWS-29.9-03`). Ainda afirma que Netflix/Prime Video/Max não foram validados, omite `optional_host_permissions` e não descreve o novo Editor Avançado de Aparência (presets, estilos independentes Primary/Secondary, posicionamento avançado).
- **Compatibilidade honesta:** Disney+ e Apple TV+ permanecem explicitamente como `NOT TESTED` (`docs/STREAMING_PLATFORM_COMPATIBILITY_MATRIX.md`), e a extensão exibe avisos claros de incompatibilidade/limitações (`CompatibilityPanel.vue`, `compat.msg.*`). Compatibilidade universal **não** é declarada.
- **Fluxo de instalação/opt-in OTT:** Claro no popup (`Enable on Netflix/Prime Video/Max` → prompt nativo de permissão do Chrome → aviso de 1 reload da aba → botão `Disable` para revogar).
- **Versão exibida na UI:** `apps/chrome-extension/src/options/App.vue:240` exibe `'1.0.0'` hardcoded.

---

## 4. Matriz de Conformidade com a Chrome Web Store

| Política / Critério CWS | Status Atual | Evidência / Observação |
| :--- | :--- | :--- |
| **Manifest V3 & CSP (sem código remoto)** | **PASS** | `manifest_version: 3`, CSP estrita, zero scripts/fontes remotas. |
| **Single Purpose Policy** | **PASS** | Propósito único claro: exibir duas legendas simultâneas em players de vídeo. |
| **Minimum Permissions (Least Privilege)** | **PASS (com atenção)** | `host_permissions` vazio; acesso OTT estritamente via `optional_host_permissions` opt-in. |
| **User Data Privacy & Accurate Disclosure** | **FAIL (BLOCKER)** | `CWS-29.9-01`: Política de Privacidade e UI contradizem os fetches opt-in OTT e omitem `optional_host_permissions`. |
| **Accurate Store Listing** | **FAIL (BLOCKER)** | `CWS-29.9-03`: `STORE_LISTING.md` desatualizado frente às funcionalidades e permissões reais. |
| **Package Versioning** | **FAIL (BLOCKER)** | `CWS-29.9-02`: `manifest.json` ainda em `"1.0.0"`. |
| **Security & XSS / Memory Safety** | **PASS** | Endurecido nas Sprints 29.4, 29.7.1 e 29.7.2; 0 XSS na extensão; streaming caps + LRU caches. |
| **Third-Party Site Interaction / `world: MAIN`** | **REVIEW REQUIRED** | `CWS-29.9-04`: Requer justificativa clara ao revisor CWS e avaliação jurídica/ToS pelo proprietário (especialmente Prime Video prototype wrapping e Netflix `appContext`). |

---

## 5. Classificação Detalhada dos Achados

### 5.1 Bloqueadores para Distribuição Pública

| ID | Categoria | Severidade | Probabilidade | Alteração de Código? | Descrição, Evidência, Impacto e Recomendação |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`CWS-29.9-01`** | Privacidade / Política CWS | **Critical** | Alta | **Sim** (`en.ts`, `pt-BR.ts`) + Docs | **Descrição:** Política de Privacidade declara *"zero requisições de rede (`fetch`)"* e omite `optional_host_permissions` e `world: MAIN`. **Evidência:** `docs/CHROME_PRIVACY_POLICY.md:13,22-24,35,44-45`; `apps/chrome-extension/src/i18n/en.ts:266`; `pt-BR.ts:268` vs. `ott-bridge-utils.ts:116`, `max-main-observer.ts:12`, `service-worker.ts:76`. **Impacto:** Rejeição na CWS por declaração imprecisa (*Misleading Privacy Disclosure*). **Recomendação:** Atualizar `CHROME_PRIVACY_POLICY.md` (e sua URL publicada) e os textos de privacidade da extensão detalhando: (a) zero envio de dados pessoais/telemetria a servidores do SubtitleMe; (b) `optional_host_permissions` apenas sob opt-in explícito nos 4 domínios OTT; (c) fetches sem credenciais (`credentials: 'omit'`) diretamente às CDNs da própria plataforma apenas para baixar as 2 legendas selecionadas em memória volátil. |
| **`CWS-29.9-02`** | Release / Manifest | **Critical** | Certa (100%) | **Sim** (`manifest.json`, `options/App.vue`) | **Descrição:** Versão mantida em `"1.0.0"`, idêntica ao pacote já publicado. **Evidência:** `apps/chrome-extension/public/manifest.json:4`; `apps/chrome-extension/src/options/App.vue:240`. **Impacto:** Upload rejeitado automaticamente pela CWS; UI exibiria versão desatualizada. **Recomendação:** Incrementar versão para `2.0.0` (ver Seção 8) e ler a versão dinamicamente via `chrome.runtime?.getManifest?.().version ?? '2.0.0'` em `options/App.vue`. |
| **`CWS-29.9-03`** | Store Listing / Transparência | **High** | Alta | **Não** (Docs + Dashboard CWS) | **Descrição:** `docs/STORE_LISTING.md` contradiz o produto atual (diz que Netflix/Prime/Max não são suportados, omite `optional_host_permissions` e o Editor Avançado de Aparência). **Evidência:** `docs/STORE_LISTING.md:23,29,38,60,66,75`. **Impacto:** Atrito ou rejeição na revisão manual da CWS por discrepância entre listagem e código submetido. **Recomendação:** Reescrever `STORE_LISTING.md` (EN e pt-BR), atualizar screenshots da loja (incluindo o novo Editor de Aparência) e preencher as justificativas de permissões no painel da CWS. |

### 5.2 Riscos que Exigem Avaliação Jurídica ou de Política

| ID | Categoria | Severidade | Probabilidade | Alteração de Código? | Descrição, Evidência, Impacto e Recomendação |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`CWS-29.9-04`** | Política CWS / Jurídico / Estabilidade OTT | **High** | Média | **Avaliação prévia** (eventual refatoração se CWS questionar Prime) | **Descrição:** Uso de `world: MAIN` com acesso a API interna não documentada na Netflix (`window.netflix.appContext...setTimedTextTrack`) e prototype wrapping em `Response.prototype.{json,text}` + `XMLHttpRequest.prototype.{open,send}` no Prime Video. **Evidência:** `netflix-main-observer.ts:336-346,430-458`; `prime-video-main-observer.ts:330-416`; `max-main-observer.ts:582-615`. **Impacto:** Revisão manual estendida na CWS; risco de questionamento sobre instrumentação de protótipos no Prime Video; risco de quebra após updates dos players; potenciais considerações de Termos de Serviço das plataformas. **Recomendação:** (1) Proprietário avaliar risco jurídico/ToS antes de distribuição pública; (2) Preparar texto claro de revisão na CWS explicando *Single Purpose*, opt-in explícito, ausência total de DRM bypass e processamento 100% local; (3) Manter plano de contingência para desabilitar individualmente qualquer integração OTT caso uma plataforma mude ou a CWS solicite remoção do prototype wrapping no Prime Video. |

### 5.3 Melhorias Técnicas Recomendadas

| ID | Categoria | Severidade | Probabilidade | Alteração de Código? | Descrição, Evidência, Impacto e Recomendação |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`CWS-29.9-05`** | Permissões / Escopo | **Medium** | Baixa | Opcional (`service-worker.ts`) | **Descrição:** Scripts dinâmicos são registrados com `matches: ['*://*.netflix.com/*', ...]` (todas as páginas do domínio, embora os observers só atuem em `/watch` ou `#dv-web-player`). **Evidência:** `apps/chrome-extension/src/background/service-worker.ts:15-40,70-89`. **Impacto:** Escopo ligeiramente mais amplo que o estritamente necessário no registro de content scripts. **Recomendação:** Documentar no painel CWS que o guard de rota impede execução fora das telas de reprodução (e avaliar restringir `matches` se não quebrar navegação SPA de `/browse` → `/watch`). |
| **`CWS-29.9-06`** | Segurança (Defesa em Profundidade) | **Low** | Baixa | Não (já mitigado) | **Descrição:** `window.postMessage` compartilha origem com a página no `MAIN` world; `redirect: 'follow'` valida `response.url` pós-redirect. **Evidência:** `docs/SPRINT_29_7_1_SECURITY_MEMORY_HARDENING.md`, `docs/SPRINT_29_7_2_POST_HARDENING_VALIDATION.md`. **Impacto:** Residual baixo (contido por Zero Trust, `credentials: 'omit'`, Mixed Content blocking e `textContent`). **Recomendação:** Manter invariante de nunca conceder acesso privilegiado a mensagens do `MAIN` world. |

### 5.4 Melhorias Opcionais

| ID | Categoria | Severidade | Probabilidade | Alteração de Código? | Descrição, Evidência, Impacto e Recomendação |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`CWS-29.9-07`** | Documentação | **Low** | Baixa | Não | **Descrição:** `README.md` ainda refere a extensão como `v1.0.0 RC` e `docs/STREAMING_PLATFORM_COMPATIBILITY_MATRIX.md` ainda aponta para Sprint 29.3. **Evidência:** `README.md:10,115,134`; `docs/STREAMING_PLATFORM_COMPATIBILITY_MATRIX.md:1-4`. **Impacto:** Cosmético/documental. **Recomendação:** Sincronizar ambos os arquivos na sprint de preparação de release. |

---

## 6. Riscos Residuais

1. **Dependência estrutural dos players OTT:** Atualizações silenciosas na Netflix, Prime Video ou Max podem quebrar a captura nativa sem aviso prévio (o fallback local `.srt`/`.vtt` e o modo HTML5 padrão permanecem operacionais).
2. **Tempo de revisão manual da CWS:** A combinação `optional_host_permissions` + `scripting` + `world: MAIN` costuma levar de 3 a 10 dias úteis em revisão manual, podendo exigir respostas adicionais ao time da Chrome Web Store.
3. **Plataformas não testadas:** Disney+ e Apple TV+ permanecem `NOT TESTED` e não devem ser anunciadas como suportadas.

---

## 7. Plano de Correção Priorizado (Para Sprint Futura Autorizada)

1. **P0 — Alinhamento de Privacidade (`CWS-29.9-01`):** Atualizar `docs/CHROME_PRIVACY_POLICY.md`, a página hospedada de privacidade e os textos de privacidade em `en.ts`/`pt-BR.ts` para refletir com 100% de precisão o modelo opt-in OTT (`optional_host_permissions`, `world: MAIN`, `fetch` sem credenciais para legendas em memória).
2. **P0 — Decisão do Proprietário sobre Escopo OTT (`CWS-29.9-04`):** Confirmar se o release público incluirá as 3 integrações OTT opt-in (assumindo a revisão CWS do Prime Video prototype wrapping) e redigir o dossiê de justificativa de permissões do painel CWS.
3. **P0 — Atualização de Versão e Listagem (`CWS-29.9-02`, `CWS-29.9-03`):** Atualizar `manifest.json` para `2.0.0`, tornar a versão dinâmica em `options/App.vue`, atualizar `docs/STORE_LISTING.md` (EN/pt-BR) e gerar novas capturas de tela da loja.
4. **P1 — Higiene Documental (`CWS-29.9-07`):** Atualizar `README.md` e `docs/STREAMING_PLATFORM_COMPATIBILITY_MATRIX.md`.
5. **P1 — Empacotamento e Validação de Release:** Gerar novo ZIP `subtitleme-chrome-v2.0.0.zip` (preservando intacto `v1.0.0.zip`), rodar `chrome-release-packaging.test.ts` + regressão completa + 7 E2E + smoke test final antes de qualquer submissão.

---

## 8. Recomendação de Versionamento: `1.1.0` vs. `2.0.0`

**Recomendação objetiva: `2.0.0`.**

- **Por que `2.0.0` é mais adequado que `1.1.0`:**
  1. **Mudança de modelo de permissões:** A `v1.0.0` possuía zero host permissions; a nova versão introduz `optional_host_permissions` para 4 domínios OTT e injeção dinâmica em `world: MAIN`.
  2. **Salto funcional de produto:** Passa de uma extensão restrita a HTML5 `TextTrack` + `.srt`/`.vtt` local para suporte nativo opt-in a **Netflix, Prime Video e Max** (com parser **TTML2** e compensação **SSAI**), somado ao novo **Editor Avançado de Aparência** (estilos independentes Primary/Secondary, `StyleEngine`, 5 presets e posicionamento avançado).
  3. **Transparência com revisores e usuários:** Um bump major (`2.0.0`) sinaliza de forma clara na Chrome Web Store que há novos recursos relevantes e uma atualização obrigatória da Política de Privacidade.
- **Quando `1.1.0` faria sentido:** Apenas se o proprietário decidir publicar primeiro uma atualização incremental **sem** `optional_host_permissions`/OTT (contendo apenas o Editor Avançado de Aparência e estabilizações do core HTML5).
