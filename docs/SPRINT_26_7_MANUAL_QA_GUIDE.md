# SubtitleMe — Sprint 26.7: Manual QA Guide (Chrome Stable)

**Data:** 2026-11-28  
**Branch sob validação:** `sprint-26-6-custom-caption-renderer` (acumulando Sprints 26.0–26.7)  
**Baseline preservado:** Chrome Extension `v1.0.0` (Chrome Web Store, testers) e Stremio Addon `v1.0.1` GA — **não modificar nem substituir**.

---

## 1. Preparação do Ambiente no Chrome Stable

1. **Compilar a build de desenvolvimento local** (na raiz `e:\SubtitleMe\SubtitleMe`):
   ```powershell
   corepack pnpm -r build
   ```
2. **Carregar a extensão em modo desenvolvedor no Chrome Stable:**
   - Acesse `chrome://extensions`.
   - Ative **Modo do desenvolvedor**.
   - Clique em **Carregar sem compactação** e selecione `e:\SubtitleMe\SubtitleMe\apps\chrome-extension\dist`.
   - Desative temporariamente a cópia `v1.0.0` da Chrome Web Store durante o teste para evitar duas instâncias simultâneas na mesma aba.
   - Fixe o ícone do **SubtitleMe** na barra de ferramentas.
3. **Iniciar o servidor local do QA Lab:**
   ```powershell
   node tools/qa-lab/server.mjs
   ```
   Servidor disponível em `http://127.0.0.1:4173/`.
4. **Arquivos locais de legenda para testes de importação (`.srt` e `.vtt`):**
   - Utilize `tools/qa-lab/public/subtitles/en.vtt`, `pt-BR.vtt`, `es.vtt` e qualquer arquivo `.srt` em `tests/fixtures/srt/standard.srt` (ou crie um `.srt` local com timestamps entre `00:00:01,000` e `00:00:24,000`).

> **Regra de preenchimento:** Nenhum cenário abaixo foi executado manualmente ainda. Todos permanecem como **`NOT TESTED`** até execução real pelo proprietário no Chrome Stable com evidência registrada.

---

## 2. Cenários de Players (MQA-P01 a MQA-P06)

| ID | Pré-condições | Passos | Resultado Esperado | Resultado Observado | Status | Evidência | Observações |
|---|---|---|---|---|---|---|---|
| **MQA-P01** — HTML5 Native | QA Lab ativo; abrir `http://127.0.0.1:4173/` | 1. Clicar no ícone do SubtitleMe.<br>2. Conferir painel de compatibilidade.<br>3. Reproduzir vídeo, pausar, fazer seek (`0s → 10s → 20s → 3s`), alterar velocidade (`1x → 2x`).<br>4. Alterar idiomas entre `en`, `pt-BR` e `es`. | Integração `Legendas HTML5 nativas`, status `Compatível`, 3 faixas nativas detectadas, legendas duplas sincronizadas em play/pause/seek/velocidade. | — | `NOT TESTED` | — | Validar também em EN e PT-BR nas Opções. |
| **MQA-P02** — Video.js | QA Lab ativo; abrir `http://127.0.0.1:4173/players/videojs.html` | 1. Abrir Popup.<br>2. Validar integração e status.<br>3. Clicar em `Seek 3s`, `Seek 10s`, `Switch Track ES`.<br>4. Clicar em `Remove Player` e `Reinit Player`. | Integração `Video.js`, status `Compatível`, 3 faixas, overlay posicionado sobre `.video-js`, sem duplicação após `Reinit`. | — | `NOT TESTED` | — | Conferir que controles `.vjs-control-bar` permanecem clicáveis. |
| **MQA-P03** — Plyr | QA Lab ativo; abrir `http://127.0.0.1:4173/players/plyr.html` | 1. Abrir Popup.<br>2. Validar integração e status.<br>3. Testar `Seek 3s`, `Seek 10s`, `Remove Player` e `Reinit Player`. | Integração `Plyr`, status `Compatível`, 3 faixas, overlay alinhado à raiz `.plyr`, limpeza e reinicialização limpas. | — | `NOT TESTED` | — | — |
| **MQA-P04** — HLS.js | QA Lab ativo; abrir `http://127.0.0.1:4173/players/hlsjs.html` | 1. Abrir Popup.<br>2. Validar faixas dinâmicas (`en`, `pt-BR`).<br>3. Clicar em `Simulate ABR Quality Switch (1080p)` e `Seek 10s`.<br>4. Clicar em `Dynamically Add ES Track`.<br>5. Clicar em `Reinit HLS Stream`. | Integração `Legendas HTML5 nativas`, status `Compatível`, legendas preservadas após ABR, faixa `es` detectada dinamicamente, reinicialização sem duplicação. | — | `NOT TESTED` | — | Confirma operação sem adaptador invasivo. |
| **MQA-P05** — Shaka `NativeTextDisplayer` | QA Lab ativo; abrir `http://127.0.0.1:4173/players/shaka.html?mode=native` | 1. Abrir Popup.<br>2. Conferir integração, status e faixas.<br>3. Testar `Play / Pause`, `Seek 3s`, `Seek 10s`, `Speed 2x`. | Integração `Shaka Player`, status `Compatível`, 3 faixas nativas, overlay duplo sincronizado. | — | `NOT TESTED` | — | — |
| **MQA-P06** — Shaka `UITextDisplayer` | QA Lab ativo; abrir `http://127.0.0.1:4173/players/shaka.html?mode=custom` | 1. Abrir Popup.<br>2. Observar status, mensagem amigável, linha `Overlay local` e destaque discreto no botão `Importar Arquivo`.<br>3. Importar um `.srt` na faixa principal e um `.vtt` na secundária.<br>4. Testar `Play / Pause`, `Seek 3s`, `Seek 10s`, `Speed 2x`, `Remove Player` e `Reinit Player`. | Antes da importação: `Parcialmente compatível`, `Shaka Player`, `Overlay local: Disponível (.srt/.vtt)`, botão `Importar Arquivo` destacado.<br>Após importação: overlay duplo SRT+VTT sincronizado, `Overlay local: Ativo (.srt/.vtt)`, status **permanece `Parcialmente compatível`**, destaque removido. | — | `NOT TESTED` | — | Confirmar que `.shaka-text-container` não é lido/raspado. |

---

## 3. Cenários de Funcionalidades e Aparência (MQA-F01 a MQA-F04)

| ID | Pré-condições | Passos | Resultado Esperado | Resultado Observado | Status | Evidência | Observações |
|---|---|---|---|---|---|---|---|
| **MQA-F01** — Importação SRT e VTT | Qualquer player aberto (`/` ou `/players/shaka.html?mode=custom`) | 1. Importar um arquivo `.srt` e um `.vtt` pelo Popup.<br>2. Atribuir cada um a um slot (Principal / Secundária).<br>3. Reabrir o Popup. | Ambos os arquivos salvos no IndexedDB local, selecionáveis nos dropdowns, exibidos simultaneamente no vídeo e persistidos ao reabrir o Popup. | — | `NOT TESTED` | — | Verificar DevTools → Network: `0` requisições externas. |
| **MQA-F02** — Ajuste de Aparência | Player ativo com legendas visíveis | 1. Abrir Opções → Aparência.<br>2. Alterar tamanho da fonte, cores, opacidade de fundo, posição (`Inferior` / `Topo`) e espaçamento.<br>3. Voltar à aba do vídeo. | Mudanças aplicadas em tempo real no overlay sem desalinhar nem bloquear controles do player. | — | `NOT TESTED` | — | — |
| **MQA-F03** — Persistência de Configurações | Alterações feitas em `MQA-F02` | 1. Fechar o Popup e recarregar a página do QA Lab.<br>2. Reativar a extensão pelo ícone. | Preferências de idioma, aparência, sincronização e arquivos locais preservadas integralmente. | — | `NOT TESTED` | — | — |
| **MQA-F04** — Sincronização & Offsets | Player ativo com legendas duplas | 1. Em Opções → Sincronização, ajustar offset `+500ms` na faixa principal e `-500ms` na secundária.<br>2. Reproduzir, pausar, fazer seek e alterar velocidade (`1x → 2x → 1x`). | Cada faixa respeita seu offset independente e acompanha o relógio do vídeo sem deriva visível. | — | `NOT TESTED` | — | — |

---

## 4. Cenários de DOM, Shadow DOM e Iframes (MQA-D01 a MQA-D08)

| ID | Pré-condições | Passos | Resultado Esperado | Resultado Observado | Status | Evidência | Observações |
|---|---|---|---|---|---|---|---|
| **MQA-D01** — Open Shadow DOM | Abrir `http://127.0.0.1:4173/shadow-dom.html` | 1. Abrir Popup.<br>2. Validar detecção e sincronização no vídeo dentro de Shadow DOM aberto. | Vídeo detectado, overlay montado e sincronizado, sem duplicação. | — | `NOT TESTED` | — | — |
| **MQA-D02** — Shadow DOM Aninhado | `http://127.0.0.1:4173/shadow-dom.html` (fixture aninhada) | 1. Ativar a extensão na aba com Shadow DOM aninhado.<br>2. Reproduzir e fazer seek. | Detecção correta através de múltiplos níveis de Shadow DOM aberto. | — | `NOT TESTED` | — | Confirmar que Shadow DOM fechado não gera erro. |
| **MQA-D03** — Same-Origin Iframe | Abrir `http://127.0.0.1:4173/subframes/index.html?fx=same` | 1. Clicar no ícone do SubtitleMe (injeção apenas no frame principal).<br>2. Validar detecção, overlay e cobertura. | Vídeo dentro do iframe same-origin detectado, legendas sincronizadas, `Cobertura: Completa`. | — | `NOT TESTED` | — | — |
| **MQA-D04** — Iframes Aninhados | Abrir `http://127.0.0.1:4173/subframes/index.html?fx=nested` | 1. Abrir Popup e validar detecção no iframe aninhado. | Vídeo detectado no nível aninhado sem sessões duplicadas. | — | `NOT TESTED` | — | — |
| **MQA-D05** — Inserção Dinâmica de Iframe | Abrir `http://127.0.0.1:4173/subframes/index.html?fx=dynamic` | 1. Ativar a extensão.<br>2. Acionar inserção dinâmica do iframe e atualizar Popup. | Novo iframe detectado automaticamente e overlay montado. | — | `NOT TESTED` | — | — |
| **MQA-D06** — Remoção e Reinserção de Iframe | `http://127.0.0.1:4173/subframes/index.html?fx=remove` | 1. Ativar a extensão.<br>2. Remover o iframe durante reprodução e reinseri-lo. | Sessão anterior descartada sem vazamento; nova sessão criada na reinserção sem overlays duplicados. | — | `NOT TESTED` | — | — |
| **MQA-D07** — Frames Inacessíveis (Cross-Origin) | Abrir `http://127.0.0.1:4173/subframes/index.html?fx=cross` | 1. Abrir Popup.<br>2. Conferir badge, cobertura e contagem de frames. | `Cobertura: Parcial (1 inacessível)`, status **nunca** `Compatível` integral, mensagem explicando restrição de origem. | — | `NOT TESTED` | — | — |
| **MQA-D08** — Múltiplos Vídeos na Mesma Página | Abrir `http://127.0.0.1:4173/players/videojs.html` → clicar `Add Second Video.js` (ou `shaka.html?mode=multi`) | 1. Abrir Popup.<br>2. Interagir/reproduzir cada vídeo separadamente. | Cada vídeo possui sessão e overlay isolados, sem interferência cruzada nem duplicação. | — | `NOT TESTED` | — | — |

---

## 5. Cenários de Fullscreen (MQA-FS01 a MQA-FS04)

| ID | Pré-condições | Passos | Resultado Esperado | Resultado Observado | Status | Evidência | Observações |
|---|---|---|---|---|---|---|---|
| **MQA-FS01** — Fullscreen no Wrapper (Video.js / Plyr / Shaka) | Abrir `/players/videojs.html`, `/players/plyr.html` ou `/players/shaka.html?mode=custom` (com legenda ativa) | 1. Clicar no botão `Fullscreen` da página (wrapper do player).<br>2. Observar posicionamento e visibilidade das legendas.<br>3. Testar cliques nos controles do player. | Overlay permanece visível, centralizado, acima do vídeo e sem bloquear cliques nos controles. | — | `NOT TESTED` | — | — |
| **MQA-FS02** — Retorno ao Modo Normal | Após `MQA-FS01` | 1. Pressionar `ESC` ou clicar para sair do fullscreen.<br>2. Reproduzir/fazer seek. | Overlay retorna exatamente ao contêiner original do player sem duplicação ou deslocamento. | — | `NOT TESTED` | — | — |
| **MQA-FS03** — Fullscreen Diretamente no `<video>` | Abrir `http://127.0.0.1:4173/` | 1. Clicar no botão de tela cheia **nativo do próprio `<video>`** (canto inferior direito da barra nativa do Chrome).<br>2. Abrir/verificar diagnóstico (ou inspecionar estado).<br>3. Sair do fullscreen (`ESC`). | O navegador oculta filhos DOM quando `<video>` entra em fullscreen direto (limitação padrão HTML5); nenhuma exceção ocorre; o diagnóstico identifica `videoElementFullscreen` e explica em linguagem clara; ao sair do fullscreen, o overlay volta normalmente. | — | `NOT TESTED` | — | Limitação conhecida do padrão HTML5, documentada na Matriz. |
| **MQA-FS04** — Fullscreen em Shaka com Legendas Locais | `/players/shaka.html?mode=custom` com `.srt` + `.vtt` ativos | 1. Clicar em `Fullscreen (.shaka-video-container)`.<br>2. Reproduzir e fazer seek.<br>3. Sair do fullscreen. | Overlay local SRT+VTT permanece visível e sincronizado sobre `.shaka-video-container` em fullscreen e no retorno ao modo normal. | — | `NOT TESTED` | — | — |
