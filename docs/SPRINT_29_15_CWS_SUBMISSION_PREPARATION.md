# SPRINT 29.15 — CHROME WEB STORE SUBMISSION PREPARATION

**Projeto:** SubtitleMe — Chrome Extension `2.0.0` (RC Local)  
**Data:** 2026-12-02  
**Estratégia Formal:** `ALTERNATIVE_A_SELECTED_BY_OWNER` (manter Netflix, Prime Video e Max)  
**Branch:** `sprint-29-7-1-security-hardening`  
**HEAD:** `ab894fe1cedb17ee9a0cf0e25795a6997506dc49`  
**RC ZIP (imutável):** `artifacts/chrome-web-store-v2.0.0/rc-package/subtitleme-chrome-v2.0.0.zip`  
**SHA-256 RC:** `692c0bbe4e52b9592e7726e871cfd16e7c8685999dceb588470e7392edd89c0b`  
**Veredito de Prontidão para Submissão Pública CWS:** **`NOT READY (BLOCKED)`** *(materiais locais de texto/justificativas/RC prontos; bloqueado por 3 screenshots OTT ausentes, política hospedada ainda na v1.0.0, avaliação jurídica pendente e autorizações explícitas pendentes)*

---

## 1. Fase 1 — Preservação e Estado Inicial

- **Branch confirmada:** `sprint-29-7-1-security-hardening`
- **HEAD confirmado:** `ab894fe1cedb17ee9a0cf0e25795a6997506dc49` (`0` commits criados; `main` intocada)
- **Tracked files modificados (`git diff --stat`):** `0` (nenhum código, `manifest.json`, permissão, versão ou arquivo rastreado alterado)
- **Integridade do RC ZIP e Releases Históricos (SHA-256 verificados):**

| Artefato | Status | SHA-256 Verificado |
| :--- | :--- | :--- |
| `artifacts/chrome-web-store-v2.0.0/rc-package/subtitleme-chrome-v2.0.0.zip` | **INTACTO (imutável)** | `692c0bbe4e52b9592e7726e871cfd16e7c8685999dceb588470e7392edd89c0b` |
| `dist/release/subtitleme-chrome-v1.0.0.zip` | **INTACTO (imutável)** | `1AD6F228390B3CE17E77A4A863BABD2655D281F9F4B3A7AEC01D58DDC9DC0F99` |
| `dist/release/subtitleme-stremio-v1.0.1.tar.gz` | **INTACTO (imutável)** | `AE0C27694B609C9585266AF4A8F72F55A9E1412E78A58A1BE2C6061A08B40E5D` |

---

## 2. Fase 2 — Auditoria e Busca de Screenshots (`5/8` Verificadas)

### 2.1 Caminhos Examinados para as 3 Capturas OTT Reais
Busca executada por nome (`*netflix*`, `*prime*`, `*max*`, `*05-*`, `*06-*`, `*07-*`, `*v2.0.0*`) e por imagens modificadas a partir de `2026-12-01` nos seguintes caminhos locais:

| Caminho Examinado | Existência | Resultado |
| :--- | :--- | :--- |
| `e:\SubtitleMe\SubtitleMe` (recursivo) | Existe | Encontradas apenas as 5 capturas v2.0.0 já existentes e as capturas históricas v1.0.0 (`artifacts/chrome-web-store/`). |
| `C:\Users\Marcus\Pictures` | Existe | Nenhuma captura OTT encontrada. |
| `C:\Users\Marcus\Pictures\Screenshots` | Não existe | — |
| `C:\Users\Marcus\Desktop` | Não existe | — |
| `C:\Users\Marcus\Downloads` | Existe | Apenas `05-opcoes-arquivos-locais-pt-br.png` (v1.0.0, `2026-11-27`) e imagens não relacionadas. |
| `C:\Users\Marcus\Documents` | Existe | Nenhuma captura OTT encontrada. |
| `C:\Users\Marcus\OneDrive` / `OneDrive\Pictures` / `OneDrive\Imagens` / `OneDrive\Desktop` | Existe | Nenhuma captura OTT encontrada. |
| `C:\Users\Marcus\Videos` | Existe | Nenhuma captura OTT encontrada. |

**Conclusão sobre as 3 capturas OTT (`05`, `06`, `07`):** **NÃO LOCALIZADAS** no ambiente local. Nenhuma imagem foi fabricada. É necessário que o proprietário forneça os arquivos ou informe o diretório exato onde foram salvos:
- `05-netflix-dual-subtitles-v2.0.0.png`
- `06-prime-video-dual-subtitles-v2.0.0.png`
- `07-max-dual-subtitles-v2.0.0.png`

### 2.2 Inventário e Hashes das 5 Capturas v2.0.0 Existentes (`artifacts/chrome-web-store-v2.0.0/`)

| # | Arquivo | Dimensões | Tamanho | SHA-256 | Conformidade CWS (`1280×800` / `640×400`) |
| :---: | :--- | :---: | :---: | :--- | :--- |
| 1 | `01-popup-en-v2.0.0.png` | `405×1171` | `99.881 B` | `e0818dc91fcb709d9b1a7f0f5e366fac7e2df2ccb1c7d79ebe9f56c7e6f0406f` | Evidência técnica de UI (fora da proporção `1280×800` do carrossel CWS; requer enquadramento `1280×800` se usada no carrossel) |
| 2 | `02-appearance-editor-en-v2.0.0.png` | `1280×800` | `149.888 B` | `7d860444a17e05ee809ade7d994c1f1f000c13a468516a536867020c47b54177` | **PASS (`1280×800`)** |
| 3 | `02-appearance-editor-en-full-v2.0.0.png` | `1265×1645` | `212.358 B` | `8c1a6985b1cbd553a3b1a3c9a0ada7c4025f4de7a3eddf74ff03263845311021` | Evidência completa de UI (fora da proporção `1280×800` do carrossel CWS) |
| 4 | `03-appearance-editor-ptbr-v2.0.0.png` | `1280×800` | `133.052 B` | `3ac98cddf694335f8bd3fc2fd74ceccc10efcae4c68e0254f4628ebf54f3e5b4` | **PASS (`1280×800`)** |
| 5 | `04-privacy-tab-ptbr-v2.0.0.png` | `1280×800` | `80.463 B` | `902cc8e3c08990164e850479e56050c4d0a12d0ff030c284539d2e976f099782` | **PASS (`1280×800`)** |
| 6 | `05-netflix-dual-subtitles-v2.0.0.png` | — | — | *AUSENTE* | **BLOCKED** (aguardando arquivo real do proprietário) |
| 7 | `06-prime-video-dual-subtitles-v2.0.0.png` | — | — | *AUSENTE* | **BLOCKED** (aguardando arquivo real do proprietário) |
| 8 | `07-max-dual-subtitles-v2.0.0.png` | — | — | *AUSENTE* | **BLOCKED** (aguardando arquivo real do proprietário) |

---

## 3. Fase 3 — Auditoria da Política de Privacidade e Preparação para Hospedagem

### 3.1 Consistência dos Artefatos Locais v2.0.0
- **`docs/CHROME_PRIVACY_POLICY.md` (68 linhas, `Last Updated: 2026-12-01`):** **PASS**. Cobre integralmente EN e pt-BR: zero telemetria/backend próprio, permissões opcionais (`optional_host_permissions`), execução opt-in em `MAIN` e `ISOLATED`, requisições HTTPS diretas às CDNs OTT com `credentials: 'omit'`, limites de tamanho (**2 MB** `.mpd` / **4 MB** legendas), retenção estrita em RAM volátil (LRU 24 entradas), persistência local (`chrome.storage.local` + `IndexedDB`) e revogação via botão **Disable/Desativar** ou `chrome://extensions`.
- **`apps/chrome-extension/src/i18n/en.ts` (linhas 307–321) e `apps/chrome-extension/src/i18n/pt-BR.ts` (linhas 309–323):** **PASS**. Alinhados com `docs/CHROME_PRIVACY_POLICY.md` em ambos os idiomas (zero promessa incorreta de ausência total de rede quando OTT opt-in está ativo).

### 3.2 Divergência Crítica Detectada na Versão de Hospedagem (`CWS-29.9-01`)
- **Arquivo atual no repositório:** `apps/landing-page/public/privacy-policy/index.html` ainda contém a versão **v1.0.0 (`2026-11-27`)**, que afirma *"SubtitleMe makes zero external network requests (`fetch`, `XMLHttpRequest`, ...)"* (linhas 266 e 333) e **não menciona** as integrações OTT opt-in nem `optional_host_permissions`.
- **URL pública prevista:** `https://marquinhus0.github.io/SubtitleMe/privacy-policy/` (via `.github/workflows/deploy-pages.yml`).
- **Conteúdo final preparado para hospedagem (sem alterar arquivos rastreados nem executar deploy):** gerado em `artifacts/chrome-web-store-v2.0.0/privacy-policy-v2.0.0-staging.html`, preservando o layout Modern Dark / WCAG 2.1 AA+ e espelhando 100% de `docs/CHROME_PRIVACY_POLICY.md` (`v2.0.0`, `2026-12-01`).
- **Status da URL pública:** **`BLOCKED`** — não foi feito deploy nem afirmação de atualização online. Exige autorização explícita para substituir `apps/landing-page/public/privacy-policy/index.html`, commitar, publicar no GitHub Pages e validar HTTP `200` com conteúdo `v2.0.0`.

---

## 4. Fase 4 — Revisão do Store Listing e Justificativas CWS

| Documento Revisado | Resultado | Pontos Verificados e Observações |
| :--- | :---: | :--- |
| `docs/STORE_LISTING.md` | **PASS** *(com ressalva de contato)* | Nome (`SubtitleMe`), tagline, descrições curtas dentro do limite (`125/132` chars EN; `104/132` chars pt-BR), descrições longas EN/pt-BR transparentes sobre permissões opcionais, `credentials: 'omit'` e limitações conhecidas. Não promete compatibilidade universal; marca **Disney+** e **Apple TV+** como `NOT TESTED`. *Ressalva:* definir e-mail/URL de suporte no painel da CWS (nenhum contato foi inventado). |
| `docs/CWS_PERMISSION_JUSTIFICATIONS.md` | **PASS** | Cobre Single Purpose, Limited Use, justificativas individuais (`storage`, `activeTab`, `scripting`, `optional_host_permissions`), transparência total sobre `world: "MAIN"`, **API privada Netflix** (`window.netflix.appContext`), **prototype wrapping read-only Prime Video** (`Response`/`XMLHttpRequest`), **`PerformanceObserver` + DASH Max**, fronteira Zero Trust `MAIN`→`ISOLATED`, consentimento e revogação. |
| `docs/STREAMING_PLATFORM_COMPATIBILITY_MATRIX.md` | **PASS (com texto histórico menor)** | Mantém Disney+ e Apple TV+ como `NOT TESTED` e não promete compatibilidade universal. *Observação documental menor:* a coluna "Próximo Passo" e o subtítulo "Sprint 29.3" (linhas 27–30, 35, 40) ainda trazem texto histórico anterior à Sprint 29.13.1 (não alterado nesta sprint por restrição de não modificar arquivos rastreados). |

---

## 5. Fase 5 — Escopo Organizado para Avaliação Jurídica Profissional

> **Regra obrigatória:** A decisão `ALTERNATIVE_A_SELECTED_BY_OWNER` é exclusivamente uma **decisão de produto**. **Nenhum** dos cinco itens abaixo está juridicamente aprovado.

| # | Tema Técnico Implementado | Evidência no Código | Questão Jurídica a Submeter a Advogado Especializado | Status Jurídico |
| :---: | :--- | :--- | :--- | :---: |
| 1 | **Uso de API privada Netflix** (`window.netflix.appContext...videoPlayer`, incl. `setTimedTextTrack`) | `netflix-main-observer.ts:331-351,410-458` | Enquadramento frente à Seção 4 dos Termos de Uso da Netflix (inserção de código/manipulação da interface) quando executado localmente por iniciativa do assinante. | **PENDENTE (NÃO APROVADO)** |
| 2 | **Instrumentação read-only de `Response` e `XMLHttpRequest` no Prime Video** | `prime-video-main-observer.ts:330-416` | Enquadramento frente às *Conditions of Use* da Amazon Prime Video (engenharia reversa/modificação do ambiente de reprodução) para leitura passiva de `subtitleUrls`. | **PENDENTE (NÃO APROVADO)** |
| 3 | **Observação de recursos DASH (`.mpd`) no Max / HBO Max** | `max-main-observer.ts:582-625` | Enquadramento frente aos Termos da Warner Bros. Discovery/Max para leitura de manifestos `.mpd` com `credentials: 'omit'` e exibição simultânea de duas faixas. | **PENDENTE (NÃO APROVADO)** |
| 4 | **Alterações visuais no player** (Shadow DOM overlay + ocultação CSS reversível de legendas nativas) | `netflix-adapter.ts`, `prime-video-adapter.ts`, `max-adapter.ts` | Se a ocultação CSS reversível das legendas nativas para renderização dupla local configura alteração vedada ou obra derivada sob os ToS / legislação aplicável. | **PENDENTE (NÃO APROVADO)** |
| 5 | **Interação com serviços autenticados** (execução em aba autenticada do assinante, sem tocar em DRM nem enviar cookies nos `fetch`) | `service-worker.ts`, `ott-bridge-utils.ts` | Responsabilidade do desenvolvedor em caso de notificação extrajudicial, DMCA ou pedido de remoção na Chrome Web Store por uma plataforma OTT. | **PENDENTE (NÃO APROVADO)** |

---

## 6. Fase 6 — Checklist Final Verificável de Submissão CWS

| # | Item de Submissão CWS | Evidência / Referência | Status |
| :---: | :--- | :--- | :---: |
| 1 | **Pacote RC e Hash SHA-256** | `artifacts/chrome-web-store-v2.0.0/rc-package/subtitleme-chrome-v2.0.0.zip` (`120.291 B`, `17` arquivos, `SHA-256: 692c0bbe4e52b9592e7726e871cfd16e7c8685999dceb588470e7392edd89c0b`, bit-for-bit reprodutível) | **PASS** |
| 2 | **Versão `2.0.0` consistente** | `manifest.json`, `package.json`, `apps/chrome-extension/package.json` e UI dinâmica (`chrome.runtime.getManifest().version`) | **PASS** |
| 3 | **Permissões MV3 (privilégio mínimo)** | `storage`, `activeTab`, `scripting`; `host_permissions` vazio; `optional_host_permissions` restrito aos 4 domínios OTT | **PASS** |
| 4 | **Justificativas das Permissões e `world: MAIN`** | `docs/CWS_PERMISSION_JUSTIFICATIONS.md` (Single Purpose, Limited Use, transparência Netflix/Prime/Max, fluxo opt-in/revogação) | **PASS** |
| 5 | **Política de Privacidade (Local + Traduções)** | `docs/CHROME_PRIVACY_POLICY.md`, `en.ts`, `pt-BR.ts` + HTML pronto em `artifacts/chrome-web-store-v2.0.0/privacy-policy-v2.0.0-staging.html` | **PASS** |
| 6 | **Política de Privacidade (URL Oficial Hospedada — `CWS-29.9-01`)** | `apps/landing-page/public/privacy-policy/index.html` ainda está na **v1.0.0 (`2026-11-27`)**; deploy não autorizado e verificação HTTP `200` v2.0.0 pendente | **BLOCKED** |
| 7 | **Store Listing (EN e pt-BR)** | `docs/STORE_LISTING.md` (limites de caracteres validados, transparência OTT, limitações explícitas; contato de suporte a informar no painel CWS) | **PASS** |
| 8 | **Oito Screenshots Verificadas (`8/8` — `CWS-29.9-03`)** | `5/8` presentes (`3` em `1280×800` + `2` evidências de UI); faltam as **3 capturas OTT reais** (`05`, `06`, `07`) não localizadas em disco | **BLOCKED** |
| 9 | **Evidências de Testes (Automatizados + Manuais)** | Sprint 29.12 (`289/290` Vitest, `7/7` E2E, `RELEASE_ZIP` E2E, smoke test) + Sprint 29.13.1 (`18/18` cenários OTT manuais PASS) | **PASS** |
| 10 | **Decisão Estratégica do Proprietário (`CWS-29.9-04`)** | `ALTERNATIVE_A_SELECTED_BY_OWNER` registrada em `docs/SPRINT_29_14_1_OWNER_DECISION.md` | **PASS** |
| 11 | **Avaliação Jurídica Profissional** | 5 pontos organizados na Seção 5 acima; nenhum item marcado como juridicamente aprovado | **PENDING** |
| 12 | **Autorizações Explícitas (Commit, Merge, Push, Deploy, Upload CWS, Visibilidade Pública)** | Nenhuma operação remota, commit, deploy ou publicação foi autorizada | **BLOCKED** |

**Resumo do Checklist:** `7 PASS` | `1 PENDING` | `4 BLOCKED` (de 12 itens).

---

## 7. Veredito de Prontidão e Próximas Ações Necessárias

- **Veredito Técnico Local (RC + Textos + Justificativas):** **`READY`** (RC `v2.0.0` íntegro, validado e documentado com transparência total sob `ALTERNATIVE_A_SELECTED_BY_OWNER`).
- **Veredito de Submissão Pública à Chrome Web Store:** **`NOT READY (BLOCKED)`**.

Para desbloquear a submissão pública, são necessárias as seguintes ações explícitas do proprietário:
1. **Fornecer as 3 screenshots OTT reais** (`05-netflix-dual-subtitles-v2.0.0.png`, `06-prime-video-dual-subtitles-v2.0.0.png`, `07-max-dual-subtitles-v2.0.0.png`) ou informar o caminho exato onde foram salvas.
2. **Autorizar a atualização e deploy da Política de Privacidade v2.0.0** (aplicando `privacy-policy-v2.0.0-staging.html` em `apps/landing-page/public/privacy-policy/index.html`, commit/push e verificação online HTTP `200`).
3. **Conduzir a avaliação jurídica externa** sobre os 5 pontos da Seção 5 (ou registrar formalmente a decisão de prosseguir após o parecer).
4. **Confirmar dados de suporte** (e-mail/URL de suporte para o painel da CWS) e conceder **autorização explícita** antes de qualquer commit, merge, push, tag, release, deploy ou upload à Chrome Web Store.
