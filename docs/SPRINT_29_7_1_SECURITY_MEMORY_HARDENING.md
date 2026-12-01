# SPRINT 29.7.1 — SECURITY & MEMORY HARDENING

**Projeto:** SubtitleMe (TypeScript + pnpm + Vue 3 + Vite — Chrome Extension Manifest V3 + Stremio Addon)  
**Branch de trabalho:** `sprint-29-7-1-security-hardening` (criada a partir de `sprint-29-4-hardening` @ `2ba03ccbcfcf469d953da46fad0a4546ab023a22`)  
**HEAD:** `2ba03ccbcfcf469d953da46fad0a4546ab023a22` (os 6 commits consolidados na Sprint 29.5B permanecem intactos; nenhum commit novo criado)  
**Data:** 2026-11-29

---

## 1. Estado Git inicial e final

- **Branch inicial:** `sprint-29-4-hardening` @ `2ba03ccbcfcf469d953da46fad0a4546ab023a22`
- **Branch final:** `sprint-29-7-1-security-hardening` @ `2ba03ccbcfcf469d953da46fad0a4546ab023a22`
- **Alterações preservadas:** Todos os 6 commits da Sprint 29.5B e todas as alterações locais da Sprint 29.6 (ainda não commitadas) foram preservadas intactas, sem mistura de consolidação e sem operações destrutivas.
- **Operações proibidas respeitadas:** Nenhum `commit`, `push`, `merge`, `tag`, `release`, `deploy`, alteração de versão ou alteração de `manifest.json`.

---

## 2. Correções realizadas

### 2.1 `SEC-29.7-01` — DOM seguro no Stremio Addon Configure UI
- **Arquivo:** `apps/stremio-addon/src/configure/configure-page.ts` (handler `#test-sources-btn`, linhas 1023–1048).
- **Mudança:** Substituídas todas as atribuições de `innerHTML` (`grid.innerHTML` e `d.innerHTML`) por nós DOM explícitos (`document.createElement`, `textContent`, `replaceChildren`).
- **Efeito:** Strings malformadas ou payloads HTML/JS eventualmente retornados em `data.v1?.status` são exibidos estritamente como texto inerte, preservando integralmente o layout e comportamento da interface.

### 2.2 `SEC-29.7-02` — Validação de redirects e limite de 2 MB em streaming para MPD
- **Arquivos:** `apps/chrome-extension/src/content/ott-bridge-utils.ts` e `apps/chrome-extension/src/content/max-main-observer.ts`.
- **Fetch de legendas (`createFetchSubtitleText` + `readBoundedResponseText`):**
  - Valida `isSafeHttpsUrl(url)` **antes** de disparar `fetch`.
  - Valida `response.url` **após** o `fetch`: qualquer redirect para protocolo não-HTTPS (downgrade `https:` → `http:`, `javascript:`, `file:`, `data:` ou URL > 4096 chars) cancela o corpo da resposta e rejeita a requisição.
  - Verifica `Content-Length > maxBytes` antes de ler o corpo (rejeição imediata).
  - Quando `response.body?.getReader()` está disponível, lê em streaming via `TextDecoder` e chama `reader.cancel()` imediatamente ao exceder `maxBytes`, evitando buffering completo de respostas gigantes.
- **Manifesto MPD (`MAX_MPD_BYTES = 2 * 1024 * 1024`, `fetchBoundedMpdText`):**
  - Aplicado limite rígido de **2 MB** em streaming na leitura de manifestos `.mpd` em `max-main-observer.ts`, com tratamento gracioso de erros de rede/HTTP sem bloquear a reprodução.

### 2.3 `SEC-29.7-03` — Validação estrita de URL na Netflix
- **Arquivo:** `apps/chrome-extension/src/content/netflix-bridge.ts`.
- **Mudança:** Substituída a checagem superficial `url.startsWith('https://')` no handler `NETFLIX_TRACK_URL_RESOLVED` por `isSafeHttpsUrl(url)` e adicionada guarda pré-fetch `if (!isSafeHttpsUrl(meta.url)) return;` em `ensureTrackLoaded()`.

### 2.4 `ARCH-29.7-01` — Limites explícitos nos caches em memória
- **Arquivos:** `ott-bridge-utils.ts`, `netflix-bridge.ts`, `prime-video-bridge.ts`, `max-bridge.ts`, `max-main-observer.ts`.
- **Estratégia escolhida:**
  - `BoundedLruCache<K, V>` (`MAX_BRIDGE_CACHE_ENTRIES = 24`) para `cueCacheByUrl` (Netflix e Prime Video) e `cueCacheByKey` (Max). Escolhido **LRU** (via ordem de inserção O(1) do ES `Map` com promoção em `get()`) porque faixas em reprodução ativa ou re-selecionadas permanecem no topo e nunca são descartadas prematuramente em maratonas longas.
  - `BoundedFifoSet<string>` (`MAX_BRIDGE_CACHE_ENTRIES = 24`) para `seenMpdUrls` em `max-main-observer.ts` (além da limpeza já existente em troca de rota).
  - Limpeza explícita dos caches adicionada em `dispose()` nos 3 bridges.

---

## 3. Análise aprofundada da fronteira `window.postMessage` (Fase 6)

### 3.1 Modelo de ameaça e fronteira de confiança
Na arquitetura Manifest V3 com injeção opt-in em `world: MAIN`:
- **MAIN world** (nosso observer read-only) e os **scripts da própria página de streaming** compartilham o mesmo objeto `window`, o mesmo `window.location.origin` e o mesmo espaço de execução JS.
- **ISOLATED world** (nosso content script / bridges) possui um ambiente JS separado da página, mas compartilha o DOM e o barramento `window.postMessage`.

**Conclusão honesta:**
1. Verificar `event.source === window && event.origin === window.location.origin` protege contra mensagens vindas de **iframes cross-origin** ou outras janelas, mas **NÃO autentica** mensagens contra scripts executados na própria página de streaming. Um script rodando na página pode forjar uma chamada `window.postMessage({ source: 'subtitleme-max-main', type: 'MAX_TRACKS_DISCOVERED', payload: ... }, window.location.origin)`.
2. Introduzir um "segredo compartilhado" ou nonce no MAIN world **não resolve** esse vetor, pois scripts da página no mesmo MAIN world podem inspecionar argumentos de `window.postMessage` ou interceptar protótipos antes/depois do observer.

### 3.2 Análise de impacto (Blast Radius) e defesas em profundidade ativas
Como o ISOLATED world trata **toda mensagem vinda do MAIN world como entrada não confiável**, o impacto real de uma mensagem forjada pela página é estritamente contido:
- **Sem XSS:** Todo conteúdo textual passa por parsers puros (sem `DOMParser`/`innerHTML`) e é renderizado via `textContent` dentro de Shadow DOM isolado.
- **Sem vazamento de credenciais/cookies:** Todo fetch nos bridges usa `{ credentials: 'omit' }`.
- **Sem escalonamento de privilégios ou mutação de estado persistente:** Mensagens do MAIN world nunca invocam APIs privilegiadas (`chrome.storage`, `chrome.permissions`, `chrome.scripting`, IndexedDB) nem alteram configurações do usuário.
- **Sem DoS de memória/CPU trivial:** Validação rigorosa de schema, URLs estritamente HTTPS (`<= 4096` chars) inclusive pós-redirect, limite de `40` segmentos por faixa, offsets finitos (`[0, 24h]`), limite de `2 MB` (MPD) / `4 MB` (legendas) com cancelamento de stream, e caches limitados a `24` entradas LRU/FIFO.
- **Associação à sessão e replay:**
  - Prime Video descarta respostas assíncronas antigas via `sessionEpoch` e limpa a sessão em `PRIME_SESSION_RESET` (`#dv-web-player` removido).
  - Max vincula a leitura de `.mpd` ao `pathname` ativo (`/video/watch/...`) e limpa a sessão em troca de rota (`MAX_SESSION_RESET`).
  - Netflix vincula `NETFLIX_TRACK_URL_RESOLVED` exclusivamente a `rawTrackId` já registrado em `runtimeIdByRawId` para o `movieId` atual.
- **Limitação residual real:** Um script malicioso rodando na própria página OTT autorizada ainda poderia injetar descritores falsos apontando para uma URL HTTPS pública com CORS permissivo, fazendo o overlay do SubtitleMe exibir texto dessa legenda naquela aba (o que a própria página já conseguiria renderizar diretamente no seu DOM).

### 3.3 Defesa em profundidade recomendada (MV3-compatível)
Manter o princípio **Zero Trust sobre o canal MAIN → ISOLATED**:
1. Jamais conceder poder de mutação de configurações, permissões ou storage a mensagens vindas do MAIN world.
2. Preservar validação estrita de schema, URLs HTTPS pré e pós-redirect, limites de streaming e caches limitados.
3. Futuro opcional: restringir opcionalmente os domínios de CDN de legendas por plataforma (allowlist de sufixos conhecidos com fallback seguro se a plataforma migrar de CDN).

---

## 4. Arquivos modificados e criados nesta sprint

### Modificados
- `apps/stremio-addon/src/configure/configure-page.ts` (`SEC-29.7-01`)
- `apps/chrome-extension/src/content/ott-bridge-utils.ts` (`SEC-29.7-02`, `ARCH-29.7-01`)
- `apps/chrome-extension/src/content/max-main-observer.ts` (`SEC-29.7-02`, `ARCH-29.7-01`)
- `apps/chrome-extension/src/content/netflix-bridge.ts` (`SEC-29.7-03`, `ARCH-29.7-01`)
- `apps/chrome-extension/src/content/prime-video-bridge.ts` (`ARCH-29.7-01`)
- `apps/chrome-extension/src/content/max-bridge.ts` (`ARCH-29.7-01`)

### Criados
- `tests/unit/sprint-29-7-1-hardening.test.ts` (9 testes unitários para os 4 achados)
- `docs/SPRINT_29_7_1_SECURITY_MEMORY_HARDENING.md` (este relatório)

---

## 5. Testes executados e resultados

| Verificação | Resultado | Detalhes |
| :--- | :--- | :--- |
| `corepack pnpm -r typecheck` | **PASS** | 9/9 pacotes |
| `corepack pnpm lint` | **PASS** | 0 erros, 0 warnings |
| `corepack pnpm test` | **PASS** | **54/54** arquivos Vitest — **288 passed \| 1 skipped** (+9 novos testes em `sprint-29-7-1-hardening.test.ts`) |
| `corepack pnpm -r build` | **PASS** | 9/9 pacotes + 5 builds Vite da extensão Chrome |
| E2E suites (7 suítes) | **PASS (7/7)** | `qa-lab.mjs`, `qa-lab-shadow.mjs`, `qa-lab-iframes.mjs`, `qa-lab-adapters.mjs`, `chrome-extension.mjs`, `qa-lab-custom-renderer.mjs`, `qa-lab-prime-video.mjs` |

> **Nota sobre testes manuais:** Nenhum resultado manual foi simulado nesta sprint; recomenda-se um smoke test rápido nos 3 players reais caso o proprietário deseje confirmar o streaming reader antes da consolidação local.

---

## 6. Integridade dos releases históricos (SHA-256)

- `dist/release/subtitleme-chrome-v1.0.0.zip`:  
  `1AD6F228390B3CE17E77A4A863BABD2655D281F9F4B3A7AEC01D58DDC9DC0F99` (**Intacto**)
- `dist/release/subtitleme-stremio-v1.0.1.tar.gz`:  
  `AE0C27694B609C9585266AF4A8F72F55A9E1412E78A58A1BE2C6061A08B40E5D` (**Intacto**)
- `manifest.json`: inalterado; nenhuma nova permissão, dependência externa ou backend introduzido.
