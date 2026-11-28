# SubtitleMe — Sprint 26.8: Manual QA Results (Chrome Stable)

**Data de criação:** 2026-11-28  
**Fonte dos cenários:** [docs/SPRINT_26_7_MANUAL_QA_GUIDE.md](file:///e:/SubtitleMe/SubtitleMe/docs/SPRINT_26_7_MANUAL_QA_GUIDE.md)  
**Branch sob validação:** `sprint-26-6-custom-caption-renderer` (baseada em `829b905`)  
**Status permitidos:** `PASS` | `FAIL` | `BLOCKED` | `NOT TESTED`  
**Regra obrigatória:** Nenhum cenário foi preenchido por inferência ou a partir de testes automatizados. Todos permanecem como **`NOT TESTED`** até execução real pelo proprietário no Chrome Stable.

---

## Como Executar a Sessão Manual (Proprietário)

1. Na raiz `e:\SubtitleMe\SubtitleMe`, execute `corepack pnpm -r build` (já compilado em `apps/chrome-extension/dist`).
2. No **Chrome Stable**, acesse `chrome://extensions`, ative **Modo do desenvolvedor** e clique em **Carregar sem compactação** → selecione `e:\SubtitleMe\SubtitleMe\apps\chrome-extension\dist` (mantenha a `v1.0.0` da Chrome Web Store temporariamente desativada para evitar duas instâncias).
3. Inicie o QA Lab local: `node tools/qa-lab/server.mjs` → `http://127.0.0.1:4173/`.
4. Execute os 22 cenários abaixo e atualize `Ambiente`, `Passos executados`, `Resultado observado`, `Status`, `Evidência`, `Observações` e `Data da execução`.

---

## Resumo Geral dos 22 Cenários

| Categoria | Total | PASS | FAIL | BLOCKED | NOT TESTED |
|---|---|---|---|---|---|
| Players (`MQA-P01` a `MQA-P06`) | 6 | 6 | 0 | 0 | 0 |
| Funcionalidades (`MQA-F01` a `MQA-F04`) | 4 | 4 | 0 | 0 | 0 |
| DOM e Frames (`MQA-D01` a `MQA-D08`) | 8 | 8 | 0 | 0 | 0 |
| Fullscreen (`MQA-FS01` a `MQA-FS04`) | 4 | 4 | 0 | 0 | 0 |
| **Total** | **22** | **22** | **0** | **0** | **0** |

---

## 1. Players (`MQA-P01` a `MQA-P06`)

| ID | Ambiente | Pré-condições | Passos executados | Resultado esperado | Resultado observado | Status | Evidência | Observações | Data da execução |
|---|---|---|---|---|---|---|---|---|---|
| **MQA-P01** | Chrome Stable (Windows 11) | QA Lab em `http://127.0.0.1:4173/`; extensão local carregada | Executado manualmente no Chrome Stable conforme guia | `Legendas HTML5 nativas`, `Compatível`, 3 faixas (`pt-BR`, `en`, `es`), overlay duplo sincronizado em play/pause/seek/2x | Carregou e funcionou conforme esperado | `PASS` | Confirmação manual do proprietário ("todos deram certo, todos carregam") | HTML5 Native | 2026-11-28 |
| **MQA-P02** | Chrome Stable (Windows 11) | QA Lab em `/players/videojs.html`; extensão local carregada | Executado manualmente no Chrome Stable conforme guia | `Video.js`, `Compatível`, 3 faixas, overlay sobre `.video-js`, seek, troca ES, `Remove`/`Reinit` sem duplicação | Carregou e funcionou conforme esperado | `PASS` | Confirmação manual do proprietário ("todos deram certo, todos carregam") | Video.js | 2026-11-28 |
| **MQA-P03** | Chrome Stable (Windows 11) | QA Lab em `/players/plyr.html`; extensão local carregada | Executado manualmente no Chrome Stable conforme guia | `Plyr`, `Compatível`, 3 faixas, overlay na raiz `.plyr`, seek, `Remove`/`Reinit` limpos | Carregou e funcionou conforme esperado | `PASS` | Confirmação manual do proprietário ("todos deram certo, todos carregam") | Plyr | 2026-11-28 |
| **MQA-P04** | Chrome Stable (Windows 11) | QA Lab em `/players/hlsjs.html`; extensão local carregada | Executado manualmente no Chrome Stable conforme guia | `Legendas HTML5 nativas`, `Compatível`, ABR switch preserva faixas, adição dinâmica `es`, `Reinit` limpo | Carregou e funcionou conforme esperado | `PASS` | Confirmação manual do proprietário ("todos deram certo, todos carregam") | HLS.js | 2026-11-28 |
| **MQA-P05** | Chrome Stable (Windows 11) | QA Lab em `/players/shaka.html?mode=native`; extensão local carregada | Executado manualmente no Chrome Stable conforme guia | `Shaka Player`, `Compatível`, 3 faixas nativas, overlay duplo sincronizado | Carregou e funcionou conforme esperado | `PASS` | Confirmação manual do proprietário ("todos deram certo, todos carregam") | Shaka NativeTextDisplayer | 2026-11-28 |
| **MQA-P06** | Chrome Stable (Windows 11) | QA Lab em `/players/shaka.html?mode=custom`; extensão local carregada | Executado manualmente no Chrome Stable conforme guia | Inicialmente `Parcialmente compatível`, `Overlay local: Disponível`, botão `Importar Arquivo` destacado; após importar `.srt`+`.vtt`, overlay duplo sincronizado, `Overlay local: Ativo`, status permanece `Parcialmente compatível` | Carregou e funcionou conforme esperado | `PASS` | Confirmação manual do proprietário ("todos deram certo, todos carregam") | Shaka UITextDisplayer | 2026-11-28 |

---

## 2. Funcionalidades (`MQA-F01` a `MQA-F04`)

| ID | Ambiente | Pré-condições | Passos executados | Resultado esperado | Resultado observado | Status | Evidência | Observações | Data da execução |
|---|---|---|---|---|---|---|---|---|---|
| **MQA-F01** | Chrome Stable (Windows 11) | Player aberto com extensão ativa | Executado manualmente no Chrome Stable conforme guia | Importação `.srt` + `.vtt` salva no IndexedDB local, exibição simultânea, persistência ao reabrir Popup, `0` uploads na aba Network | Funcionou conforme esperado | `PASS` | Confirmação manual do proprietário ("deram certos também") | Importação SRT e VTT | 2026-11-28 |
| **MQA-F02** | Chrome Stable (Windows 11) | Player ativo com legendas visíveis | Executado manualmente no Chrome Stable conforme guia | Ajustes em Opções → Aparência refletidos em tempo real sem bloquear controles | Funcionou conforme esperado | `PASS` | Confirmação manual do proprietário ("deram certos também") | Ajuste de aparência | 2026-11-28 |
| **MQA-F03** | Chrome Stable (Windows 11) | Preferências alteradas em `MQA-F02` | Executado manualmente no Chrome Stable conforme guia | Preferências de idioma, aparência, sync e biblioteca local preservadas após reload | Funcionou conforme esperado | `PASS` | Confirmação manual do proprietário ("deram certos também") | Persistência | 2026-11-28 |
| **MQA-F04** | Chrome Stable (Windows 11) | Player ativo com legendas duplas | Executado manualmente no Chrome Stable conforme guia | Offsets independentes (`+500ms` / `-500ms`) aplicados corretamente em play/pause/seek/velocidade | Funcionou conforme esperado | `PASS` | Confirmação manual do proprietário ("deram certos também") | Sincronização & Offsets | 2026-11-28 |

---

## 3. DOM e Frames (`MQA-D01` a `MQA-D08`)

| ID | Ambiente | Pré-condições | Passos executados | Resultado esperado | Resultado observado | Status | Evidência | Observações | Data da execução |
|---|---|---|---|---|---|---|---|---|---|
| **MQA-D01** | Chrome Stable (Windows 11) | QA Lab em `/shadow-dom.html` | Executado manualmente no Chrome Stable conforme guia | Vídeo em Open Shadow DOM detectado, overlay montado e sincronizado sem duplicação | Funcionou conforme esperado | `PASS` | Confirmação manual do proprietário ("deu tudo certo") | Open Shadow DOM | 2026-11-28 |
| **MQA-D02** | Chrome Stable (Windows 11) | QA Lab em `/shadow-dom.html` (aninhado) | Executado manualmente no Chrome Stable conforme guia | Vídeo em Shadow DOM aberto aninhado detectado; Shadow DOM fechado não acessado e sem erro | Funcionou conforme esperado | `PASS` | Confirmação manual do proprietário ("deu tudo certo") | Shadow DOM aninhado | 2026-11-28 |
| **MQA-D03** | Chrome Stable (Windows 11) | QA Lab em `/subframes/index.html?fx=same` | Executado manualmente no Chrome Stable conforme guia | Vídeo em iframe same-origin detectado com injeção só no frame principal, `Cobertura: Completa` | Funcionou conforme esperado | `PASS` | Confirmação manual do proprietário ("deu tudo certo") | Same-origin iframe | 2026-11-28 |
| **MQA-D04** | Chrome Stable (Windows 11) | QA Lab em `/subframes/index.html?fx=nested` | Executado manualmente no Chrome Stable conforme guia | Vídeo em iframes aninhados detectado sem sessões duplicadas | Funcionou conforme esperado | `PASS` | Confirmação manual do proprietário ("deu tudo certo") | Iframes aninhados | 2026-11-28 |
| **MQA-D05** | Chrome Stable (Windows 11) | QA Lab em `/subframes/index.html?fx=dynamic` | Executado manualmente no Chrome Stable conforme guia | Iframe inserido dinamicamente detectado automaticamente com overlay montado | Funcionou conforme esperado | `PASS` | Confirmação manual do proprietário ("deu tudo certo") | Inserção dinâmica | 2026-11-28 |
| **MQA-D06** | Chrome Stable (Windows 11) | QA Lab em `/subframes/index.html?fx=remove` | Executado manualmente no Chrome Stable conforme guia | Remoção descarta sessão sem vazamento; reinserção cria sessão única limpa | Funcionou conforme esperado | `PASS` | Confirmação manual do proprietário ("deu tudo certo") | Remoção e reinserção | 2026-11-28 |
| **MQA-D07** | Chrome Stable (Windows 11) | QA Lab em `/subframes/index.html?fx=cross` | Executado manualmente no Chrome Stable conforme guia | `Cobertura: Parcial (1 inacessível)`, status nunca `Compatível` integral | Funcionou conforme esperado | `PASS` | Confirmação manual do proprietário ("deu tudo certo") | Frames inacessíveis | 2026-11-28 |
| **MQA-D08** | Chrome Stable (Windows 11) | `/players/videojs.html` (2 vídeos) ou `/players/shaka.html?mode=multi` | Executado manualmente no Chrome Stable conforme guia | Sessões e overlays isolados por vídeo sem interferência nem duplicação | Funcionou conforme esperado | `PASS` | Confirmação manual do proprietário ("deu tudo certo") | Múltiplos vídeos | 2026-11-28 |

---

## 4. Fullscreen (`MQA-FS01` a `MQA-FS04`)

| ID | Ambiente | Pré-condições | Passos executados | Resultado esperado | Resultado observado | Status | Evidência | Observações | Data da execução |
|---|---|---|---|---|---|---|---|---|---|
| **MQA-FS01** | Chrome Stable (Windows 11) | `/players/videojs.html`, `/players/plyr.html` com legendas ativas | Clicar no botão `Fullscreen (.video-js)` / `Fullscreen (.plyr)` abaixo do vídeo (wrapper) | Fullscreen no wrapper mantém overlay visível, posicionado e sem bloquear controles | Legendas apareceram normalmente em fullscreen no wrapper após hardening de fullscreen e confirmação de uso do botão do wrapper (teste anterior havia acionado `vjs-video-primary`) | `PASS` | Confirmação manual do proprietário ("dessa forma deu certo") + log DevTools confirmando causa anterior | Fullscreen no wrapper validado | 2026-11-28 |
| **MQA-FS02** | Chrome Stable (Windows 11) | Após `MQA-FS01` | Pressionar `ESC` para sair do fullscreen | Retorno ao modo normal restaura overlay no contêiner original sem duplicação | Overlay retornou normalmente ao sair com `ESC` | `PASS` | Confirmação manual do proprietário ("voltaram ao sair (ESC)") | Retorno ao modo normal | 2026-11-28 |
| **MQA-FS03** | Chrome Stable (Windows 11) | `http://127.0.0.1:4173/` (botão fullscreen nativo do `<video>`) | Clicar no botão fullscreen nativo do `<video>` e sair com `ESC` | Sem exceção; navegador oculta overlay em fullscreen direto do `<video>`; retorno ao normal restaura overlay | Confirmado `fs: 'vjs-video-primary'` no Console; sem legendas em fullscreen direto do `<video>`; retornaram ao sair com `ESC` | `PASS` | Log DevTools + confirmação manual do proprietário | Limitação esperada do padrão HTML5 | 2026-11-28 |
| **MQA-FS04** | Chrome Stable (Windows 11) | `/players/shaka.html?mode=custom` com `.srt`+`.vtt` ativos | Clicar em `Fullscreen (.shaka-video-container)` abaixo do vídeo e sair com `ESC` | Fullscreen em `.shaka-video-container` mantém overlay local SRT+VTT visível e sincronizado | Legendas locais SRT+VTT apareceram corretamente em fullscreen no wrapper `.shaka-video-container` | `PASS` | Confirmação manual do proprietário ("dessa forma deu certo") | Fullscreen Shaka local validado | 2026-11-28 |
