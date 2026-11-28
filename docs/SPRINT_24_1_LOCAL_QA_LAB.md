# SubtitleMe — Sprint 24.1: Local QA Lab (Multi-language Native Subtitle Testing)

> **Status final:** **CONCLUÍDA** (atualizada na Sprint 24.1.1 com a consolidação dos resultados manuais)  
> **Produto alvo de teste:** SubtitleMe Chrome Extension `v1.0.0` (aprovada na CWS / restrita a testers)  
> **Escopo:** Ambiente local isolado de QA para validação de 3 faixas nativas WebVTT (`pt-BR`, `en`, `es`) em `<video>` HTML5  
> **Integridade:** Nenhuma alteração em `apps/chrome-extension/`, `apps/stremio-addon/`, `packages/`, `manifest.json`, permissões ou pacotes de release

---

## Resumo Executivo

O **SubtitleMe Local QA Lab** foi implementado em `tools/qa-lab/` com um vídeo HTML5 local de 25 segundos (`qa-sample-25s.webm`) e três faixas WebVTT nativas (`pt-BR`, `en`, `es`).

- **Validação automatizada (`node tests/e2e/qa-lab.mjs`):** **PASS** — ambiente local, carregamento das 3 faixas reais (`6` cues cada) em `video.textTracks`, seleção individual, painel de diagnóstico e integração local com o bundle `content/index.js` aprovados com `0` erros de console/página.
- **Validação manual (Chrome Stable + Chrome Web Store):** **PASS (7/7 cenários)** — executada manualmente pelo proprietário no **Chrome Stable** utilizando a versão **`v1.0.0` instalada diretamente pela Chrome Web Store**, confirmando detecção do vídeo, detecção das três faixas, exibição bilíngue simultânea nos três pares (`en+pt-BR`, `pt-BR+es`, `en+es`), sincronização e persistência/aparência.

---

## 1. Objetivo e Auditoria Inicial (Fase 1)

### Auditoria do repositório antes da implementação
- **Fixtures existentes:** `tests/fixtures/html5-player.html` e `tests/fixtures/sample-video.webm` (`8 KB`, ~3 segundos, 2 faixas `en` e `pt-BR` via `Blob` inline) — mantidos intactos para não afetar a suíte E2E existente (`tests/e2e/chrome-extension.mjs`).
- **Infraestrutura reutilizada:** `resolveChromeExecutable()` exportado em `tests/e2e/chrome-extension.mjs` e `playwright-core` já instalado no monorepo.
- **Como a extensão lê faixas nativas:** `NativeSubtitleObserver` (`apps/chrome-extension/src/content/subtitle-observer.ts`) observa `video.textTracks` (`subtitles`/`captions`), alterna faixas `disabled` → `hidden` para o Chromium popular `track.cues`, e escuta `addtrack`, `removetrack`, `change` e `cuechange`.

### Decisões de arquitetura
- Isolar completamente o laboratório em `tools/qa-lab/` (fora de `apps/*` e `packages/*`, sem alterar `pnpm-workspace.yaml` nem `package.json`).
- Gerar um vídeo WebM local real de **25 segundos** (`960×540`, VP8, keyframes a cada 1s, timecode visual embutido) via FFmpeg (`tools/qa-lab/public/media/qa-sample-25s.webm`, `506 KB`), eliminando qualquer dependência externa.

---

## 2. Arquitetura do Ambiente

```text
tools/qa-lab/
  server.mjs                        # Servidor HTTP local 127.0.0.1:4173 com suporte a HTTP Range (206) e text/vtt
  public/
    index.html                      # SubtitleMe Local QA Lab (player HTML5 + controles + painel de diagnóstico)
    media/qa-sample-25s.webm        # Vídeo local VP8 960x540 (25.0s, 506 KB, timecode embutido)
    subtitles/pt-BR.vtt             # 6 cues reais em Português do Brasil (00:00:00.500 → 00:00:24.500)
    subtitles/en.vtt                # 6 cues reais em Inglês (00:00:00.500 → 00:00:24.500)
    subtitles/es.vtt                # 6 cues reais em Espanhol (00:00:00.500 → 00:00:24.500)

tests/e2e/
  qa-lab.mjs                        # Suíte Playwright automatizada (ambiente QA Lab + integração local)
```

---

## 3. Como Iniciar e Testar Localmente

### Iniciar o servidor local do QA Lab
```bash
node tools/qa-lab/server.mjs
```
- URL local padrão: `http://127.0.0.1:4173/` (porta customizável via `QA_LAB_PORT=4174`).

### Carregar a extensão Chrome para testes manuais
- **Via Chrome Web Store (testers):** instale a versão `1.0.0` diretamente pelo link de testers no Chrome Stable, abra `http://127.0.0.1:4173/`, clique no ícone do **SubtitleMe** na barra do navegador e ative a extensão.
- **Via build local (desenvolvimento, sem alterar o pacote CWS):** abra `chrome://extensions`, ative *Modo do desenvolvedor*, clique em *Carregar sem compactação* e selecione `apps/chrome-extension/dist`.

### Executar os testes automatizados do QA Lab
```bash
node tests/e2e/qa-lab.mjs
```

---

## 4. Cenários de Validação e Resultados Consolidados

> **Separação rigorosa de origem:**
> - **Resultados Automatizados:** executados via `node tests/e2e/qa-lab.mjs` em Chromium/Playwright utilizando o ambiente local e o bundle local `apps/chrome-extension/dist/content/index.js`.
> - **Resultados Manuais (Chrome Stable / Chrome Web Store):** executados manualmente pelo **proprietário** no **Chrome Stable** com a extensão `v1.0.0` instalada diretamente pela **Chrome Web Store**, e registrados abaixo conforme relato do proprietário (sem geração ou invenção de logs, screenshots ou evidências adicionais).

### 4.1. Validação Manual — Proprietário (Chrome Stable + Extensão instalada via Chrome Web Store)

| Cenário | Descrição (Validação Manual) | Resultado | Origem / Observação |
| :--- | :--- | :--- | :--- |
| **QA-01** | Detecção do vídeo | **PASS** | Informado pelo proprietário — execução manual no Chrome Stable (extensão CWS) |
| **QA-02** | Detecção das três faixas (`pt-BR`, `en`, `es`) | **PASS** | Informado pelo proprietário — execução manual no Chrome Stable (extensão CWS) |
| **QA-03** | Inglês + português (`en` + `pt-BR`) | **PASS** | Informado pelo proprietário — execução manual no Chrome Stable (extensão CWS) |
| **QA-04** | Português + espanhol (`pt-BR` + `es`) | **PASS** | Informado pelo proprietário — execução manual no Chrome Stable (extensão CWS) |
| **QA-05** | Inglês + espanhol (`en` + `es`) | **PASS** | Informado pelo proprietário — execução manual no Chrome Stable (extensão CWS) |
| **QA-06** | Sincronização (play, pause, avanço e retrocesso) | **PASS** | Informado pelo proprietário — execução manual no Chrome Stable (extensão CWS) |
| **QA-07** | Persistência e aparência | **PASS** | Informado pelo proprietário — execução manual no Chrome Stable (extensão CWS) |

### 4.2. Validação Automatizada — Ambiente Local (`node tests/e2e/qa-lab.mjs`)

| Cenário Automatizado | Escopo Verificado | Resultado | Evidência Automatizada |
| :--- | :--- | :--- | :--- |
| **Env-01 (QA-01)** | Carregamento e reprodução do vídeo local | **PASS** | `qa-sample-25s.webm` (`960×540`, `25.0s`, `readyState=4`, `play`/`pause` OK) |
| **Env-02 (QA-02)** | Disponibilidade das 3 faixas (`pt-BR`, `en`, `es`) e cues | **PASS** | `video.textTracks.length === 3`; `6` cues reais carregados em cada idioma |
| **Env-03 (QA-03)** | Seleção individual nativa (`pt-BR`, `en`, `es`) | **PASS** | Cues ativos distintos confirmados em `t=1.5s`: `[PT-BR 1/6]`, `[EN 1/6]`, `[ES 1/6]` |
| **Ext-04 (QA-04)** | Detecção do player e das 3 faixas (`content/index.js` local) | **PASS** | `NativeSubtitleObserver` carregou `6` cues nas 3 faixas (`pt-BR`, `en`, `es`) e montou o Shadow DOM |
| **Ext-05 (QA-05)** | Exibição simultânea no Shadow DOM (`en` + `pt-BR` local) | **PASS** | Overlay Shadow DOM exibiu `[EN]` + `[PT-BR]` simultaneamente |
| **Ext-06 (QA-06)** | Sincronização em play/pause/seek | **PASS** | Seek `00:01` (`1/6`) → `00:10` (`3/6`) → `00:18` (`5/6`) → `00:01` (`1/6`) sincronizado |
| **Reg-07 (QA-07)** | Integridade dos produtos e pacote aprovado | **PASS** | `git status` confirma zero alterações em `apps/chrome-extension/`, `apps/stremio-addon/`, `packages/` e `dist/release/` |

---

## 5. Evidências Reais de Execução (`node tests/e2e/qa-lab.mjs`)

- **Browser:** Google Chrome / Playwright (`consoleErrors: 0`, `pageErrors: 0`).
- **Faixas detectadas em `video.textTracks`:**
  1. `Português (Brasil)` — `language: "pt-BR"`, `kind: "subtitles"`, `cueCount: 6`
  2. `English` — `language: "en"`, `kind: "subtitles"`, `cueCount: 6`
  3. `Español` — `language: "es"`, `kind: "subtitles"`, `cueCount: 6`
- **Eventos registrados no Painel de Diagnóstico:** `addtrack`, `track:load`, `loadedmetadata`, `loadeddata`, `play`, `cuechange`, `pause`.
- **Captura visual de evidência (QA Lab + Shadow DOM bilíngue):** [`docs/screenshots/qa-lab-evidence.png`](screenshots/qa-lab-evidence.png).

---

## 6. Problemas Encontrados e Limitações Conhecidas

1. **Ajuste encontrado durante o QA:** o navegador requisitava `/favicon.ico` gerando `404` no console; resolvido com `<link rel="icon" href="data:," />` em `tools/qa-lab/public/index.html` (`0` erros de console após correção).
2. **Limitações não automatizáveis (exigem teste manual no Chrome Stable):**
   - Fluxo real de clique no ícone da barra do Chrome (`activeTab` + `chrome.scripting`) com a extensão instalada via Chrome Web Store (testers).
   - Troca interativa no popup do SubtitleMe entre pares `pt-BR + en`, `pt-BR + es` e `en + es`, além de validação visual humana de legibilidade em tela cheia.
3. **Observação sobre faixa `default`:** na carga inicial da página, `pt-BR` possui atributo `default` (`mode: showing`) para permitir teste nativo imediato (QA-03). O botão *Desativar nativas* ou o `NativeSubtitleObserver` da extensão controla a supressão durante testes de sobreposição.

---

## 7. Arquivos Criados (Nenhum Arquivo de Produção Modificado)

- `tools/qa-lab/server.mjs`
- `tools/qa-lab/public/index.html`
- `tools/qa-lab/public/media/qa-sample-25s.webm`
- `tools/qa-lab/public/subtitles/pt-BR.vtt`
- `tools/qa-lab/public/subtitles/en.vtt`
- `tools/qa-lab/public/subtitles/es.vtt`
- `tests/e2e/qa-lab.mjs`
- `docs/screenshots/qa-lab-evidence.png`
- `docs/SPRINT_24_1_LOCAL_QA_LAB.md`
