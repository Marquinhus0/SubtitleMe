# SubtitleMe Chrome Extension (`v1.0.0`) — Matriz de Compatibilidade

> **Princípio de transparência:** Exemplos de players HTML5 controlados **não** constituem garantia de compatibilidade universal com qualquer site da web.

---

## 1. Funcionalidades Comprovadas (`v1.0.0`)

| Funcionalidade | Status | Observação |
| :--- | :--- | :--- |
| Detecção de `<video>` HTML5 acessível na aba ativa | Comprovada | Injeção sob demanda via `activeTab` + `scripting` |
| Captura de múltiplas faixas nativas `TextTrack` (`pt-BR`, `en`, `es`, etc.) | Comprovada | Validada em ambiente automatizado e manualmente no Chrome Stable (CWS testers) |
| Exibição simultânea de duas legendas em Shadow DOM | Comprovada | Testada nos pares `en+pt-BR`, `pt-BR+es` e `en+es` |
| Importação local de arquivos `.srt` e `.vtt` com pré-visualização | Comprovada | Armazenamento exclusivo no `IndexedDB` local |
| Sincronização independente em milissegundos (`rAF` e `timeupdate`) | Comprovada | Play, pause, avanço e retrocesso validados |
| Personalização visual e persistência em `chrome.storage.local` | Comprovada | Fonte, tamanho, cores, opacidade, contorno, sombra, posição e espaçamento |
| Interface bilíngue (`en` e `pt-BR`) | Comprovada | Alternância instantânea em Configurações |

---

## 2. Ambientes Testados

| Ambiente | Tipo de validação | Resultado |
| :--- | :--- | :--- |
| **Google Chrome Stable (Desktop)** + extensão instalada pela **Chrome Web Store** (testers) | Manual pelo proprietário (`tools/qa-lab/`, 3 faixas WebVTT) | **PASS (7/7 cenários)** |
| **Chromium / Playwright E2E** (`tests/e2e/chrome-extension.mjs` e `tests/e2e/qa-lab.mjs`) | Automatizada em player HTML5 controlado | **PASS (`0` erros)** |
| **Testes unitários e de integração** (`vitest`) | Automatizada (`happy-dom` / `fake-indexeddb`) | **PASS** |

---

## 3. Limitações Técnicas Conhecidas (`v1.0.0`)

- **Tela cheia em `<video>` puro:** overlays em tela cheia funcionam quando o site coloca o **container do player** em fullscreen; quando o fullscreen é aplicado diretamente no elemento `<video>` isolado, o navegador restringe elementos DOM irmãos.
- **Atalhos globais de teclado (`chrome.commands`):** exibidos na aba *Atalhos* apenas como tabela de referência planejada para versão futura (não registrados no manifest da `v1.0.0`).
- **Formatos `.ass`/`.ssa`:** não suportados na extensão Chrome `v1.0.0` (suportados apenas no produto separado *SubtitleMe Stremio Addon*).

---

## 4. Plataformas Comerciais Não Validadas

As plataformas abaixo **não foram validadas** na versão `1.0.0` e **não possuem garantia de funcionamento**:

- Netflix
- YouTube
- Amazon Prime Video
- Disney+
- Max / HBO Max
- Demais serviços comerciais de streaming com players proprietários ou DRM

---

## 5. Tipos de Player Não Suportados na `v1.0.0`

- Players encapsulados dentro de **`<iframe>` cross-origin** (restrição de segurança do navegador).
- Players que renderizam legendas exclusivamente em **`<canvas>`** ou diretamente queimadas no stream de vídeo (hardcoded).
- Streams protegidos que exijam **bypass de DRM** (o SubtitleMe nunca contorna DRM nem extrai mídia protegida).
- Páginas internas do navegador (`chrome://`, `chrome-extension://`, Chrome Web Store).
