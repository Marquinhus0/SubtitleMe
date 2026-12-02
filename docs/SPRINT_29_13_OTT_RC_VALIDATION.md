# SPRINT 29.13 — OTT RC VALIDATION & STORE SUBMISSION READINESS

**Projeto:** SubtitleMe — Chrome Extension `2.0.0` (Release Candidate Local)  
**Data:** 2026-12-01 *(atualizado na Sprint 29.13.1 com registro de validação manual do proprietário)*  
**Branch:** `sprint-29-7-1-security-hardening`  
**HEAD:** `ab894fe1cedb17ee9a0cf0e25795a6997506dc49` (19 commits locais preservados; `main` intocada)  
**Veredito Técnico do RC:** **`READY WITH DISCLOSED RISKS`** *(18/18 cenários manuais OTT executados e aprovados pelo proprietário sobre o ZIP RC `v2.0.0`, além de 289/290 Vitest e 7/7 E2E + `RELEASE_ZIP` E2E)*  
**Veredito para Submissão Pública na Chrome Web Store:** **`NOT READY`** *(aguardando localização/verificação das 3 screenshots OTT `05/06/07`, deploy da Política de Privacidade hospedada `CWS-29.9-01` e decisão/avaliação jurídica `CWS-29.9-04`).*

---

## 1. Resumo Executivo

- **Integridade do RC confirmada (Fase 1):** O pacote `artifacts/chrome-web-store-v2.0.0/rc-package/subtitleme-chrome-v2.0.0.zip` permanece **imutável**, com exatamente **17 arquivos**, `manifest_version: 3`, `version: "2.0.0"`, `120.291 bytes` e SHA-256 idêntico ao validado na Sprint 29.12.
- **Validação manual OTT concluída pelo proprietário (Sprint 29.13.1):** **18/18 cenários PASS** em sessões autenticadas reais com o ZIP RC `v2.0.0` instalado em perfil de teste do Chrome Stable (`Netflix 6/6 PASS`, `Prime Video 6/6 PASS`, `Max 6/6 PASS`), incluindo concessão explícita de permissões opcionais, ativação de duas legendas simultâneas, sincronização, troca de episódio/conteúdo, ausência de faixas obsoletas, conteúdo com anúncios e revogação de permissões.
- **Evidências visuais OTT (`05/06/07`):** Os 3 arquivos de imagem capturados pelo proprietário ainda **não foram localizados** no workspace (`E:\SubtitleMe`) nem nas pastas padrão do Windows (`Pictures\Screenshots`, `Desktop`, `Downloads`, `OneDrive`). Conforme a regra de honestidade, nenhuma imagem foi fabricada e o checklist permanece em **5/8 screenshots verificadas** até o proprietário informar o caminho ou anexar as 3 imagens para inspeção de PII, cópia e registro de SHA-256.
- **Restrições respeitadas:** Nenhum código ou Manifest foi modificado; o ZIP RC não foi reconstruído; nenhum commit, push, merge, tag, release, deploy ou upload CWS foi executado.

---

## 2. Identificação Exata do ZIP Validado e SHA-256

| Propriedade | Valor Confirmado |
| :--- | :--- |
| **Caminho** | `artifacts/chrome-web-store-v2.0.0/rc-package/subtitleme-chrome-v2.0.0.zip` |
| **Versão no Manifest** | `2.0.0` (`manifest_version: 3`) |
| **Tamanho** | `120.291 bytes` |
| **Total de arquivos** | `17` |
| **SHA-256 (preservado)** | `692c0bbe4e52b9592e7726e871cfd16e7c8685999dceb588470e7392edd89c0b` (**EXACT MATCH**) |
| **Permissões obrigatórias** | `["storage", "activeTab", "scripting"]` |
| **`optional_host_permissions`** | `["*://*.netflix.com/*", "*://*.primevideo.com/*", "*://*.max.com/*", "*://*.hbomax.com/*"]` |

**Releases históricos preservados (SHA-256 verificados):**
- `dist/release/subtitleme-chrome-v1.0.0.zip`: `1AD6F228390B3CE17E77A4A863BABD2655D281F9F4B3A7AEC01D58DDC9DC0F99` (**Intacto**)
- `dist/release/subtitleme-stremio-v1.0.1.tar.gz`: `AE0C27694B609C9585266AF4A8F72F55A9E1412E78A58A1BE2C6061A08B40E5D` (**Intacto**)

---

## 3. Ambiente de Teste

| Campo | Registro |
| :--- | :--- |
| **Sistema Operacional** | `Microsoft Windows NT 10.0.26300.0` (Windows 11 X64) |
| **Chrome Stable** | `158.0.8127.88` |
| **Executor dos cenários OTT autenticados** | **Proprietário (execução manual em sessões reais)** |
| **Data do registro** | `2026-12-01` |
| **Pacote testado** | `subtitleme-chrome-v2.0.0.zip` (SHA-256 `692c0bbe...9c0b`) |
| **Estado inicial de permissões opcionais** | `[]` (zero origens OTT concedidas na instalação limpa) |

---

## 4. Resultado Individual por Plataforma (18/18 PASS — Executado pelo Proprietário)

### 4.1 Netflix (`netflix.com/watch`) — **6/6 PASS**
| # | Cenário | Status | Executor |
| :---: | :--- | :--- | :--- |
| 1 | Instalar o ZIP RC 2.0.0 em perfil de teste | **PASS** | Proprietário (manual) |
| 2 | Conceder permissão opcional (`*://*.netflix.com/*`) | **PASS** | Proprietário (manual) |
| 3 | Ativar duas legendas simultâneas | **PASS** | Proprietário (manual) |
| 4 | Testar sincronização e troca de episódio | **PASS** | Proprietário (manual) |
| 5 | Revogar permissão e verificar comportamento | **PASS** | Proprietário (manual) |
| 6 | Capturar screenshot real sem dados pessoais | **PASS** *(arquivo aguardando localização/cópia)* | Proprietário (manual) |

### 4.2 Prime Video (`primevideo.com`) — **6/6 PASS**
| # | Cenário | Status | Executor |
| :---: | :--- | :--- | :--- |
| 7 | Conceder permissão opcional (`*://*.primevideo.com/*`) | **PASS** | Proprietário (manual) |
| 8 | Ativar duas legendas simultâneas | **PASS** | Proprietário (manual) |
| 9 | Testar sincronização e troca de conteúdo | **PASS** | Proprietário (manual) |
| 10 | Verificar ausência de tracks obsoletas | **PASS** | Proprietário (manual) |
| 11 | Revogar permissão e verificar comportamento | **PASS** | Proprietário (manual) |
| 12 | Capturar screenshot real sem dados pessoais | **PASS** *(arquivo aguardando localização/cópia)* | Proprietário (manual) |

### 4.3 Max / HBO Max (`max.com` / `hbomax.com`) — **6/6 PASS**
| # | Cenário | Status | Executor |
| :---: | :--- | :--- | :--- |
| 13 | Conceder permissão opcional (`*://*.max.com/*`, `*://*.hbomax.com/*`) | **PASS** | Proprietário (manual) |
| 14 | Ativar duas legendas simultâneas | **PASS** | Proprietário (manual) |
| 15 | Testar sincronização e troca de conteúdo | **PASS** | Proprietário (manual) |
| 16 | Validar conteúdo com anúncios (SSAI), se disponível | **PASS** | Proprietário (manual) |
| 17 | Revogar permissão e verificar comportamento | **PASS** | Proprietário (manual) |
| 18 | Capturar screenshot real sem dados pessoais | **PASS** *(arquivo aguardando localização/cópia)* | Proprietário (manual) |

---

## 5. Screenshots Reais (`artifacts/chrome-web-store-v2.0.0/`)

| Arquivo Esperado | Status | SHA-256 |
| :--- | :--- | :--- |
| `01-popup-en-v2.0.0.png` a `04-privacy-tab-ptbr-v2.0.0.png` (5 arquivos) | **VERIFICADOS (5/8)** | Gerados na Sprint 29.11 |
| `05-netflix-dual-subtitles-v2.0.0.png` | **PENDENTE (arquivo não localizado no disco)** | — |
| `06-prime-video-dual-subtitles-v2.0.0.png` | **PENDENTE (arquivo não localizado no disco)** | — |
| `07-max-dual-subtitles-v2.0.0.png` | **PENDENTE (arquivo não localizado no disco)** | — |

---

## 6. Testes de Permissões e Auditoria de Privacidade

- **Instalação limpa sem origens OTT (`[]`):** **PASS** (verificado no ZIP RC extraído).
- **Concessão individual, operação e revogação individual (Netflix, Prime Video, Max):** **PASS** (executado manualmente pelo proprietário).
- **Ausência de telemetria, analytics e servidores SubtitleMe:** **PASS**.
- **Coerência com `docs/CHROME_PRIVACY_POLICY.md`:** **PASS (local)** / **PENDENTE (deploy da URL hospedada)**.

---

## 7. Checklist Chrome Web Store

| Item | Status | Observação |
| :--- | :--- | :--- |
| Nome, descrição, Single Purpose, Limited Use, Justificativas de permissões | **PRONTO (local)** | `STORE_LISTING.md` e `CWS_PERMISSION_JUSTIFICATIONS.md` |
| Validação funcional OTT 18/18 sobre o ZIP RC `v2.0.0` | **PASS (18/18)** | Executado pelo proprietário |
| Capturas de tela da loja | **PARCIAL (5/8)** | Faltam localizar, inspecionar e copiar as 3 capturas OTT (`05`, `06`, `07`) |
| Política de Privacidade na URL oficial hospedada (`CWS-29.9-01`) | **PENDENTE** | Deploy não autorizado nesta sprint |
| Avaliação jurídica e decisão formal sobre termos OTT (`CWS-29.9-04`) | **PENDENTE** | Aguardando decisão do proprietário |

---

## 8. Matriz de Riscos (Mantida da Sprint 29.10)

| Risco | Plataforma | Impacto | Probabilidade | Mitigação Atual | Responsável |
| :--- | :--- | :--- | :--- | :--- | :--- |
| API privada `window.netflix.appContext` (`setTimedTextTrack`) | Netflix | Alto | Média-Alta | Zero prototype wrapping; opt-in; fallback `.srt`/`.vtt` | Proprietário |
| Prototype wrapping somente-leitura (`Response`/`XMLHttpRequest`) | Prime Video | Alto | Média | Filtro por URL de playback, `sessionEpoch`, módulo isolável | Proprietário |
| Estrutura DASH `.mpd` + `credentials: 'omit'` | Max / HBO Max | Médio | Média | `PerformanceObserver` puro, limite 2 MB streaming, SSAI | Proprietário |
| Execução em `world: MAIN` | Todas OTT | Médio | Alta | Opt-in revogável, Zero Trust `postMessage`, zero `chrome.*` | Proprietário |
| Termos de Uso das plataformas OTT | Netflix, Prime, Max | Alto | Unknown | Zero DRM bypass, 100% client-side, sem redistribuição | Proprietário / Jurídico |

---

## 9. Pendências Externas Restantes e Veredito Final

**Pendências externas (NÃO marcadas como concluídas):**
1. Localizar/inspecionar/copiar as 3 screenshots OTT reais (`05`, `06`, `07`) para `artifacts/chrome-web-store-v2.0.0/`.
2. Deploy da Política de Privacidade atualizada na URL oficial hospedada (`CWS-29.9-01`).
3. Avaliação jurídica e decisão formal do proprietário sobre os riscos e termos das plataformas OTT (`CWS-29.9-04`).

**Veredito Final:**
- **Validação Técnica do RC `v2.0.0`:** **`READY WITH DISCLOSED RISKS`** (18/18 cenários manuais OTT PASS pelo proprietário + 289/290 Vitest + 7/7 E2E + `RELEASE_ZIP` E2E PASS + ZIP RC íntegro).
- **Submissão Pública na Chrome Web Store:** **`NOT READY`** até concluir as 3 pendências externas listadas acima.
