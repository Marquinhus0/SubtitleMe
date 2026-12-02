# SubtitleMe — Sprint 29.10: OTT Compliance Assessment & Release Strategy

**Data:** 2026-12-01  
**Decisão estratégica de referência:** **Alternativa A — SubtitleMe 2.0.0 com integrações OTT** (preservar Netflix, Prime Video e Max como parte central da proposta de valor)  
**Branch auditada:** `sprint-29-7-1-security-hardening`  
**HEAD auditado:** `8f6bf4a9bd828705dd15b4717855a5d31e8611f3` (14 commits consolidados preservados; `main` intocada; `v1.0.0.zip` e `v1.0.1.tar.gz` intactos)  
**Tipo:** Pesquisa, auditoria e estratégia documental (nenhum código de produção, Manifest, versão, commit ou release foi alterado)

---

## 1. Resumo Executivo

1. **Viabilidade técnica:** **SIM.** É tecnicamente viável preservar as três integrações (**Netflix**, **Prime Video** e **Max**) no **SubtitleMe 2.0.0** com segurança endurecida (Sprints 29.4, 29.7.1 e 29.7.2), processamento 100% local, zero telemetria e zero interação com DRM.
2. **Hierarquia de risco CWS e estabilidade entre as três plataformas:**
   - **Max (Menor risco técnico/CWS):** 0 prototype wrapping, usa `PerformanceObserver` + `fetchBoundedMpdText` (`credentials: 'omit'`, 2 MB) sobre DASH `.mpd`.
   - **Netflix (Risco Médio-Alto):** 0 prototype wrapping, usa `PerformanceObserver`, mas depende de API privada não documentada (`window.netflix.appContext...videoPlayer`, incluindo `setTimedTextTrack`).
   - **Prime Video (Maior risco CWS/estabilidade):** Única integração com prototype wrapping (`Response.prototype.{json,text}` e `XMLHttpRequest.prototype.{open,send}`), o que atrai maior escrutínio na revisão manual da Chrome Web Store e maior risco de conflito/quebra com o player.
3. **Bloqueadores objetivos imediatos para a 2.0.0 na CWS:** Não são falhas de segurança do código, mas sim (a) alinhamento factual da Política de Privacidade e UI de Privacidade (`CWS-29.9-01`), (b) bump de versão para `2.0.0` (`CWS-29.9-02`) e (c) atualização da listagem da loja e justificativas de permissão (`CWS-29.9-03`).
4. **Questões em estado `UNKNOWN` (requerem avaliação jurídica especializada ou feedback direto do revisor da CWS):**
   - Se a equipe de revisão manual da Chrome Web Store aceitará o prototype wrapping do Prime Video na primeira submissão.
   - A interpretação contratual/jurídica final das cláusulas de *"no modification / no automated means / no reverse engineering"* nos Termos de Uso da Netflix, Amazon Prime Video e Max aplicadas a uma extensão de acessibilidade/estudo de idiomas puramente client-side executada pelo próprio assinante.

---

## 2. Estado Inicial Confirmado

- **Branch / HEAD:** `sprint-29-7-1-security-hardening` @ `8f6bf4a9bd828705dd15b4717855a5d31e8611f3` (`0` arquivos modificados no working tree).
- **Integridade dos releases históricos (SHA-256):**
  - `dist/release/subtitleme-chrome-v1.0.0.zip`: `1AD6F228390B3CE17E77A4A863BABD2655D281F9F4B3A7AEC01D58DDC9DC0F99` (**Intacto**, restrito a testers)
  - `dist/release/subtitleme-stremio-v1.0.1.tar.gz`: `AE0C27694B609C9585266AF4A8F72F55A9E1412E78A58A1BE2C6061A08B40E5D` (**Intacto**)

---

## 3. Fontes Oficiais Consultadas (Data: 2026-12-01)

| Fonte | Escopo Consultado | Tipo de Evidência |
| :--- | :--- | :--- |
| **Chrome Web Store Developer Program Policies** (`developer.chrome.com/docs/webstore/program-policies`) | Single Purpose, Limited Use, User Data Privacy, Minimum Permissions, Accurate Disclosure | Requisito documentado da CWS |
| **Chrome Extensions API Docs — `chrome.scripting` & `permissions`** (`developer.chrome.com/docs/extensions/reference/api/scripting`) | `registerContentScripts`, `ExecutionWorld.MAIN`, `persistAcrossSessions`, `optional_host_permissions`, revogação automática | Documentação oficial Chrome MV3 |
| **Netflix Terms of Use** (`help.netflix.com/legal/termsofuse`, Seção 4) | Proibições sobre meios automatizados, engenharia reversa, modificação da interface e inserção de código | Restrição expressa em Termos da plataforma |
| **Amazon Prime Video Terms of Use / Conditions of Use** (`primevideo.com/help`) | Proibições sobre engenharia reversa, modificação do ambiente de reprodução, scraping e acesso automatizado | Restrição expressa em Termos da plataforma |
| **Max / HBO Max Terms of Use** (`max.com/terms-of-use`) | Proibições sobre engenharia reversa, meios automatizados, alteração da interface/serviço e obras derivadas | Restrição expressa em Termos da plataforma |

---

## 4. Auditoria Individual por Plataforma

### A. Netflix (`netflix-main-observer.ts` + `netflix-bridge.ts`)

**Mecanismos auditados:** `window.netflix.appContext.state.playerApp.getAPI().videoPlayer` (`getAllPlayerSessionIds`, `getVideoPlayerBySessionId`, `getMovieId`, `getTimedTextTrackList`, `getTimedTextTrack`, `setTimedTextTrack`), `PerformanceObserver` (`resource` para `nflxvideo.net/?o=`), `window.postMessage` (MAIN↔ISOLATED), fetch lazy `credentials: 'omit'` (4 MB) + `BoundedLruCache` (24).

1. **Quais funcionalidades dependem de interfaces privadas?**
   - *[Fato técnico]* Listagem de idiomas disponíveis do título (`getTimedTextTrackList`), identificação do `movieId` (`getMovieId`), leitura da faixa ativa (`getTimedTextTrack`) e resolução sob demanda da URL da segunda faixa (`setTimedTextTrack`).
2. **Existem interfaces documentadas que atendam ao mesmo objetivo?**
   - *[Fato técnico]* **Não.** A Netflix não expõe faixas de legenda via `HTMLVideoElement.textTracks` nem oferece API pública web para extensões. `PerformanceObserver` (API Web documentada) observa a URL TTML da faixa que o player já está baixando, mas sozinho não lista todos os idiomas disponíveis nem obtém a URL do segundo idioma sem acionar uma troca de faixa.
3. **É possível reduzir a dependência de `appContext`?**
   - *[Fato técnico / Inferência]* Apenas substituindo `appContext` por interceptação de rede (`Response.prototype` / `JSON.parse` sobre o manifesto *licensedManifest* da Netflix) — o que **pioraria** o perfil de risco CWS (trocaria leitura de objeto por prototype wrapping global, já evitado deliberadamente no design atual). Alternativamente, sem `setTimedTextTrack`, o usuário teria que alternar manualmente a legenda no player da Netflix uma vez para cada idioma (experiência degradada).
4. **Riscos de estabilidade:** **High.** *[Risco técnico]* A Netflix pode renomear/encapsular `window.netflix.appContext`, remover `setTimedTextTrack` ou exigir cookies/assinatura efêmera que invalide `credentials: 'omit'`.
5. **Riscos de política e termos de uso:**
   - *[Requisito CWS]* `world: MAIN` é suportado oficialmente pelo MV3, mas exige transparência, zero código remoto e conformidade com *Limited Use* / *Single Purpose*.
   - *[Restrição expressa nos Termos]* A Seção 4 dos Termos de Uso da Netflix proíbe inserir código, alterar/ocultar elementos da interface gráfica (`.player-timedtext`) ou usar meios automatizados.
   - *[Avaliação Jurídica / UNKNOWN]* A aplicabilidade prática dessas cláusulas a extensões client-side de estudo de idiomas usadas pelo próprio assinante sem bypass de DRM ou redistribuição é **UNKNOWN** e requer avaliação jurídica especializada.
6. **Impacto funcional de remover cada dependência:**
   - Remover `getTimedTextTrackList`: perda da seleção de idiomas nativos no popup (resta apenas importação manual `.srt`/`.vtt`).
   - Remover `setTimedTextTrack`: a extensão só capturaria a legenda atualmente ativa no player; o usuário precisaria selecionar manualmente os dois idiomas no player nativo para que o `PerformanceObserver` capturasse ambas as URLs.

---

### B. Prime Video (`prime-video-main-observer.ts` + `prime-video-bridge.ts`)

**Mecanismos auditados:** Prototype wrapping somente-leitura em `Response.prototype.json`, `Response.prototype.text`, `XMLHttpRequest.prototype.open`, `XMLHttpRequest.prototype.send` (filtrados por `/PlaybackResources|\/cdp\/playback\/pes\/(?:StartSession|UpdateSession)/i`), extração de `subtitleUrls`, `MutationObserver` sobre `#dv-web-player` com `sessionEpoch`, `window.postMessage` (MAIN↔ISOLATED), fetch lazy `credentials: 'omit'` (4 MB) + `BoundedLruCache` (24).

1. **Justificativa técnica de cada instrumentação:**
   - *[Fato técnico]* `PlaybackResources` / `StartSession` / `UpdateSession` são os endpoints JSON pelos quais o player do Prime Video recebe o array `subtitleUrls` (contendo todas as URLs `.ttml2`/`.vtt` de todos os idiomas do título). Como o Prime Video não expõe `HTMLVideoElement.textTracks` e o `PerformanceObserver` só vê a URL do pedido (não o corpo JSON da resposta nem a autenticação do endpoint para refazer o fetch), a instrumentação somente-leitura de `Response.prototype` e `XMLHttpRequest.prototype` é usada para ler `subtitleUrls` quando o próprio player recebe a resposta.
2. **É possível substituir prototype wrapping por interfaces documentadas?**
   - *[Fato técnico]* **Não totalmente sem perda de UX ou ampliação de permissões:**
     - `HTMLVideoElement.textTracks`: não populado pelo renderizador proprietário `.atvwebplayersdk-captions-overlay`.
     - `PerformanceObserver`: enxerga apenas a URL do arquivo de legenda do idioma atualmente ativo (não lista todos os idiomas de `subtitleUrls`).
     - `chrome.webRequest`: em Manifest V3 **não** permite ler o corpo (`responseBody`) de respostas HTTP; além disso exigiria permissão adicional `webRequest`.
     - `chrome.debugger`: proibido na prática para UX pública (exibe banner *"SubtitleMe started debugging this browser"* e é bloqueado/rejeitado para este caso na CWS).
3. **Quais alternativas preservariam a experiência de duas legendas?**
   - *[Fato técnico]* (a) **Manter a instrumentação atual** (experiência completa: lista todos os idiomas automaticamente); (b) **Migrar para `PerformanceObserver` puro** (sem prototype wrapping, mas o usuário precisaria alternar manualmente o idioma 1 vez no menu do Prime Video para que cada URL `.ttml2`/`.vtt` apareça no `PerformanceObserver` — viabilidade parcial, **não testada ao vivo** para confirmar se todas as URLs de legenda do Prime aparecem em `PerformanceObserver` e aceitam `credentials: 'omit'`); (c) **Fallback local `.srt`/`.vtt`** (sempre disponível).
4. **Riscos de interferência com o player e outros scripts:** **Medium-High.** *[Risco técnico]* Alterar `Response.prototype` e `XMLHttpRequest.prototype` no `MAIN` world pode conflitar com outras extensões que fazem wrapping nos mesmos protótipos, ou disparar detecção anti-tamper futura da Amazon. O risco atual é mitigado pelo filtro imediato por regex de URL e `try/catch` read-only.
5. **Riscos de política e termos de uso:**
   - *[Requisito CWS / Inferência]* Embora o MV3 não proíba explicitamente prototype wrapping no `world: MAIN`, revisores da CWS inspecionam com rigor qualquer patch em `XMLHttpRequest.prototype` / `Response.prototype` por ser um padrão também usado por extensões abusivas; exige justificativa técnica clara e código legível.
   - *[Restrição expressa nos Termos]* Os Termos da Amazon proíbem modificar o ambiente de reprodução, fazer engenharia reversa ou usar ferramentas automatizadas de extração.
   - *[Avaliação Jurídica / UNKNOWN]* Aplicabilidade jurídica a uso pessoal/educacional client-side pelo assinante: **UNKNOWN**.
6. **Impacto de cada alternativa sobre a compatibilidade:**
   - Manter atual: 100% de compatibilidade validada ao vivo (C1 opt-in).
   - Migrar para `PerformanceObserver` puro: requer protótipo/validação real; UX degradada (troca manual de idioma no player).
   - Apenas `.srt`/`.vtt` local: elimina captura nativa no Prime Video (cai para C2).

---

### C. Max / HBO Max (`max-main-observer.ts` + `max-bridge.ts`)

**Mecanismos auditados:** `PerformanceObserver` (`resource` puro em `/video/watch`), identificação de `.mpd`, `fetchBoundedMpdText` (`credentials: 'omit'`, 2 MB streaming cap), parsing puro XML de `<Period>`/`<AdaptationSet>`, compensação automática de offsets SSAI (anúncios pre-roll/mid-roll), `BoundedFifoSet` (24), `#layer-root-player-screen` + `[data-testid="caption_renderer_overlay"]`, `window.postMessage` (MAIN↔ISOLATED), `BoundedLruCache` (24).

1. **Quais mecanismos utilizam APIs Web documentadas?**
   - *[Fato técnico]* `PerformanceObserver` (`resource`), `fetch` (`credentials: 'omit'`), `ReadableStream.getReader()`, `window.postMessage`, Shadow DOM, `ResizeObserver`. **Zero prototype wrapping e zero acesso a objetos JS privados do player.**
2. **Quais dependem de estruturas específicas da plataforma?**
   - *[Fato técnico]* Rota `/video/watch`, seletor de contêiner `#layer-root-player-screen`, seletor de supressão `[data-testid="caption_renderer_overlay"]`, acessibilidade do manifesto DASH `.mpd` sem cookies (`credentials: 'omit'`) e estrutura multi-Period SSAI.
3. **O processamento atual respeita o princípio de menor privilégio?**
   - *[Fato técnico]* **Sim.** É a arquitetura mais limpa entre as três integrações: `optional_host_permissions` opt-in, sem prototype wrapping, fetches sem credenciais, limite de 2 MB em streaming no `.mpd`, limite de 4 MB nas legendas, validação estrita de `segments` e caches limitados a 24 entradas.
4. **Riscos de estabilidade:** **Medium.** *[Risco técnico]* Se a Max passar a exigir cookies/tokens ou autenticação estrita no `.mpd` (impedindo `credentials: 'omit'`), ou alterar `data-testid="caption_renderer_overlay"`, a captura nativa quebrará até atualização do adapter.
5. **Riscos de política e termos de uso:**
   - *[Requisito CWS]* Risco baixo-médio: usa `world: MAIN` e `optional_host_permissions`, mas sem prototype wrapping e sem objetos privados.
   - *[Restrição expressa nos Termos]* Os Termos da Max proíbem alterar a interface do serviço, engenharia reversa ou meios automatizados.
   - *[Avaliação Jurídica / UNKNOWN]* Aplicabilidade jurídica a legendas duplas client-side para o próprio assinante: **UNKNOWN**.
6. **Alternativas documentadas existentes:**
   - *[Fato técnico]* Já utiliza o conjunto mais limpo possível de APIs Web documentadas (`PerformanceObserver` + `fetch`). Sem `world: MAIN` + `PerformanceObserver`, a única alternativa seria `.srt`/`.vtt` local (C2).

---

## 5. Análise Transversal (Políticas CWS e Arquitetura MV3)

| Dimensão | Classificação | Análise Objetiva |
| :--- | :--- | :--- |
| **Manifest V3 & `optional_host_permissions`** | Requisito documentado CWS | A documentação oficial do Chrome **recomenda explicitamente** migrar host permissions para `optional_host_permissions` com `chrome.permissions.request()` acionado por gesto do usuário. O SubtitleMe segue exatamente esse padrão. |
| **`chrome.scripting.registerContentScripts` + `world: MAIN`** | Documentação oficial Chrome MV3 | API oficial MV3; `persistAcrossSessions: true` é o padrão e o Chrome desregistra automaticamente os scripts se o usuário revogar a permissão (`service-worker.ts` também trata `onRemoved`). |
| **Single Purpose Policy** | Requisito documentado CWS | **Atendido.** Todo o código (HTML5, local `.srt`/`.vtt`, Appearance Editor e OTT opt-in) serve ao propósito único de exibir duas legendas simultâneas. |
| **Minimum Permissions** | Requisito documentado CWS | **Atendido tecnicamente** (`storage`, `activeTab`, `scripting`, `host_permissions` vazio, `optional_host_permissions` restrito aos 4 domínios OTT). |
| **Limited Use Policy** | Requisito documentado CWS | **Atendido tecnicamente** (zero coleta, zero envio a servidor próprio, legendas OTT apenas em RAM volátil). |
| **Accurate Disclosure (Política de Privacidade & Store Listing)** | Requisito documentado CWS | **NÃO ATENDIDO ATUALMENTE (Bloqueador `CWS-29.9-01` e `CWS-29.9-03`).** `CHROME_PRIVACY_POLICY.md`, `STORE_LISTING.md` e aba Privacidade precisam ser atualizados antes de qualquer submissão. |
| **Comunicação MAIN ↔ ISOLATED & CDNs** | Risco técnico | Mitigado por Zero Trust, `isSafeHttpsUrl`, `credentials: 'omit'`, validação pós-redirect, limites 2 MB / 4 MB em streaming, parsers puros sem `DOMParser` e `textContent` em Shadow DOM. |

---

## 6. Matriz de Alternativas Arquiteturais por Plataforma

### Netflix
- **Opção 1 — Manter implementação atual (Recomendada para 2.0.0):** Preserva 100% da UX validada ao vivo (0 prototype wrapping); requer manutenção se `appContext` mudar e justificativa clara na CWS.
- **Opção 2 — Refatorar (remover `appContext`):** Só viável com prototype wrapping (pior para CWS) ou exigindo troca manual de idioma pelo usuário no player (degradação forte de UX). Não comprovadamente superior.
- **Opção 3 — Distribuição modular:** Tecnicamente possível separar em extensão dedicada ou manter desabilitável por feature flag, mas gera fragmentação de produto e não altera a avaliação CWS da extensão separada.

### Prime Video
- **Opção 1 — Manter implementação atual (Recomendada para 2.0.0 com plano de contingência):** Preserva 100% da UX validada ao vivo (`subtitleUrls` automático, `sessionEpoch`, `PRIME_SESSION_RESET`). Principal risco: escrutínio do revisor CWS sobre `Response.prototype` / `XMLHttpRequest.prototype`.
- **Opção 2 — Refatorar para `PerformanceObserver` puro:** Reduziria risco CWS (eliminando prototype wrapping), porém **viabilidade ainda não comprovada** (status `UNKNOWN` quanto a `credentials: 'omit'` nas URLs observadas e degradaria a UX para troca manual de idioma no player).
- **Opção 3 — Distribuição modular / feature toggle isolado:** Não implementar agora; útil apenas como contingência caso a CWS rejeite especificamente o módulo do Prime Video.

### Max / HBO Max
- **Opção 1 — Manter implementação atual (Fortemente recomendada para 2.0.0):** Já é a arquitetura de referência (0 prototype wrapping, `PerformanceObserver` puro, limite 2 MB em streaming, compensação SSAI).
- **Opção 2 — Refatorar:** Desnecessário; já usa apenas APIs Web documentadas.
- **Opção 3 — Distribuição modular:** Desnecessário para 2.0.0.

---

## 7. Matriz Comparativa

| Critério | Netflix | Prime Video | Max |
| :--- | :--- | :--- | :--- |
| **Dependência de API privada** | **High** (`window.netflix.appContext...videoPlayer`, `setTimedTextTrack`) | **Medium** (formato interno `subtitleUrls` em `PlaybackResources`) | **Low** (estrutura DASH `.mpd` padrão + 2 seletores DOM) |
| **Prototype wrapping** | **Low / Nenhum** (0 wrappers) | **High** (`Response.prototype.{json,text}`, `XMLHttpRequest.prototype.{open,send}`) | **Low / Nenhum** (0 wrappers) |
| **Uso de `MAIN` world** | **Sim** (opt-in `optional_host_permissions`) | **Sim** (opt-in `optional_host_permissions`) | **Sim** (opt-in `optional_host_permissions`) |
| **Uso de APIs documentadas** | Parcial (`PerformanceObserver` + `appContext` privada) | Parcial (wrapping de `Response`/`XHR` + `MutationObserver`) | **Alto** (`PerformanceObserver` + `fetch` + `ReadableStream`) |
| **Estabilidade esperada** | **Medium** (risco se Netflix alterar `appContext`) | **Medium** (risco se Amazon alterar `PlaybackResources` ou bloquear wrapping) | **Medium-High** (padrão DASH; risco apenas se `.mpd` exigir cookies) |
| **Risco CWS** | **Medium** (`world: MAIN` + API privada; sem wrapping) | **High** (`world: MAIN` + prototype wrapping de rede) | **Low-Medium** (`world: MAIN` sem wrapping nem API privada) |
| **Risco de termos de uso** | **Unknown** *(cláusulas restritivas existem na Seção 4; aplicabilidade a uso client-side educacional requer parecer jurídico)* | **Unknown** *(cláusulas restritivas existem nos Termos Amazon; parecer jurídico necessário)* | **Unknown** *(cláusulas restritivas existem nos Termos Max; parecer jurídico necessário)* |
| **Alternativas técnicas** | Degradadas (troca manual ou wrapping) | `PerformanceObserver` puro (`UNKNOWN`, degrada UX) | Nenhuma superior (já usa APIs documentadas) |
| **Recomendação** | **Manter na 2.0.0** (com disclosure transparente) | **Manter na 2.0.0 com contingência** (monitorar revisão CWS) | **Manter na 2.0.0** (arquitetura modelo) |

---

## 8. Critérios de Decisão para o SubtitleMe 2.0.0

1. **É tecnicamente viável preservar as três integrações?**  
   **Sim.** Todas estão validadas ao vivo, cobertas por testes automatizados (289 Vitest + 7 E2E) e endurecidas em segurança/memória.
2. **Quais podem permanecer sem alterações técnicas?**  
   **Max** e **Netflix** podem permanecer integralmente como estão no código de produção.
3. **Quais precisam de refatoração?**  
   **Nenhuma obrigatoriamente antes da primeira submissão da 2.0.0**, desde que os 3 bloqueadores documentais/versão (`CWS-29.9-01`, `CWS-29.9-02`, `CWS-29.9-03`) sejam resolvidos. O **Prime Video** é o único candidato a refatoração futura caso o revisor da CWS questione o prototype wrapping.
4. **Quais dependem de avaliação jurídica?**  
   **Todas as três** no que diz respeito à interpretação contratual dos Termos de Uso das plataformas (status `UNKNOWN`; não afirmamos permissão nem proibição jurídica).
5. **Quais podem representar bloqueadores para publicação?**  
   - **Bloqueadores certos (se não corrigidos):** Política de Privacidade/UI desatualizadas (`CWS-29.9-01`), versão `1.0.0` repetida (`CWS-29.9-02`) e Store Listing desatualizado (`CWS-29.9-03`).
   - **Bloqueador potencial na revisão manual:** Escrutínio da CWS sobre prototype wrapping no **Prime Video** (`CWS-29.9-04`).
6. **Plano de contingência caso a CWS rejeite uma integração:**  
   Como as 3 integrações são desacopladas por arquivo (`netflix-*`, `prime-video-*`, `max-*`) e registradas individualmente em `OTT_PLATFORM_SPECS` no `service-worker.ts`, é possível — em uma sprint cirúrgica — desabilitar ou remover exclusivamente a integração rejeitada (ex.: Prime Video) mantendo o core HTML5 + Appearance Editor + as demais integrações OTT (Max e Netflix) intactas, sem quebrar o restante da extensão.
7. **Como preservar o diferencial OTT sem comprometer segurança e transparência?**  
   Manter 100% opt-in explícito (`optional_host_permissions`), botão visível de revogação (`Disable`), documentação transparente de cada permissão e fetch `credentials: 'omit'`, zero telemetria, zero armazenamento persistente de legendas OTT e declaração explícita de que Disney+ e Apple TV+ são `NOT TESTED` (nunca prometer compatibilidade universal).

---

## 9. Plano de Trabalho Sugerido para as Próximas Sprints (Mediante Aprovação)

1. **Sprint 29.11 — CWS Release 2.0.0 Preparation (Resolução de Bloqueadores):**
   - Atualizar `docs/CHROME_PRIVACY_POLICY.md` (e URL hospedada) e textos de Privacidade em `en.ts`/`pt-BR.ts` (`CWS-29.9-01`).
   - Atualizar `manifest.json` para `2.0.0` e tornar a versão dinâmica em `options/App.vue` (`CWS-29.9-02`).
   - Atualizar `docs/STORE_LISTING.md`, `README.md`, `docs/STREAMING_PLATFORM_COMPATIBILITY_MATRIX.md` e gerar novas screenshots da loja (`CWS-29.9-03`, `CWS-29.9-07`).
   - Redigir as respostas oficiais de *Permission Justifications* e *Limited Use* para o painel da CWS (incluindo explicação clara do `world: MAIN` opt-in).
2. **Sprint 29.12 — Release Packaging & Final Verification (2.0.0 RC):**
   - Consolidar localmente, gerar `subtitleme-chrome-v2.0.0.zip` (preservando `v1.0.0.zip`), executar regressão completa + 7 E2E + smoke test manual final antes de qualquer decisão de submissão à Chrome Web Store.
