# SPRINT 29.12 — RELEASE PACKAGING & FINAL VERIFICATION (v2.0.0 RC)

**Projeto:** SubtitleMe — Chrome Extension `2.0.0` (Release Candidate Local)  
**Data:** 2026-12-01  
**Branch:** `sprint-29-7-1-security-hardening`  
**HEAD:** `ab894fe1cedb17ee9a0cf0e25795a6997506dc49`  
**Veredito Técnico do Pacote Local:** **`RC TECHNICALLY VERIFIED`**  
**Veredito para Submissão Pública na Chrome Web Store:** **`NOT READY` (aguardando 3 pendências externas não-técnicas: `CWS-29.9-01`, `CWS-29.9-03`, `CWS-29.9-04`)**

---

## 1. Resumo Executivo

O Release Candidate local **`subtitleme-chrome-v2.0.0.zip`** foi gerado em diretório dedicado (`artifacts/chrome-web-store-v2.0.0/rc-package/`), auditado integralmente em conteúdo, segurança e reprodutibilidade (**idêntico bit a bit** em segunda geração independente), e validado ponta a ponta em Chromium real (incluindo carregamento direto do ZIP extraído via `RELEASE_ZIP`, testes de persistência, EN/pt-BR, Editor de Aparência, importação SRT/VTT e zero erros de console).

- **Nenhuma operação de publicação, commit, push, merge, tag, release GitHub ou deploy foi executada.**
- **Os dois artefatos históricos (`v1.0.0.zip` e `v1.0.1.tar.gz`) permanecem intactos com seus SHA-256 originais.**

---

## 2. Branch e HEAD

- **Branch atual:** `sprint-29-7-1-security-hardening`
- **HEAD:** `ab894fe1cedb17ee9a0cf0e25795a6997506dc49`
- **Histórico local:** **19 commits locais** desde `d3e62f2119472f526222be1e343a29f109b6df1b` (`0` atrás / `26` à frente de `main`; `main` intocada).

---

## 3. Estado Git Completo

- **Arquivos modificados (`M`):** **0**
- **Arquivos não rastreados (`??`) preservados fora de commits:**
  - Artefato RC local criado nesta sprint: `artifacts/chrome-web-store-v2.0.0/rc-package/subtitleme-chrome-v2.0.0.zip`
  - Relatórios não commitados das Sprints 29.5B, 29.9, 29.10 e 29.12: `docs/SPRINT_29_5B_LOCAL_CONSOLIDATION.md`, `docs/SPRINT_29_9_CHROME_WEB_STORE_COMPLIANCE_AUDIT.md`, `docs/SPRINT_29_10_OTT_COMPLIANCE_ASSESSMENT.md`, `docs/SPRINT_29_12_RELEASE_PACKAGING_FINAL_VERIFICATION.md`
  - 11 PNGs históricos em `artifacts/chrome-web-store/` (intactos)
  - 38 relatórios históricos pré-Sprint 28 (`docs/SPRINT_17_*` a `docs/SPRINT_27_*`, intactos)

---

## 4. Consistência de Versão (`2.0.0`)

| Artefato / Ponto | Valor Verificado | Status |
| :--- | :--- | :--- |
| `package.json` (raiz) | `2.0.0` | **PASS** |
| `apps/chrome-extension/package.json` | `2.0.0` | **PASS** |
| `apps/chrome-extension/public/manifest.json` | `2.0.0` (`manifest_version: 3`) | **PASS** |
| `apps/chrome-extension/dist/manifest.json` | `2.0.0` (`manifest_version: 3`) | **PASS** |
| `manifest.json` extraído do ZIP RC | `2.0.0` (`manifest_version: 3`) | **PASS** |
| UI (`options/App.vue` via `chrome.runtime.getManifest().version`) | `Version 2.0.0` (EN) / `Versão 2.0.0` (pt-BR) | **PASS** |
| Permissões obrigatórias | `["storage", "activeTab", "scripting"]` | **PASS** |
| `optional_host_permissions` | `["*://*.netflix.com/*", "*://*.primevideo.com/*", "*://*.max.com/*", "*://*.hbomax.com/*"]` | **PASS** |

---

## 5. Procedimento de Empacotamento

- **Função oficial utilizada:** `packageChromeRelease` de `scripts/package-release.mjs` (mesmo empacotador determinístico validado em `tests/unit/chrome-release-packaging.test.ts`).
- **Destino local isolado:** `artifacts/chrome-web-store-v2.0.0/rc-package/subtitleme-chrome-v2.0.0.zip`.
- **Reprodutibilidade:** Executada uma segunda geração independente em diretório temporário (`os.tmpdir()`); ambos os ZIPs produziram **exatamente o mesmo SHA-256** (`692c0bbe4e52b9592e7726e871cfd16e7c8685999dceb588470e7392edd89c0b`) e comparação `Buffer.equals === true` (**bit-for-bit identical**).

---

## 6. Conteúdo Integral do ZIP (`17` arquivos)

| # | Caminho no ZIP | Tamanho (bytes) | SHA-256 (prefixo 16 hex) | Paridade `dist/` |
| :---: | :--- | ---: | :--- | :---: |
| 1 | `assets/global-BtUXQTRC.js` | 162.629 | `6193cf1d8570efa8` | OK |
| 2 | `assets/global-C-yA4jdl.css` | 24.166 | `2edecb6f116b0def` | OK |
| 3 | `assets/options-CAaPHLgz.js` | 45.267 | `875cab363cea07e5` | OK |
| 4 | `assets/popup-BxQw9t2a.js` | 26.713 | `d3fbd9309145e2ad` | OK |
| 5 | `assets/src-C4PlyBR5.js` | 16.827 | `5e37a4263b30178c` | OK |
| 6 | `background/service-worker.js` | 4.428 | `2fc38e0837778977` | OK |
| 7 | `content/index.js` | 93.524 | `ea922e8d77cd0834` | OK |
| 8 | `content/max-main.js` | 10.050 | `28dd030fc02b67cd` | OK |
| 9 | `content/netflix-main.js` | 7.684 | `7d2334e210cbb144` | OK |
| 10 | `content/prime-video-main.js` | 5.237 | `8806342370c654e5` | OK |
| 11 | `icons/icon128.png` | 1.547 | `1545c1f17394cd9c` | OK |
| 12 | `icons/icon16.png` | 262 | `82fcaafa3409a350` | OK |
| 13 | `icons/icon32.png` | 364 | `6fb033e360cfc9ef` | OK |
| 14 | `icons/icon48.png` | 530 | `b7d7744254a92182` | OK |
| 15 | `manifest.json` | 1.098 | `0887e398508ee5e9` | OK |
| 16 | `options/index.html` | 594 | `0ad69ce0b6f17968` | OK |
| 17 | `popup/index.html` | 579 | `c5121a5a7846b641` | OK |

---

## 7. Auditoria de Segurança do Pacote

- `manifest.json` na raiz do ZIP: **PASS**.
- Paridade byte a byte entre os 17 arquivos extraídos e `apps/chrome-extension/dist/`: **PASS (17/17)**.
- Ausência de dependências de desenvolvimento (`node_modules`), testes (`.test.`/`.spec.`), source maps (`.map`), relatórios (`SPRINT_*`), screenshots, `.env`, credenciais/chaves privadas e caminhos absolutos da máquina local (`E:\SubtitleMe`, `C:\Users\Marcus`): **PASS (0 achados)**.

---

## 8. Metadados do Artefato RC

- **Arquivo:** `artifacts/chrome-web-store-v2.0.0/rc-package/subtitleme-chrome-v2.0.0.zip`
- **Versão:** `2.0.0` (RC local)
- **Data:** `2026-12-01`
- **Tamanho:** `120.291 bytes`
- **SHA-256:** `692c0bbe4e52b9592e7726e871cfd16e7c8685999dceb588470e7392edd89c0b`
- **Reprodutibilidade:** Confirmada bit a bit (`bitForBitIdentical: true`).

---

## 9. Resultado dos Testes Automatizados (vs. Baseline)

| Etapa | Baseline | Sprint 29.12 | Status |
| :--- | :--- | :--- | :--- |
| `corepack pnpm -r typecheck` | PASS (9/9) | **PASS (9/9)** | Idêntico |
| `corepack pnpm lint` | PASS (0 erros) | **PASS (0 erros, 0 warnings)** | Idêntico |
| `corepack pnpm test` (Vitest) | 54 arquivos · 289 passed \| 1 skipped | **54 arquivos · 289 passed \| 1 skipped \| 0 failed** | Idêntico |
| `corepack pnpm -r build` | PASS (9/9 + 5 Vite) | **PASS (9/9 + 5 Vite)** | Idêntico |
| 7 suítes E2E padrão | 7/7 PASS | **7/7 PASS** | Idêntico |
| `RELEASE_ZIP` E2E (`chrome-extension.mjs` carregando o ZIP RC) | — | **PASS** (`mount=30ms`, `srtImport=99ms`, `fiveVideos=232ms`, `pageErrors=0`) | Novo PASS |

---

## 10. Resultado do Smoke Test (ZIP RC Extraído)

### Validado em Chromium Real (ZIP extraído carregado em modo desenvolvedor)
- Inicialização da extensão + service worker ativo: **PASS** (`extId: mjnmnhecphpppeamliecnoknkgfanlgh`)
- Popup principal: **PASS**
- Página de opções + exibição dinâmica de versão: **PASS** (`Version 2.0.0` em EN e `Versão 2.0.0` em pt-BR)
- Appearance Editor + aplicação de preset (*Alto Contraste*) + troca de idioma EN → pt-BR: **PASS**
- Persistência após reload completo da página de opções: **PASS** (`persistedHighContrast: true`)
- Permissões opcionais na instalação limpa: **PASS** (`initialGrantedOrigins: []` — zero origens OTT concedidas sem opt-in)
- Importação SRT/VTT e funcionamento básico de duas legendas (via `RELEASE_ZIP` E2E sobre o mesmo ZIP RC): **PASS**
- Erros de console e de página: **0** (`consoleErrors: []`, `pageErrors: []`)

### Sessões Autenticadas OTT (Fase 6 — Honestidade Técnica)
- **Netflix (sessão autenticada com ZIP RC):** **NÃO TESTADO** nesta sprint *(requer conta real do proprietário; não simulado)*.
- **Prime Video (sessão autenticada com ZIP RC):** **NÃO TESTADO** nesta sprint *(requer conta real do proprietário; não simulado)*.
- **Max / HBO Max (sessão autenticada com ZIP RC):** **NÃO TESTADO** nesta sprint *(requer conta real do proprietário; não simulado)*.
- **Ativação e revogação manual de permissões OTT no Chrome Stable do proprietário:** **NÃO TESTADO** nesta sprint.

---

## 11. Integridade dos Artefatos Históricos (SHA-256)

- `dist/release/subtitleme-chrome-v1.0.0.zip`:  
  `1AD6F228390B3CE17E77A4A863BABD2655D281F9F4B3A7AEC01D58DDC9DC0F99` (**Intacto**)
- `dist/release/subtitleme-stremio-v1.0.1.tar.gz`:  
  `AE0C27694B609C9585266AF4A8F72F55A9E1412E78A58A1BE2C6061A08B40E5D` (**Intacto**)

---

## 12. Pendências Externas para Publicação na Chrome Web Store

1. **`CWS-29.9-01` — Política de Privacidade hospedada:** **PENDENTE** — `docs/CHROME_PRIVACY_POLICY.md` está atualizado localmente, mas a página publicada na URL oficial ainda precisa de deploy após autorização.
2. **`CWS-29.9-03` — Screenshots OTT reais:** **PENDENTE** — faltam capturas reais em contas autenticadas para Netflix, Prime Video e Max (`05-*`, `06-*`, `07-*` em `artifacts/chrome-web-store-v2.0.0/`).
3. **`CWS-29.9-04` — Avaliação jurídica e termos das plataformas:** **PENDENTE** — avaliação de risco contratual/política sobre `world: MAIN`, `window.netflix.appContext` e prototype wrapping no Prime Video.

---

## 13. Riscos Residuais

- Possível questionamento da revisão manual da CWS sobre prototype wrapping no Prime Video (contingência arquitetural pronta para isolamento/remoção seletiva sem quebrar o restante da extensão).
- Dependência de estruturas internas dos players OTT (Netflix, Prime Video, Max), sujeitas a mudanças futuras pelas plataformas.
- Disney+ e Apple TV+ permanecem explicitamente como `NOT TESTED`.

---

## 14. Veredito Final

- **Prontidão Técnica do Pacote RC Local:** **`RC TECHNICALLY VERIFIED`** — `subtitleme-chrome-v2.0.0.zip` (`120.291 bytes`, reprodutível bit a bit, 0 achados de segurança, 289/290 Vitest, 7/7 E2E + `RELEASE_ZIP` E2E + smoke test do ZIP extraído em PASS).
- **Prontidão para Submissão Pública na Chrome Web Store:** **`NOT READY`** — bloqueado exclusivamente pelas 3 pendências externas (`CWS-29.9-01` deploy da política de privacidade, `CWS-29.9-03` 3 screenshots OTT reais e `CWS-29.9-04` avaliação jurídica/de política) + smoke test manual opcional do ZIP RC nas 3 contas OTT pelo proprietário.
