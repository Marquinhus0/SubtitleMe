# SPRINT 29.7.2 — POST-HARDENING VALIDATION

**Projeto:** SubtitleMe (TypeScript + pnpm + Vue 3 + Vite — Chrome Extension Manifest V3 + Stremio Addon)  
**Branch:** `sprint-29-7-1-security-hardening`  
**HEAD:** `2ba03ccbcfcf469d953da46fad0a4546ab023a22` (6 commits consolidados intactos; nenhum commit novo criado)  
**Data:** 2026-11-29

---

## 1. Fase 1 — Estado Git

- **Branch confirmada:** `sprint-29-7-1-security-hardening`
- **HEAD confirmado:** `2ba03ccbcfcf469d953da46fad0a4546ab023a22`
- **Alterações preservadas separadamente no working tree:**
  - **Sprint 29.6 (Advanced Appearance Customization):** 9 arquivos modificados + 5 criados (preservados integralmente).
  - **Sprint 29.7.1 / 29.7.2 (Security & Memory Hardening):** `apps/stremio-addon/src/configure/configure-page.ts`, `apps/chrome-extension/src/content/{ott-bridge-utils,max-main-observer,netflix-bridge,prime-video-bridge,max-bridge}.ts`, `tests/unit/sprint-29-4-hardening.test.ts`, `tests/unit/sprint-29-7-1-hardening.test.ts`, `docs/SPRINT_29_7_1_SECURITY_MEMORY_HARDENING.md` e este relatório.
- **Operações destrutivas / publicação:** Nenhuma executada.

---

## 2. Fase 2 — Revisão Técnica de Redirects (`createFetchSubtitleText` e `readBoundedResponseText`)

Análise honesta e baseada na especificação Fetch API do navegador:

1. **O redirect é seguido antes da validação de `response.url`?**  
   **Sim.** Com `redirect: 'follow'` (padrão), o navegador segue redirecionamentos HTTP `3xx` na camada de rede antes de resolver a `Promise<Response>`.
2. **O destino final já recebeu a requisição?**  
   **Sim** (quando não bloqueado pelo próprio navegador). A requisição é enviada **sem credenciais** (`credentials: 'omit'`, sem cookies ou tokens). Em páginas HTTPS (Netflix, Prime Video, Max), o próprio Chromium bloqueia redirects `https:// → http://` via **Mixed Content blocking** para `fetch()`. Ainda assim, **não** declaramos que a checagem de `response.url` realiza bloqueio preventivo pré-requisição — ela atua como **defesa pós-redirect** que cancela o stream (`response.body.cancel()`) e impede o consumo/parsing/cache de qualquer payload vindo de destino não-HTTPS.
3. **`redirect: 'error'` é compatível com os endpoints OTT?**  
   **Não é seguro impor globalmente.** CDNs multi-edge de streaming (Netflix, CloudFront/Prime, Max) podem responder `302`/`307` entre nós HTTPS (`https://edge-1 → https://edge-2`); `redirect: 'error'` incondicional quebraria o carregamento de legendas nesses casos. Além disso, `redirect: 'manual'` no Fetch CORS retorna `opaqueredirect` (`status: 0`, header `Location` inacessível ao JS), impedindo validação hop-a-hop em navegadores.
4. **Alternativa segura implementada:**
   - `createFetchSubtitleText(maxBytes, fetchImpl, options)` agora explicita `{ credentials: 'omit', redirect }` com padrão `redirect: 'follow'` (compatibilidade OTT) + opção `redirect: 'error'` para fluxos estritos.
   - Validação pré-fetch (`isSafeHttpsUrl(url)`), validação pós-redirect (`isSafeHttpsUrl(response.url)` com cancelamento do body) e teto de bytes em streaming (`readBoundedResponseText` com fast-fail em `Content-Length` e `reader.cancel()`).
5. **Efetividade dos limites de bytes:** **100% efetivos** em respostas diretas e pós-redirect `200 OK`, cobertos por testes automatizados em `tests/unit/sprint-29-7-1-hardening.test.ts`.

---

## 3. Fase 3 — Smoke Test OTT (Manual)

> **Validação real confirmada pelo proprietário:** todos os 12 cenários abaixo foram executados com o build atual (`apps/chrome-extension/dist`) e aprovados (**PASS**). Nenhum resultado foi simulado.

| Plataforma | Cenários | Status |
| :--- | :--- | :--- |
| **Netflix** | Duas legendas simultâneas; troca de episódio; sincronização; sem erros relevantes no console | **PASS** (4/4) |
| **Prime Video** | Duas legendas simultâneas; troca de conteúdo; reset de sessão; sem reaproveitamento de faixas antigas | **PASS** (4/4) |
| **Max / HBO Max** | Duas legendas simultâneas; sincronização; reprodução com anúncios (quando disponível); troca de conteúdo | **PASS** (4/4) |

---

## 4. Fase 4 — Validação Real do Stremio Addon (`/configure`)

Executada em **Chromium real** contra o build atual (`apps/stremio-addon/dist/index.mjs`, porta efêmera `127.0.0.1:17931`):

| Critério | Resultado | Evidência |
| :--- | :--- | :--- |
| Página `/configure` carrega sem regressões visuais | **PASS** | 3 caixas `.probe-box` renderizadas; screenshot `stremio-configure-validation.png` |
| Botão `#test-sources-btn` executa probe | **PASS** | `POST /companion/opensubtitles/test` processado corretamente |
| Resposta malformada (`<img src=x onerror="window.__stremioXss=true">MALFORMED_500`) | **PASS** | `xssExecuted: false`, `injectedNodes: 0`, texto exibido literalmente como texto inerte |
| Console e erros de página | **PASS** | `consoleErrors: []`, `pageErrors: []` |

---

## 5. Fase 5 — Regressão Completa

| Verificação | Resultado | Detalhes |
| :--- | :--- | :--- |
| `corepack pnpm -r typecheck` | **PASS** | 9/9 pacotes |
| `corepack pnpm lint` | **PASS** | 0 erros, 0 warnings |
| `corepack pnpm test` | **PASS** | **54/54** arquivos Vitest — **289 passed \| 1 skipped** (+1 teste de política de redirects) |
| `corepack pnpm -r build` | **PASS** | 9/9 pacotes + 5 builds Vite da extensão Chrome |
| E2E suites (7 suítes) | **PASS (7/7)** | `qa-lab.mjs`, `qa-lab-shadow.mjs`, `qa-lab-iframes.mjs`, `qa-lab-adapters.mjs`, `chrome-extension.mjs`, `qa-lab-custom-renderer.mjs`, `qa-lab-prime-video.mjs` |

---

## 6. Fase 6 — Integridade e Pendências

- **Seis commits anteriores:** Intactos (`HEAD: 2ba03ccbcfcf469d953da46fad0a4546ab023a22`).
- **ZIP Chrome v1.0.0:** `1AD6F228390B3CE17E77A4A863BABD2655D281F9F4B3A7AEC01D58DDC9DC0F99` (**Intacto**)
- **Tarball Stremio v1.0.1:** `AE0C27694B609C9585266AF4A8F72F55A9E1412E78A58A1BE2C6061A08B40E5D` (**Intacto**)
- **Manifest / Permissões / Dependências:** `manifest.json` inalterado; nenhuma nova permissão ou dependência externa.
- **Pendências:** nenhuma pendência técnica. Smoke test manual OTT (12/12) aprovado pelo proprietário. Resta apenas a autorização explícita para consolidar as Sprints 29.6 e 29.7.1/29.7.2 em commits locais.
