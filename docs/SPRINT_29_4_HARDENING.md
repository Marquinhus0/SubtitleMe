# SPRINT 29.4 — HARDENING & LOCAL CONSOLIDATION PREPARATION

**Projeto:** SubtitleMe (TypeScript + pnpm + Vue 3 + Vite — Extensão Chrome Manifest V3)  
**Branch de trabalho:** `sprint-29-4-hardening` (criada a partir de `sprint-29-2-max-native-dual-subtitles` @ `d3e62f2119472f526222be1e343a29f109b6df1b`)  
**Data:** 2026-11-28  
**Escopo:** Correção dos 6 achados de auditoria da Sprint 29.3 (`AUD-29.3-01` a `AUD-29.3-06`), refatoração compartilhada mínima, regressão automatizada completa e preparação documental para futura consolidação local.

---

## 1. Resumo executivo

A Sprint 29.4 concluiu integralmente o endurecimento (*hardening*) técnico e documental identificado na auditoria da Sprint 29.3, preservando 100% do comportamento funcional das três integrações nativas validadas (**Netflix**, **Prime Video** e **Max / HBO Max**), sem adicionar APIs externas, backend, novas dependências ou permissões, e sem modificar `manifest.json`, `optional_host_permissions`, `world: MAIN` ou os artefatos históricos de release (`v1.0.0` e `v1.0.1`).

Principais entregas:
- **AUD-29.3-01 (Resolvido):** Validação rigorosa de `segments` e `urls` em `apps/chrome-extension/src/content/max-bridge.ts` (`isValidDiscoveredMaxTrack`) com limites explícitos (`MAX_SEGMENTS_PER_TRACK = 40`, `MAX_SEGMENT_OFFSET_MS = 86_400_000`, `MAX_SUBTITLE_URL_LENGTH = 4096`).
- **AUD-29.3-02 (Resolvido):** Ciclo de vida determinístico de sessão no Prime Video (`createPrimeSessionLifecycle` em `prime-video-main-observer.ts` + tratamento de `PRIME_SESSION_RESET` em `prime-video-bridge.ts`) com `MutationObserver` sobre `#dv-web-player`, invalidação de respostas assíncronas obsoletas via `sessionEpoch` e limpeza em `pagehide`.
- **AUD-29.3-03 (Resolvido):** Gerenciamento idempotente de `PerformanceObserver`, timers e listeners com suporte a `pagehide`/`pageshow` (bfcache) em `apps/chrome-extension/src/content/main-observer-lifecycle.ts`, integrado ao Netflix (`netflix-main-observer.ts`) e ao Max (`max-main-observer.ts`).
- **AUD-29.3-04 (Resolvido):** Extração mínima de utilitários provadamente idênticos em `apps/chrome-extension/src/content/ott-bridge-utils.ts` (`isRecord`, `isSafeHttpsUrl`, `createFetchSubtitleText`, `setNativeCaptionSuppressionStyle`), adotada pelos três bridges sem introduzir abstrações genéricas desnecessárias.
- **AUD-29.3-05 (Auditado e documentado):** Diferença exata entre o `manifest.json` histórico do ZIP `v1.0.0` e o working tree atual formalmente auditada e documentada na Seção 7, sem alterar o arquivo de manifest.
- **AUD-29.3-06 (Resolvido):** `tests/e2e/qa-lab.mjs` atualizado para gravar screenshots efêmeros em `os.tmpdir()/subtitleme-qa-lab-evidence/`, eliminando poluição futura do arquivo rastreado `docs/screenshots/qa-lab-evidence.png`.
- **Regressão automatizada:** `typecheck` (9/9 pacotes), `lint` (0 erros/warnings), **52/52** arquivos Vitest (**272 passed | 1 skipped**, +14 testes novos em `tests/unit/sprint-29-4-hardening.test.ts`), `build` completo (9/9 pacotes + 5 targets Vite da extensão) e **7/7** suítes E2E em **PASS**.

---

## 2. Estado Git inicial

- **Branch de origem:** `sprint-29-2-max-native-dual-subtitles`
- **Branch isolada criada:** `sprint-29-4-hardening` (via `git checkout -b sprint-29-4-hardening`, preservando integralmente todas as alterações locais das Sprints 28 e 29)
- **HEAD:** `d3e62f2119472f526222be1e343a29f109b6df1b`
- **Operações proibidas respeitadas:** Nenhum `commit`, `push`, `merge`, `tag`, `reset`, `clean`, `checkout --`, release ou deploy foi executado.
- **Estado dos artefatos históricos no início:**
  - `dist/release/subtitleme-chrome-v1.0.0.zip`: `1AD6F228390B3CE17E77A4A863BABD2655D281F9F4B3A7AEC01D58DDC9DC0F99` (**Intacto**)
  - `dist/release/subtitleme-stremio-v1.0.1.tar.gz`: `AE0C27694B609C9585266AF4A8F72F55A9E1412E78A58A1BE2C6061A08B40E5D` (**Intacto**)

---

## 3. AUD-29.3-01 — Validação de `segments` em `max-bridge.ts`

### Problema original
`isValidDiscoveredTrack` em `apps/chrome-extension/src/content/max-bridge.ts` validava o array `urls`, mas não validava `item.segments` antes de repassá-lo ao carregamento multi-período (SSAI). Uma mensagem malformada via `window.postMessage` poderia fornecer URLs não-HTTPS, tipos incorretos ou `offsetMs` não finito (`NaN`/`Infinity`).

### Correção implementada
Exportada `isValidDiscoveredMaxTrack` com constantes explícitas de proteção de memória e validação:
- `MAX_SEGMENTS_PER_TRACK = 40` (aplicado tanto a `urls` quanto a `segments`).
- `MAX_SEGMENT_OFFSET_MS = 86_400_000` (limite de sanidade de 24 horas).
- `MAX_SUBTITLE_URL_LENGTH = 4096` (via `isSafeHttpsUrl` em `ott-bridge-utils.ts`).

**Política explícita para `segments`:**
1. `segments === undefined` é permitido (fallback para `urls` com `offsetMs: 0`, preservando compatibilidade com fluxos de período único).
2. Quando presente, `segments` **deve** ser um array não vazio (`1 <= length <= 40`).
3. Cada item de `segments` **deve** ser um objeto plano (`isRecord`), com `url` validada por `isSafeHttpsUrl` (somente `https:`, comprimento `<= 4096`, rejeitando `http:`, `javascript:`, `file:`, `data:` e URLs malformadas) e `offsetMs` sendo `typeof === 'number'`, `Number.isFinite(offsetMs)` e `0 <= offsetMs <= MAX_SEGMENT_OFFSET_MS`.
4. Estruturas vazias (`segments: []`), `null`, tipos incorretos ou qualquer elemento inválido rejeitam todo o descritor da faixa.

A lógica de sincronização SSAI e deslocamento de cues não foi alterada.

---

## 4. AUD-29.3-02 — Ciclo de vida de sessão do Prime Video

### Problema original
Em `apps/chrome-extension/src/content/prime-video-main-observer.ts`, `state.lastPayload` permanecia em memória após o fechamento do player `#dv-web-player`, podendo reexpor faixas do título anterior caso o usuário abrisse outro conteúdo ou o bridge solicitasse `PRIME_REQUEST_CACHED_TRACKS` antes da nova resposta `PlaybackResources`.

### Correção implementada
1. **Monitoramento determinístico (`createPrimeSessionLifecycle`):** Exportado em `prime-video-main-observer.ts`, utiliza `MutationObserver` sobre `document.documentElement` observando a presença de `#dv-web-player`:
   - Quando `#dv-web-player` está presente e permanece no DOM (ex.: troca de episódio/reprodução ativa), **não** limpa a sessão ativa.
   - Quando `#dv-web-player` transita de presente para ausente (fechamento/destruição do player), limpa `state.lastPayload = null`, incrementa `sessionEpoch` e emite `{ source: 'subtitleme-prime-main', type: 'PRIME_SESSION_RESET' }` via `window.postMessage`.
2. **Invalidação de respostas assíncronas tardias:** Cada chamada assíncrona de `Response.prototype.{json,text}` e `XMLHttpRequest` captura o `epoch` no início; se `lifecycle.getEpoch() !== capturedEpoch` quando a resposta resolve, o payload obsoleto é descartado silenciosamente.
3. **Limpeza no isolated world (`prime-video-bridge.ts`):** Ao receber `PRIME_SESSION_RESET`, `PrimeVideoTrackBridge` limpa `trackMetaById`, `inflightTrackIds`, `currentTitleId`, remove `PRIME_NATIVE_ACTIVE_ATTR`, desativa o estilo de supressão nativa (`setNativeVisualSuppression(false)`) e notifica `onTracksDiscovered` com listas vazias.
4. **Higiene de página (`pagehide` / `pageshow`):** Em `pagehide`, encerra o `MutationObserver`, remove o listener `message` e limpa `lastPayload`; em `pageshow`, reativa o ciclo de vida sem duplicação.

---

## 5. AUD-29.3-03 — Ciclo de vida de `PerformanceObserver` (Netflix e Max)

### Problema original
Tanto `netflix-main-observer.ts` quanto `max-main-observer.ts` instanciavam `PerformanceObserver` e timers (`setInterval` no Max) sem desconexão explícita em `pagehide` nem reativação segura em `pageshow` (bfcache).

### Correção implementada
Criado `apps/chrome-extension/src/content/main-observer-lifecycle.ts` (`createManagedResourceObserver`):
- **`activate()` idempotente:** Registra listener `message` protegido, opcionalmente lê entradas existentes de `performance.getEntriesByType('resource')`, cria um único `PerformanceObserver({ type: 'resource', buffered: true })` e inicia o `setInterval` opcional. Chamadas repetidas enquanto ativo são no-op.
- **`cleanup()` idempotente:** Marca `active = false`, executa `perfObserver.disconnect()`, limpa o `intervalId` e remove o listener `message`. Qualquer callback disparado após `cleanup()` é ignorado pela guarda `if (!active || disposed) return`.
- **`pagehide` / `pageshow` (bfcache):** Desconecta em `pagehide` e reativa de forma limpa em `pageshow` (`event.persisted || !active`), evitando duplicação de observadores ou listeners.
- Integrado tanto em `netflix-main-observer.ts` quanto em `max-main-observer.ts`, preservando integralmente o uso exclusivo de `PerformanceObserver` (zero prototype wrapping no Netflix e no Max).

---

## 6. AUD-29.3-04 — Refatoração compartilhada mínima

### Escopo adotado
Criado `apps/chrome-extension/src/content/ott-bridge-utils.ts` contendo **apenas** quatro utilitários provadamente idênticos entre `netflix-bridge.ts`, `prime-video-bridge.ts` e `max-bridge.ts`:
- `isRecord(value)`
- `isSafeHttpsUrl(raw, maxLength = 4096)`
- `createFetchSubtitleText(maxBytes)` (sempre com `{ credentials: 'omit' }` e validação de status HTTP + limite de bytes)
- `setNativeCaptionSuppressionStyle(doc, styleId, cssRule, active)`

### O que foi intencionalmente mantido isolado
Cada plataforma preserva sua própria lógica de protocolo, cache, supressão específica de seletores CSS e parsing:
- **Netflix:** TimedText XML/TTML2, `netflix-bridge.ts`.
- **Prime Video:** `PlaybackResources` / `subtitleUrls` TTML2/VTT e `PRIME_SESSION_RESET`, `prime-video-bridge.ts`.
- **Max:** DASH `.mpd` multi-período (SSAI) com `segments` e offsets por período, `max-bridge.ts`.

---

## 7. AUD-29.3-05 — Auditoria do `manifest.json` (v1.0.0 vs. Working Tree)

> **Restrição respeitada:** `apps/chrome-extension/public/manifest.json` e `dist/release/subtitleme-chrome-v1.0.0.zip` **não foram modificados**.

### Comparação exata (`v1.0.0` ZIP vs. working tree atual)
A inspeção somente-leitura do `manifest.json` extraído de `dist/release/subtitleme-chrome-v1.0.0.zip` comparada ao `apps/chrome-extension/public/manifest.json` atual confirma que **existe apenas uma diferença**:

| Campo | `v1.0.0` (ZIP publicado/aprovado) | Working Tree atual (`sprint-29-4-hardening`) | Origem |
| :--- | :--- | :--- | :--- |
| `manifest_version` | `3` | `3` (idêntico) | Base |
| `version` | `"1.0.0"` | `"1.0.0"` (**ainda não incrementada**) | Base |
| `permissions` | `["storage", "activeTab", "scripting"]` | `["storage", "activeTab", "scripting"]` (idêntico) | Base |
| `host_permissions` | Ausente | Ausente (idêntico) | Base |
| `optional_host_permissions` | **Ausente** | `["*://*.netflix.com/*", "*://*.primevideo.com/*", "*://*.max.com/*", "*://*.hbomax.com/*"]` | Sprints 29.0, 29.1 e 29.2 (`ADR_001`) |
| `background`, `action`, `options_page`, `content_security_policy`, `icons` | Idênticos | Idênticos | Base |

### Motivo técnico da mudança
Conforme `docs/ADR_001_OTT_NATIVE_SUBTITLE_CAPTURE_POLICY.md`, os 4 padrões em `optional_host_permissions` viabilizam a injeção sob demanda (`opt-in` explícito do usuário) dos observadores read-only em `world: MAIN` (`netflix-main.js`, `prime-video-main.js`, `max-main.js`), mantendo `host_permissions` obrigatório vazio.

### Impacto em publicação futura na Chrome Web Store (CWS)
1. **Bump de versão obrigatório:** Antes de qualquer pacote de release futuro, `"version"` deverá ser incrementada (ex.: `2.0.0` ou `1.1.0`) — nunca reutilizar `1.0.0`.
2. **Revisão da CWS:** A introdução de `optional_host_permissions` e injeção `world: MAIN` via `chrome.scripting` pode acionar revisão manual estendida pela equipe da CWS; justificativa clara no painel (Single Purpose + opt-in explícito) será obrigatória.
3. **Política de Privacidade:** Antes de publicar, atualizar a Política de Privacidade hospedada e o formulário de transparência da CWS para documentar o acesso opcional aos 4 domínios OTT e o processamento 100% local de faixas de legenda.
4. **Conformidade não declarada:** Esta auditoria **não** declara conformidade automática com a Chrome Web Store; a aprovação depende de revisão do proprietário e submissão futura autorizada.

---

## 8. AUD-29.3-06 — Higiene de QA (`tests/e2e/qa-lab.mjs`)

### Problema original
`tests/e2e/qa-lab.mjs` gravava evidências diretamente em `docs/screenshots/qa-lab-evidence.png`, fazendo com que toda execução do E2E sujasse o `git status` com um binário rastreado modificado.

### Correção implementada
- Atualizado `tests/e2e/qa-lab.mjs` para gravar o screenshot de execução em `resolve(tmpdir(), 'subtitleme-qa-lab-evidence')` com nome único `qa-lab-evidence-${Date.now()}-${process.pid}.png`.
- Validado em execução real (`node tests/e2e/qa-lab.mjs` -> **PASS**): nenhuma escrita ocorre em `docs/screenshots/`.
- Nota: `docs/screenshots/qa-lab-evidence.png` já constava modificado no working tree antes da Sprint 29.4 (efeito da execução da Sprint 29.3) e foi preservado sem `git checkout --` para respeitar a proibição de operações destrutivas; poderá ser restaurado na consolidação da Sprint 29.5.

---

## 9. Arquivos criados e modificados na Sprint 29.4

### Criados
- `apps/chrome-extension/src/content/ott-bridge-utils.ts` — helpers compartilhados mínimos (AUD-29.3-04).
- `apps/chrome-extension/src/content/main-observer-lifecycle.ts` — gerenciador idempotente de `PerformanceObserver` + `pagehide`/`pageshow` (AUD-29.3-03).
- `tests/unit/sprint-29-4-hardening.test.ts` — 14 testes unitários cobrindo AUD-29.3-01, AUD-29.3-02, AUD-29.3-03 e AUD-29.3-04.
- `docs/SPRINT_29_4_HARDENING.md` — este relatório.

### Modificados
- `apps/chrome-extension/src/content/max-bridge.ts` — validação rigorosa de `segments` + uso de `ott-bridge-utils.ts` (AUD-29.3-01, AUD-29.3-04).
- `apps/chrome-extension/src/content/prime-video-main-observer.ts` — `createPrimeSessionLifecycle` (`MutationObserver` em `#dv-web-player`, `sessionEpoch`, `PRIME_SESSION_RESET`, `pagehide`/`pageshow`) (AUD-29.3-02).
- `apps/chrome-extension/src/content/prime-video-bridge.ts` — tratamento de `PRIME_SESSION_RESET` + uso de `ott-bridge-utils.ts` (AUD-29.3-02, AUD-29.3-04).
- `apps/chrome-extension/src/content/netflix-main-observer.ts` — integração com `createManagedResourceObserver` (AUD-29.3-03).
- `apps/chrome-extension/src/content/max-main-observer.ts` — integração com `createManagedResourceObserver` (AUD-29.3-03).
- `apps/chrome-extension/src/content/netflix-bridge.ts` — uso de `ott-bridge-utils.ts` (AUD-29.3-04).
- `tests/e2e/qa-lab.mjs` — diretório temporário para screenshots de QA (AUD-29.3-06).
- `docs/SPRINT_29_3_CURRENT_ARCHITECTURE_AUDIT.md` — nota de referência cruzada para as correções da Sprint 29.4 (preservando o histórico original).

---

## 10. Testes executados

| Etapa | Comando | Escopo |
| :--- | :--- | :--- |
| Typecheck | `corepack pnpm -r typecheck` | Todos os 9 pacotes do monorepo |
| Lint | `corepack pnpm lint` | ESLint em todo o repositório |
| Unitários & Integração | `corepack pnpm test` | Vitest (incluindo `tests/unit/sprint-29-4-hardening.test.ts`) |
| Build | `corepack pnpm -r build` | Todos os 9 pacotes + 5 builds Vite da extensão Chrome |
| E2E 1 | `node tests/e2e/qa-lab.mjs` | Laboratório QA + extensão + screenshot em `tmpdir` |
| E2E 2 | `node tests/e2e/qa-lab-shadow.mjs` | Shadow DOM (8 cenários) |
| E2E 3 | `node tests/e2e/qa-lab-iframes.mjs` | Same-origin iframes (9 cenários) |
| E2E 4 | `node tests/e2e/qa-lab-adapters.mjs` | Multi-player adapters (6 cenários) |
| E2E 5 | `node tests/e2e/chrome-extension.mjs` | Extensão Chrome real no Chromium |
| E2E 6 | `node tests/e2e/qa-lab-custom-renderer.mjs` | Custom caption renderer (5 cenários) |
| E2E 7 | `node tests/e2e/qa-lab-prime-video.mjs` | Piloto Prime Video (4 cenários) |

---

## 11. Resultados comparados à Sprint 29.3

| Métrica | Baseline Sprint 29.3 | Resultado Sprint 29.4 | Delta |
| :--- | :--- | :--- | :--- |
| `pnpm -r typecheck` | PASS (9/9) | **PASS (9/9)** | Estável |
| `pnpm lint` | PASS (0 erros) | **PASS (0 erros, 0 warnings)** | Estável |
| Vitest (arquivos) | 51 passed (51) | **52 passed (52)** | +1 arquivo |
| Vitest (testes) | 258 passed \| 1 skipped | **272 passed \| 1 skipped** | +14 testes |
| `pnpm -r build` | PASS (9/9) | **PASS (9/9)** | Estável |
| E2E suites | 7/7 PASS | **7/7 PASS** | Estável |
| `netflix-main.js` | Build OK | **7.68 kB (gzip 3.00 kB)** | OK |
| `prime-video-main.js` | Build OK | **5.23 kB (gzip 2.09 kB)** | OK |
| `max-main.js` | Build OK | **8.39 kB (gzip 3.47 kB)** | OK |

---

## 12. Segurança

- **Superfície `window.postMessage`:** Endurecida no Max com validação completa de `segments`, protocolos estritamente `https:`, limites de tamanho de URL (`4096` chars), quantidade de segmentos (`<= 40`) e offsets finitos (`[0, 86_400_000]`).
- **Isolamento de rede:** Todos os fetches de legendas nos três bridges utilizam `createFetchSubtitleText` com `{ credentials: 'omit' }` e limite rígido de 4 MB, sem envio de cookies, tokens ou telemetria.
- **Anti-tamper & compatibilidade:** Netflix e Max permanecem 100% livres de prototype wrapping (somente `PerformanceObserver`); Prime Video mantém escopo estrito a `PlaybackResources`/`StartSession`/`UpdateSession`, agora protegido contra respostas assíncronas tardias via `sessionEpoch`.
- **Permissões e Manifest:** Nenhuma permissão nova adicionada; `manifest.json` não foi alterado nesta sprint.

---

## 13. Integridade dos releases históricos

Verificação SHA-256 executada antes e depois de todas as alterações da Sprint 29.4:

- `dist/release/subtitleme-chrome-v1.0.0.zip`  
  `1AD6F228390B3CE17E77A4A863BABD2655D281F9F4B3A7AEC01D58DDC9DC0F99` (**Intacto**)
- `dist/release/subtitleme-stremio-v1.0.1.tar.gz`  
  `AE0C27694B609C9585266AF4A8F72F55A9E1412E78A58A1BE2C6061A08B40E5D` (**Intacto**)

---

## 14. Estado Git final

- **Branch atual:** `sprint-29-4-hardening`
- **HEAD:** `d3e62f2119472f526222be1e343a29f109b6df1b` (nenhum commit realizado)
- **Working tree:** Preserva integralmente todas as alterações das Sprints 28.4, 29.0, 29.1, 29.2, 29.3 e 29.4, além dos documentos históricos não rastreados pré-existentes.
- **Nenhum comando destrutivo ou de publicação executado.**

---

## 15. Riscos pendentes

1. **Validação manual pós-hardening nos 3 players reais (Netflix, Prime Video, Max):** Embora toda a lógica funcional tenha sido preservada e os 272 testes unitários + 7 suítes E2E tenham passado, recomenda-se um smoke test manual rápido em produção (fechar/abrir player no Prime Video, navegação com back/forward no Netflix e Max) antes de qualquer empacotamento de release.
2. **Working tree amplo não consolidado:** Alterações de múltiplas sprints (28.4 a 29.4) + artefatos de documentação pré-existentes seguem sem commit no working tree local, exigindo fatiamento disciplinado de commits na etapa de consolidação.
3. **Resíduo pré-existente em `docs/screenshots/qa-lab-evidence.png`:** Modificado antes da Sprint 29.4; deve ser revisado/restaurado explicitamente durante a consolidação local.
4. **Governança CWS (AUD-29.3-05):** Publicação futura exigirá bump de versão no `manifest.json`, atualização da Política de Privacidade e justificativa formal de `optional_host_permissions` + `world: MAIN`.
5. **Disney+ e Apple TV+:** Continuam explicitamente como **NOT TESTED**.

---

## 16. Recomendação para a consolidação (Sprint 29.5)

Recomenda-se executar a **Sprint 29.5 — Consolidação Local & Smoke Test** somente após aprovação explícita do proprietário, seguindo esta ordem:
1. Executar um smoke test manual curto (1 título + troca de episódio/fechamento de player) no Netflix, Prime Video e Max com o build atual (`apps/chrome-extension/dist`).
2. Restaurar `docs/screenshots/qa-lab-evidence.png` (se confirmado que não há atualização intencional da imagem).
3. Organizar commits locais atômicos e auditáveis na branch `sprint-29-4-hardening` (ou branch dedicada de consolidação):
   - Commit 1: Core & Dual Subtitle Experience (Sprint 28.4 + ADR-001).
   - Commit 2: Netflix Native Dual Subtitles (Sprint 29.0 + TTML parser).
   - Commit 3: Prime Video Native Dual Subtitles (Sprint 29.1 + QA Lab Prime).
   - Commit 4: Max Native Dual Subtitles (Sprint 29.2).
   - Commit 5: Hardening & Lifecycle (Sprint 29.4: `ott-bridge-utils.ts`, `main-observer-lifecycle.ts`, validação `segments`, ciclo de vida Prime, higiene `qa-lab.mjs` e testes).
   - Commit 6: Documentação de auditoria e matriz de compatibilidade (Sprints 29.3 e 29.4).
4. Somente após essa consolidação local validada (e se o proprietário decidir por uma nova versão pública), abrir uma sprint separada de preparação de release (bump de versão + Política de Privacidade + pacote CWS).
