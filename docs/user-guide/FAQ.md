# SubtitleMe Chrome Extension (`v1.0.0`) — Perguntas Frequentes (FAQ)

> Respostas objetivas baseadas exclusivamente no comportamento validado da versão `1.0.0` (Manifest V3).

---

### 1. O SubtitleMe funciona em qualquer site?
**Não.** O SubtitleMe funciona em páginas web acessíveis que utilizam elementos HTML5 `<video>` compatíveis. A detecção de legendas nativas depende de o player expor faixas `TextTrack` padrão no DOM; quando isso não ocorre, ainda é possível utilizar legendas locais `.srt`/`.vtt` se o elemento `<video>` estiver acessível na página.

### 2. Funciona com Netflix?
**Não validado.** A Netflix não foi validada na versão `1.0.0` e utiliza renderizadores proprietários de legendas fora do padrão `TextTrack` HTML5. O SubtitleMe não promete compatibilidade com a Netflix e nunca contorna mecanismos de DRM.

### 3. Funciona com YouTube?
**Não validado.** O YouTube não foi validado na versão `1.0.0` e utiliza sua própria camada customizada de renderização de legendas no player. Não há garantia de captura nativa no YouTube nesta versão.

### 4. Por que um player pode não ser detectado?
Os motivos técnicos mais comuns são:
- O player está embutido dentro de um `<iframe>` cross-origin (bloqueado por isolamento de origem do navegador).
- A página atual é uma página interna do navegador (`chrome://`, `chrome-extension://` ou loja de extensões), onde content scripts são bloqueados pelo Chrome.
- A extensão ainda não foi acionada na aba ativa (por privacidade, `activeTab` + `scripting` só injetam o script sob demanda quando você interage com o SubtitleMe).

### 5. Posso utilizar duas legendas simultaneamente?
**Sim.** Esse é o propósito central do SubtitleMe: exibir duas faixas independentes ao mesmo tempo (ex.: `en + pt-BR`, `pt-BR + es` ou `en + es`), combinando faixas nativas `TextTrack` acessíveis e/ou arquivos locais `.srt`/`.vtt`, com ordem vertical, visibilidade e sincronização independentes.

### 6. Quais formatos são aceitos?
Na versão `1.0.0`:
- **Faixas nativas HTML5:** `TextTrack` (`subtitles` e `captions`) expostas pelo elemento `<video>`.
- **Importação local:** **SubRip (`.srt`)** e **WebVTT (`.vtt`)**.
*(Formatos `.ass`/`.ssa` não são suportados na extensão Chrome `v1.0.0`.)*

### 7. Os arquivos são enviados para algum servidor?
**Não.** A extensão realiza **zero requisições de rede externas** (`fetch`, `XMLHttpRequest`, `WebSocket`, `sendBeacon`). Arquivos `.srt` e `.vtt` são lidos, validados e salvos exclusivamente no navegador do seu próprio dispositivo.

### 8. Onde as configurações são armazenadas?
- **Preferências** (idioma da interface, idiomas padrão, aparência e offsets de sincronização): salvas localmente em `chrome.storage.local`.
- **Arquivos de legenda importados (`.srt`/`.vtt`):** salvos localmente no `IndexedDB` do navegador (`subtitleme-local-subtitles`).
- **Dados transitórios em memória:** enquanto ativo em uma aba, o SubtitleMe lê apenas em memória eventos de reprodução/interação do vídeo e o domínio (`hostname`) da página para detectar o player, sincronizar legendas e exibir o status — nenhuma dessas informações é gravada em disco nem transmitida.

### 9. Como remover meus dados?
- **Apenas arquivos de legenda:** **Configurações → Arquivos Locais → Limpar Todas as Legendas Locais** (ou remoção individual).
- **Todos os dados locais (preferências + legendas):** **Configurações → Privacidade → Limpar Todos os Dados Locais**.
- Desinstalar a extensão no Chrome também remove os dados locais associados.
