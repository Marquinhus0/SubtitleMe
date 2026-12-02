# SPRINT 29.14 — OTT RISK REVIEW & DISTRIBUTION DECISION

**Projeto:** SubtitleMe — Chrome Extension `2.0.0` (RC Local)  
**Data:** 2026-12-01  
**Branch:** `sprint-29-7-1-security-hardening`  
**HEAD:** `ab894fe1cedb17ee9a0cf0e25795a6997506dc49`  
**RC ZIP (imutável):** `artifacts/chrome-web-store-v2.0.0/rc-package/subtitleme-chrome-v2.0.0.zip`  
**SHA-256 RC:** `692c0bbe4e52b9592e7726e871cfd16e7c8685999dceb588470e7392edd89c0b`  
**Decisão do Proprietário (Sprint 29.14.1):** `ALTERNATIVE_A_SELECTED_BY_OWNER` — ver `docs/SPRINT_29_14_1_OWNER_DECISION.md`  
**Tipo:** Revisão final de riscos e registro formal da decisão do proprietário (nenhum código, Manifest, ZIP, commit ou publicação foi alterado).

---

## 1. Resumo Executivo

O Release Candidate `v2.0.0` do SubtitleMe está **tecnicamente validado** (289/290 Vitest, 7/7 E2E, `RELEASE_ZIP` E2E, smoke test do ZIP extraído e **18/18 cenários manuais OTT** aprovados pelo proprietário em Netflix, Prime Video e Max).

Entretanto, a decisão de **como e quando distribuir publicamente na Chrome Web Store** não é puramente técnica: envolve trade-offs explícitos entre proposta de valor OTT, escrutínio da revisão manual da Chrome Web Store (especialmente sobre `world: MAIN` e prototype wrapping no Prime Video) e cláusulas contratuais nos Termos de Uso das três plataformas.

Este documento consolida as evidências técnicas, a revisão documental de políticas, a comparação das 4 alternativas de distribuição (**A, B, C, D**) e a **Matriz de Decisão Formal** do proprietário. Na **Sprint 29.14.1**, o proprietário registrou formalmente a decisão **`ALTERNATIVE_A_SELECTED_BY_OWNER`** (manter Netflix, Prime Video e Max), preservando separadamente as pendências jurídicas e de publicação (ver `docs/SPRINT_29_14_1_OWNER_DECISION.md`).

---

## 2. Fase 1 — Revisão Técnica (7 Itens Auditados)

### 2.1 Netflix — `window.netflix.appContext`
- **Implementação atual:** Em `/watch`, lê a sessão ativa do player (`getAllPlayerSessionIds`, `getVideoPlayerBySessionId`, `getMovieId`, `getTimedTextTrackList`, `getTimedTextTrack`, `setTimedTextTrack` sob demanda) combinada com `PerformanceObserver` (`resource`) para capturar URLs `nflxvideo.net/?o=` (zero prototype wrapping).
- **Evidência no código:** `apps/chrome-extension/src/content/netflix-main-observer.ts:331-351,410-458`.
- **Benefícios:** Lista todos os idiomas nativos sem prototype wrapping; validado 6/6 ao vivo.
- **Riscos:** Dependência de objeto interno não documentado da Netflix (risco alto de quebra em refatoração do player); invocação de `setTimedTextTrack`.
- **Alternativas técnicas:** (1) Prototype wrapping de `Response`/`JSON.parse` (pior para CWS); (2) `PerformanceObserver` puro exigindo troca manual de idioma no player pelo usuário (UX degradada).
- **Impacto de remover:** Perda de legendas duplas nativas na Netflix (permanece apenas importação manual `.srt`/`.vtt`).
- **Recomendação:** Manter se o proprietário escolher Alternativa **A** ou **B** (com monitoramento de manutenção).

### 2.2 Prime Video — Prototype Wrapping (`Response` e `XMLHttpRequest`)
- **Implementação atual:** Envolve em modo somente-leitura `Response.prototype.{json,text}` e `XMLHttpRequest.prototype.{open,send}`, filtrando estritamente por `/PlaybackResources|\/cdp\/playback\/pes\/(?:StartSession|UpdateSession)/i` para extrair `subtitleUrls`, com `MutationObserver` sobre `#dv-web-player` e `sessionEpoch`.
- **Evidência no código:** `apps/chrome-extension/src/content/prime-video-main-observer.ts:28-29,330-416`.
- **Benefícios:** Descobre automaticamente todas as faixas `.ttml2`/`.vtt` do título sem interação extra do usuário; validado 6/6 ao vivo.
- **Riscos:** **Maior risco CWS entre as três plataformas** (prototype wrapping de rede recebe escrutínio rigoroso na revisão manual); risco de conflito com outras extensões ou detecção anti-tamper futura da Amazon.
- **Alternativas técnicas:** Protótipo futuro de `PerformanceObserver` puro (viabilidade `UNKNOWN`, degradaria UX para troca manual no player) ou remoção seletiva (Alternativa **B**).
- **Impacto de remover:** Perda de legendas duplas nativas no Prime Video (permanece apenas `.srt`/`.vtt` local).
- **Recomendação:** Principal ponto de decisão entre Alternativa **A** (submeter com transparência + contingência pronta) e Alternativa **B** (remover preventivamente antes da primeira submissão CWS).

### 2.3 Max / HBO Max — `PerformanceObserver` e Processamento DASH
- **Implementação atual:** `PerformanceObserver` puro em `/video/watch` detecta `.mpd`; `fetchBoundedMpdText` (`credentials: 'omit'`, 2 MB streaming) lê o XML sem `DOMParser` para extrair faixas VTT/TTML e offsets SSAI de anúncios.
- **Evidência no código:** `apps/chrome-extension/src/content/max-main-observer.ts:9-19,582-625`.
- **Benefícios:** Arquitetura mais limpa (0 prototype wrapping, 0 APIs JS privadas); suporta anúncios SSAI; validado 6/6 ao vivo.
- **Riscos:** Quebra caso a Max passe a exigir cookies/tokens no `.mpd` (incompatível com `credentials: 'omit'`) ou altere seletores DOM.
- **Alternativas técnicas:** Nenhuma superior (já utiliza apenas APIs Web documentadas).
- **Impacto de remover:** Perda da integração de menor risco técnico.
- **Recomendação:** Manter nas Alternativas **A** e **B**.

### 2.4 Execução em `world: MAIN`
- **Implementação atual:** Registrada dinamicamente via `chrome.scripting.registerContentScripts` com `runAt: 'document_start'` e `persistAcrossSessions: true` somente após opt-in em `optional_host_permissions`, e removida em `chrome.permissions.onRemoved`.
- **Evidência no código:** `apps/chrome-extension/src/background/service-worker.ts:15-97`.
- **Benefícios:** Permite observar metadados/recursos indisponíveis no `ISOLATED` world sem exigir `host_permissions` na instalação.
- **Riscos:** Aciona revisão manual estendida na CWS; compartilha contexto JS com a página.
- **Alternativas técnicas:** Nenhuma sem perder captura nativa nas 3 plataformas OTT (HTML5 `TextTrack` não é exposto por elas).
- **Impacto de remover:** Elimina captura nativa nas 3 plataformas (corresponde à Alternativa **D**).
- **Recomendação:** Manter sob opt-in explícito e transparência total (`docs/CWS_PERMISSION_JUSTIFICATIONS.md`).

### 2.5 Fluxo de Permissões Opcionais
- **Implementação atual:** `host_permissions` vazio; `optional_host_permissions` limitado aos 4 domínios OTT; solicitado via gesto do usuário (`chrome.permissions.request`) no popup e revogável via botão *Disable* (`chrome.permissions.remove`).
- **Evidência no código:** `apps/chrome-extension/public/manifest.json:27-37`, `apps/chrome-extension/src/popup/App.vue`, `service-worker.ts:42-97`.
- **Benefícios:** Alinhado às melhores práticas oficiais do Chrome MV3 (*Minimum Permissions*).
- **Riscos:** Baixo (escopo `*://*.<domínio>/*` justificado por navegação SPA).
- **Alternativas técnicas:** Restringir `matches` a `/watch*` (pode quebrar transição SPA `/browse` → `/watch`).
- **Impacto de remover:** Impossibilita opt-in OTT.
- **Recomendação:** Manter sem alterações.

### 2.6 Comunicação `MAIN` ↔ `ISOLATED`
- **Implementação atual:** `window.postMessage` com `event.source === win`, `event.origin === win.location.origin`, `source` discriminado e validação estrita de schema.
- **Evidência no código:** `netflix-bridge.ts:224-265`, `prime-video-bridge.ts:210-245`, `max-bridge.ts:279-314`.
- **Benefícios:** Isolamento de `chrome.*` APIs (zero exposição ao `MAIN` world).
- **Riscos:** Scripts da própria página compartilham origem com `MAIN` world (risco residual baixo contido por Zero Trust + `textContent` em Shadow DOM).
- **Alternativas técnicas:** Nenhuma alternativa de autenticação real dentro do `MAIN` world (segredo no `MAIN` seria observável pela página).
- **Impacto de remover:** Impossibilita passagem de metadados do observer para o bridge.
- **Recomendação:** Manter invariante Zero Trust.

### 2.7 Limites de Payload, Caches e Validação de URLs
- **Implementação atual:** `isSafeHttpsUrl` (`https:`, `<= 4096` chars) pré-fetch e pós-redirect (`response.url`), `credentials: 'omit'`, `readBoundedResponseText` em streaming (2 MB `.mpd` / 4 MB legendas), `BoundedLruCache` (24) e `BoundedFifoSet` (24) limpos no `dispose()`.
- **Evidência no código:** `apps/chrome-extension/src/content/ott-bridge-utils.ts:13-220`.
- **Benefícios:** Proteção forte contra DoS de memória, downgrade HTTPS→HTTP pós-redirect e vazamento de credenciais.
- **Riscos:** Com `redirect: 'follow'`, o destino final recebe a requisição sem credenciais antes da checagem de `response.url` (mitigado por Mixed Content blocking do Chromium + cancelamento do body).
- **Alternativas técnicas:** `redirect: 'error'` global (quebraria CDNs OTT com redirects HTTPS→HTTPS).
- **Impacto de remover:** Regressão direta de segurança e memória.
- **Recomendação:** Manter integralmente.

---

## 3. Fase 2 — Revisão Documental de Políticas

> **Aviso obrigatório:** Esta análise é estritamente técnico-documental. **Não** declara conformidade jurídica e **não** garante aprovação pela Chrome Web Store.

| Plataforma / Política | Texto Explícito nos Termos / Políticas Públicas | Interpretação Técnica | Questões que Exigem Aconselhamento Jurídico | Pontos a Confirmar com a Plataforma |
| :--- | :--- | :--- | :--- | :--- |
| **Chrome Web Store** (Single Purpose, Limited Use, Minimum Permissions, Accurate Disclosure) | Exige propósito único, permissões mínimas (`optional_host_permissions` recomendado), zero código remoto, transparência fiel na Política de Privacidade e conformidade com Limited Use. | O RC `2.0.0` atende tecnicamente Single Purpose, Minimum Permissions, Limited Use e transparência local; uso de `world: MAIN` e prototype wrapping (Prime) aciona revisão manual aprofundada. | Interpretação de eventual contestação de terceiros (DMCA / pedido de remoção por plataforma OTT). | Aceitação prática pelo revisor da CWS do `world: MAIN` + prototype wrapping do Prime Video na submissão. |
| **Netflix** (`help.netflix.com/legal/termsofuse`, Seção 4) | Proíbe *"insert any code or product or manipulate the content of the Netflix service"*, *"circumvent, remove, alter, deactivate, degrade, block, obscure or thwart"* elementos da interface e uso de meios automatizados. | A extensão injeta overlay visual, oculta `.player-timedtext` via CSS reversível e lê `window.netflix.appContext` sem tocar em DRM nem redistribuir conteúdo. | Se uso client-side voluntário pelo próprio assinante para estudo de idiomas/acessibilidade configura violação contratual exigível contra o desenvolvedor da extensão. | Posição oficial da Netflix sobre extensões locais de legendas duplas (nenhuma API pública oficial existe). |
| **Amazon Prime Video** (`primevideo.com/help`, Conditions of Use) | Proíbe engenharia reversa, modificação do ambiente de reprodução, scraping e ferramentas automatizadas de extração. | A extensão faz prototype wrapping read-only em `Response`/`XHR` para ler `subtitleUrls` em memória volátil, sem alterar requisições/DRM. | Enquadramento jurídico de instrumentação client-side read-only em sessão autenticada do próprio usuário. | Se a Amazon disponibiliza ou autoriza mecanismo oficial para legendas duplas (atualmente inexistente). |
| **Max / HBO Max** (`max.com/terms-of-use`) | Proíbe alterar a interface/serviço, engenharia reversa, meios automatizados e criação de obras derivadas. | Usa apenas `PerformanceObserver` + `fetch` (`credentials: 'omit'`) em `.mpd` e oculta `[data-testid="caption_renderer_overlay"]` via CSS reversível; sem DRM bypass. | Enquadramento jurídico de exibição simultânea local de duas legendas do próprio serviço para o assinante. | Posição oficial da Warner Bros. Discovery sobre extensões locais de acessibilidade/idiomas. |

---

## 4. Fase 3 — Comparação das Alternativas de Distribuição

| Critério | **A — Manter Netflix, Prime Video e Max** | **B — Remover seletivamente Prime Video (manter Netflix + Max)** | **C — Adiar distribuição pública até avaliação jurídica** | **D — Distribuir 2.0.0 sem OTT (apenas HTML5 + Local + Appearance)** |
| :--- | :--- | :--- | :--- | :--- |
| **Impacto funcional** | **Máximo** — entrega 100% da proposta de valor validada (18/18 PASS). | **Alto** — preserva 2 grandes plataformas sem nenhum prototype wrapping. | **Neutro no produto** (atrasa lançamento público). | **Severo** — remove o principal diferencial competitivo OTT. |
| **Manutenção** | **Alta** (3 players comerciais sujeitos a updates). | **Média** (2 players, zero prototype wrapping). | **Baixa** durante a espera. | **Baixa** (somente HTML5 padrão + local). |
| **Risco CWS** | **Médio-Alto** (prototype wrapping no Prime pode gerar revisão longa ou rejeição pontual). | **Médio** (`world: MAIN` sem prototype wrapping). | **Baixo** (decisão tomada após parecer). | **Muito Baixo** (sem `optional_host_permissions` nem `world: MAIN`). |
| **Risco jurídico / ToS** | **Alto / Unknown** (3 plataformas). | **Médio-Alto / Unknown** (2 plataformas). | **Mitigado** por parecer profissional antes da exposição pública. | **Mínimo** (nenhum domínio OTT declarado). |
| **Experiência do usuário** | **Excelente** (cobertura das 3 plataformas validadas). | **Muito boa** (sem Prime nativo). | Adiada (permanece em testers). | **Limitada** (exige importação manual `.srt`/`.vtt` em streaming). |

---

## 5. Fase 4 — Matriz de Decisão Formal do Proprietário

> **Decisão registrada (Sprint 29.14.1):** **`ALTERNATIVE_A_SELECTED_BY_OWNER`** — Manter Netflix, Prime Video e Max (detalhamento em `docs/SPRINT_29_14_1_OWNER_DECISION.md`).  
> **Aviso obrigatório:** O reconhecimento dos riscos técnicos e de revisão pelo proprietário **não constitui parecer jurídico, autorização das plataformas OTT ou garantia de aprovação pela Chrome Web Store**. O enquadramento contratual/jurídico permanece pendente de avaliação jurídica formal.

| Integração / Tema | Risco Identificado | Evidência | Alternativa | Consequência | Decisão Registrada | Status / Reconhecimento |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Netflix** | Dependência de API privada `window.netflix.appContext` + cláusulas da Seção 4 dos Termos | `netflix-main-observer.ts:336-346` | Manter (A/B) vs. Remover (D) | Risco de quebra em update e risco contratual não confirmado | **Manter (`ALTERNATIVE_A_SELECTED_BY_OWNER`)** | Risco técnico/revisão reconhecido; parecer jurídico **PENDENTE** |
| **Prime Video** | Prototype wrapping read-only em `Response`/`XMLHttpRequest` + escrutínio CWS + Termos Amazon | `prime-video-main-observer.ts:330-416` | Manter com contingência (A) vs. Remover preventivamente (B) | Maior risco de escrutínio/rejeição na CWS | **Manter (`ALTERNATIVE_A_SELECTED_BY_OWNER`)** | Risco técnico/revisão reconhecido; parecer jurídico **PENDENTE** |
| **Max / HBO Max** | Dependência de `.mpd` acessível com `credentials: 'omit'` + Termos Max | `max-main-observer.ts:582-625` | Manter (A/B) vs. Remover (D) | Risco técnico moderado; menor risco CWS das 3 | **Manter (`ALTERNATIVE_A_SELECTED_BY_OWNER`)** | Risco técnico/revisão reconhecido; parecer jurídico **PENDENTE** |
| **`world: MAIN`, Permissões Opcionais e `MAIN`↔`ISOLATED`** | Compartilhamento do contexto JS com a página sob opt-in explícito | `service-worker.ts:15-97`, `*-bridge.ts` | Manter com Zero Trust (A/B) vs. Remover (D) | Aciona revisão manual estendida na CWS | **Manter escopo e defesas Zero Trust (`ALTERNATIVE_A_SELECTED_BY_OWNER`)** | Risco técnico/revisão reconhecido; sem garantia de aprovação CWS |
| **Estratégia Global** | Manter as 3 integrações OTT na v2.0.0 preservando pendências jurídicas e de publicação | Sprint 29.10, 29.14 e 29.14.1 | Alternativa A selecionada pelo proprietário | Preserva o RC atual (`692c0bbe...`) sem reconstrução | **`ALTERNATIVE_A_SELECTED_BY_OWNER`** | Decisão estratégica registrada; publicação **BLOQUEADA** até fechamento das pendências |

---

## 6. Pendências Jurídicas e de Publicação (Separadas da Decisão Estratégica)

Embora a decisão de escopo esteja registrada como **`ALTERNATIVE_A_SELECTED_BY_OWNER`**, **nenhuma publicação, deploy ou operação remota foi autorizada**. Antes de qualquer upload ou mudança de distribuição de *testers* para *pública*, todas as pendências abaixo permanecem abertas:

### 6.1 Pendência Jurídica
1. **Avaliação jurídica formal:** obter avaliação jurídica adequada sobre os mecanismos OTT (Netflix, Prime Video e Max) e os termos aplicáveis das plataformas.

### 6.2 Pendências Operacionais e de Publicação
2. **Screenshots OTT reais (`05`, `06`, `07`):** localizar, inspecionar (zero PII) e registrar com SHA-256 em `artifacts/chrome-web-store-v2.0.0/`.
3. **Política de Privacidade na URL oficial (`CWS-29.9-01`):** atualizar a política na URL oficial somente mediante autorização explícita de deploy.
4. **Consolidação final dos materiais de submissão:** revisar e consolidar o pacote documental final da Chrome Web Store.
5. **Autorização explícita para operações remotas ou publicação:** obter autorização expressa do proprietário antes de qualquer commit, merge, push, tag, release, deploy, upload para a CWS ou mudança de distribuição de *testers* para *pública*.
