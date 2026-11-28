# SubtitleMe Chrome Extension (`v1.0.0`) — Guia do Usuário

> **Versão:** `1.0.0` (Manifest V3)  
> **Estado atual de distribuição:** Aprovada na Chrome Web Store (acesso atualmente restrito a testers; distribuição pública sujeita à decisão do proprietário).  
> **Escopo:** Duas faixas de legenda simultâneas em players HTML5 compatíveis, com processamento 100% local no navegador.

---

## 1. O que é o SubtitleMe?

O **SubtitleMe Chrome Extension** é uma extensão gratuita de navegador (Manifest V3) que exibe **duas faixas de legenda simultaneamente** sobre players de vídeo HTML5 (`<video>`) compatíveis — permitindo acompanhar conteúdo em dois idiomas ao mesmo tempo para estudar idiomas ou assistir em família, sem conta, sem backend e sem telemetria.

---

## 2. Requisitos

- **Navegador:** Google Chrome Stable (desktop) com suporte a Manifest V3.
- **Página de vídeo:** página web acessível (não `chrome://`, `chrome-extension://` ou páginas internas do navegador) contendo um elemento HTML5 `<video>` compatível.
- **Legendas:** faixas nativas (`TextTrack`) expostas pelo player e/ou arquivos locais `.srt` ou `.vtt` fornecidos pelo próprio usuário.

---

## 3. Instalação

- **Via Chrome Web Store (acesso atual para testers):** acesse o link oficial da listagem de testers no Chrome Stable, clique em **Usar no Chrome** e confirme as permissões de privilégio mínimo (`storage`, `activeTab` e `scripting`).
- **Fixar o ícone na barra:** clique no ícone de extensões (quebra-cabeça) do Chrome e fixe o **SubtitleMe** para acesso rápido ao popup durante a reprodução.

---

## 4. Primeiro Acesso

1. Clique no ícone do **SubtitleMe** na barra do navegador para abrir o popup.
2. Caso deseje trocar o idioma da interface (`Português (Brasil)` ou `English`), clique em **Abrir Configurações Completas → Geral → Idioma da interface**.
3. Use o interruptor **Ativar SubtitleMe** para habilitar ou pausar o overlay na aba ativa.

---

## 5. Como Identificar um Player Compatível

Quando você abre o popup em uma aba com vídeo, a seção **Status do Player** exibe o estado real da detecção em memória:

- **Conectado (`N nativa(s)`):** um elemento `<video>` HTML5 foi detectado e expõe faixas `TextTrack` padrão acessíveis.
- **Sem Faixas Nativas:** o elemento `<video>` foi detectado, mas o site não expõe faixas `TextTrack` padrão — nesse caso, você ainda pode usar legendas importando seus próprios arquivos `.srt` ou `.vtt` locais.
- **Sem Vídeo:** nenhum elemento `<video>` acessível foi encontrado na aba ativa (por exemplo, vídeo isolado dentro de um `<iframe>` cross-origin ou página interna do navegador).

> **Importante:** A compatibilidade depende da implementação de cada player/site. Plataformas comerciais de streaming com renderizadores proprietários não foram validadas na versão `1.0.0`. Consulte [COMPATIBILITY.md](COMPATIBILITY.md).

---

## 6. Como Utilizar Duas Legendas Simultaneamente

1. Abra uma página com um vídeo HTML5 compatível (ou teste no `SubtitleMe Local QA Lab`).
2. Clique no ícone do **SubtitleMe** e certifique-se de que **Ativar SubtitleMe** está ligado.
3. No popup ou em **Configurações → Idiomas**:
   - Escolha a **Legenda Principal** (faixa nativa ou arquivo local atribuído).
   - Escolha a **Legenda Secundária** (outro idioma nativo ou arquivo local).
   - Ajuste a **Ordem de exibição** (*Principal em cima* ou *Secundária em cima*) ou use **Inverter Principal e Secundária**.
   - Controle a visibilidade independente de cada faixa nos **Controles Rápidos**.

---

## 7. Como Importar Arquivos `.srt` e `.vtt`

1. Abra **Configurações → Arquivos Locais** (ou clique em **Importar Arquivo** no popup).
2. Arraste e solte um arquivo `.srt` ou `.vtt` (ou clique em **Escolher arquivo**).
3. Revise a **Pré-visualização da Importação** (número de legendas, duração, codificação e eventuais avisos do parser).
4. Selecione o idioma correspondente ao arquivo.
5. Clique em **Confirmar e Salvar Localmente**. O arquivo é salvo exclusivamente no `IndexedDB` local do navegador (`subtitleme-local-subtitles`) e fica disponível para atribuição como legenda principal ou secundária.

---

## 8. Como Ajustar a Sincronização

- **Ajuste rápido no popup:** use os controles de deslocamento da faixa principal e da faixa secundária em milissegundos (`ms`).
- **Ajuste completo em Configurações → Sincronização:**
  - Valores **positivos (`+ms`) atrasam** a legenda; valores **negativos (`-ms`) adiantam**.
  - Use **Zerar (`0 ms`)** ou **Zerar Ambos os Deslocamentos** para voltar ao tempo original.
  - Escolha o modo do motor: **Alta precisão (`requestAnimationFrame`)** ou **Baixo consumo (`timeupdate`)**.

---

## 9. Como Personalizar a Aparência

Em **Configurações → Aparência**, todas as mudanças aparecem imediatamente na **Pré-visualização ao Vivo**:

- Família da fonte e tamanho da fonte.
- Cor independente da legenda principal e da legenda secundária.
- Opacidade do fundo, contorno do texto e sombra projetada.
- Posicionamento vertical (topo ou inferior) e espaçamento entre linhas.

---

## 10. Como Limpar Dados Locais

- **Remover apenas um arquivo local:** em **Configurações → Arquivos Locais**, clique em **Remover** e confirme.
- **Remover todos os arquivos `.srt`/`.vtt` (mantendo preferências):** em **Configurações → Arquivos Locais**, clique em **Limpar Todas as Legendas Locais**.
- **Apagar todos os dados (preferências em `chrome.storage.local` + arquivos no `IndexedDB`):** em **Configurações → Privacidade**, clique em **Limpar Todos os Dados Locais**.

---

## 11. Solução de Problemas Comuns

- **Status aparece como "Sem Vídeo":** verifique se a aba não é uma página interna (`chrome://`) e se o vídeo não está dentro de um `<iframe>` cross-origin. Recarregue a página e abra o popup novamente.
- **Status aparece como "Sem Faixas Nativas":** o player não expõe faixas `TextTrack` no DOM. Importe seus arquivos `.srt` ou `.vtt` em **Configurações → Arquivos Locais**.
- **Legenda não aparece em tela cheia:** use o botão de tela cheia do container do player; tela cheia aplicada diretamente no elemento `<video>` puro possui limitações impostas pelo navegador para overlays externos.
- **Legenda fora de sincronia:** ajuste o deslocamento em milissegundos (`+` para atrasar, `-` para adiantar) independentemente para cada faixa.
