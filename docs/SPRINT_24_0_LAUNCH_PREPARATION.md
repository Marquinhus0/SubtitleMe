# SubtitleMe — Sprint 24.0: Launch Preparation & Product Marketing

> **Tipo:** Produto, UX, documentação e marketing  
> **Produto:** SubtitleMe — Chrome Extension (`v1.0.0`, Manifest V3)  
> **Status:** Em análise na Chrome Web Store (não presumir aprovação)  
> **Landing Page auditada:** `https://marquinhus0.github.io/SubtitleMe/` (`apps/landing-page/`)  
> **Política de Privacidade:** `https://marquinhus0.github.io/SubtitleMe/privacy-policy/` (`apps/landing-page/public/privacy-policy/index.html`)  
> **Data:** 2026-11-28

---

## 1. Auditoria da Landing Page (`https://marquinhus0.github.io/SubtitleMe/`)

A inspeção foi realizada diretamente sobre o código-fonte atual em [`apps/landing-page/`](../apps/landing-page/) e [`apps/landing-page/public/privacy-policy/index.html`](../apps/landing-page/public/privacy-policy/index.html), **sem executar alterações nem reconstruir a página**.

| Critério avaliado | Estado atual observado | Diagnóstico e oportunidades de melhoria (sem executar) |
| :--- | :--- | :--- |
| **Clareza da proposta de valor** | Hero apresenta *"Legendas bilíngues simultâneas no Stremio Desktop"* e a tagline *"Two languages. One experience."* | **Foco exclusivo no Stremio Addon `v1.0.1`:** a extensão Chrome (`v1.0.0`) não aparece na proposta principal do Hero. Após eventual aprovação na Chrome Web Store, recomenda-se apresentar ambos os produtos (ou abas/cards dedicados no Hero) preservando a mensagem central. |
| **Hierarquia visual** | Estrutura limpa em 9 seções bem espaçadas (`SiteHeader`, `HeroSection`, `HowItWorks`, `FeaturesGrid`, `InteractiveDemo`, `PrivacySection`, `InstallSection`, `FaqSection`, `SupportSection`, `SiteFooter`), com `h1` único e boa leitura. | Boa escaneabilidade. Para o lançamento da extensão Chrome, será necessário incluir um bloco equivalente de instalação/como funciona para navegador (sem competir visualmente com o Stremio `v1.0.1`). |
| **Identidade visual** | Página principal usa o sistema oficial **Dual Track Sync** (Obsidian `#070B09`, Emerald `#10B981`, Mint `#34D399`, texto `#EEF4F1`). | **Divergência visual na Política de Privacidade:** `apps/landing-page/public/privacy-policy/index.html` utiliza a paleta legada roxa/escura (`#0B0D12`, `#B4A9FF`, `#36CFC9`). Não alterar durante a análise da CWS; avaliar unificação visual apenas após aprovação. |
| **Responsividade & Mobile** | Breakpoints em `960px`, `720px` e `640px`, menu móvel funcional, `min-width: 0` em cards de código e zero overflow horizontal (`mobileOverflowX: false` validado em `390×844`). | Excelente base mobile-first. Apenas observar que a tabela/lista de compatibilidade e o seletor da demonstração interativa ficam abaixo da dobra no mobile — manter CTAs curtos e claros. |
| **Apresentação das funcionalidades** | `FeaturesGrid.vue` e `InteractiveDemo.vue` demonstram exclusivamente recursos do Stremio Addon (37 idiomas, Modo Reveal, ASS/Branco SRT, OpenSubtitles v3). | **Lacuna para a extensão Chrome:** recursos reais da extensão `v1.0.0` (captura de `TextTrack` em players HTML5 compatíveis, importação `.srt`/`.vtt` no IndexedDB com prévia, personalização via Shadow DOM e offsets independentes em ms) ainda não possuem destaque próprio. |
| **Chamadas para ação (CTAs)** | CTAs atuais: `Instalar v1.0.1` (âncora para Stremio) e `Testar demonstração`. | Falta um CTA secundário reservado para a Chrome Extension (a ser habilitado **somente** após aprovação e publicação oficial na Chrome Web Store). |
| **Links** | `DOC_LINKS` aponta para `README.md`, `INSTALLATION.md`, `USER_GUIDE.md`, `PRIVACY_AND_SECURITY.md`, `FAQ.md`, `LICENSE` e `Issues`. | **Omissão de link:** o rodapé e a seção de privacidade não linkam diretamente para `./privacy-policy/` (a política da extensão Chrome já hospedada no GitHub Pages), e `siteContent.ts` ainda lista a extensão Chrome como *"v1.0.0 RC (não publicada)"*. |
| **Política de privacidade** | `https://marquinhus0.github.io/SubtitleMe/privacy-policy/` está ativa, bilíngue (`en` e `pt-BR`), sem telemetria e consistente com o manifest (`storage`, `activeTab`, `scripting`). | **Manter intacta durante a revisão.** Após aprovação, adicionar link direto no `SiteFooter.vue` e `PrivacySection.vue`. |
| **Idioma da página** | Interface da landing page está apenas em `pt-BR`. | Como a listagem da Chrome Web Store possui versão em `en` e `pt-BR`, adicionar seletor `PT-BR / EN` na landing page ampliará significativamente o alcance internacional pós-lançamento. |

---

## 2. Posicionamento do Produto (Chrome Extension `v1.0.0`)

### Público-alvo
1. **Estudantes de idiomas (níveis A2 a C1):** pessoas que já assistem a vídeos, aulas, documentários e séries no navegador e desejam treinar leitura e compreensão auditiva com duas legendas simultâneas.
2. **Famílias e espectadores bilíngues:** pessoas que assistem juntas com idiomas nativos diferentes e precisam de duas faixas ao mesmo tempo.
3. **Usuários preocupados com privacidade:** pessoas que rejeitam extensões que exigem login, coletam histórico de navegação ou enviam arquivos para servidores de terceiros.

### Problema resolvido
Players de vídeo HTML5 na web normalmente exibem **apenas uma faixa de legenda por vez** e raramente permitem ajustar fonte, cor, posição ou sincronização de duas faixas independentes — especialmente quando o usuário possui seus próprios arquivos `.srt` ou `.vtt`.

### Proposta de valor
**Duas faixas de legenda simultâneas em players HTML5 compatíveis**, com suporte a faixas nativas (`TextTrack`) e importação local de arquivos `.srt`/`.vtt`, sincronização independente em milissegundos e personalização visual em tempo real — **100% local no navegador, gratuito e sem telemetria**.

### Diferenciais
- **100% local e privado:** zero requisições externas (`fetch`, `XHR`, `WebSocket`, `sendBeacon`), zero contas e zero telemetria.
- **Permissões de privilégio mínimo:** apenas `storage`, `activeTab` e `scripting` (injeção sob demanda na aba ativa, nunca acesso permanente a todos os sites).
- **Motor híbrido (`TextTrack` + `.srt`/`.vtt` local):** funciona tanto com faixas nativas expostas pelo player quanto com legendas importadas pelo usuário no IndexedDB.
- **Renderização isolada em Shadow DOM:** evita conflito de CSS com a página hospedeira e suporta personalização completa (fonte, tamanho, cores independentes, opacidade de fundo, contorno, sombra, posição vertical e espaçamento).
- **Interface bilíngue nativa:** `en` e `pt-BR`.

### Benefícios práticos
- Aprender vocabulário em contexto real sem pausar o vídeo a cada frase.
- Corrigir legendas adiantadas ou atrasadas em milissegundos sem editar arquivos.
- Manter controle total sobre os dados armazenados no dispositivo (`chrome.storage.local` e `IndexedDB`).

### Mensagem principal e mensagens secundárias
- **Mensagem principal:** *"Duas faixas de legenda simultâneas em players HTML5 compatíveis — 100% local no seu navegador, gratuito e sem telemetria."*
- **Mensagens secundárias:**
  - *"Use faixas nativas do player ou importe seus arquivos `.srt` e `.vtt` com prévia instantânea antes de salvar."*
  - *"Ajuste aparência e sincronização em milissegundos de forma independente para cada idioma."*
  - *"Seus arquivos e preferências nunca saem do seu dispositivo."*

---

## 3. Estrutura da Documentação do Usuário (Chrome Extension `v1.0.0`)

Baseada **exclusivamente** nas funcionalidades reais e comprovadas na versão `1.0.0` (`manifest.json`, `pt-BR.ts`, `STORE_LISTING.md` e `CHROME_PRIVACY_POLICY.md`):

1. **Instalação:** instalação oficial pela Chrome Web Store (após aprovação da Google) e fixação do ícone do SubtitleMe na barra de extensões do navegador.
2. **Primeiro acesso:** abertura do popup clicando no ícone da extensão; escolha do idioma da interface (`en` ou `pt-BR`) em *Configurações → Geral*.
3. **Ativação:** uso do interruptor principal **Ativar SubtitleMe** no popup ou em *Configurações → Geral* (a extensão só inspeciona a aba ativa sob demanda via `activeTab` + `scripting`).
4. **Status do Player e Seleção de legendas:** leitura do badge de status no popup (`Conectado`, `Sem Faixas Nativas`, `Sem Vídeo`, `Reproduzindo`, `Pausado`, `Tela Cheia`). Seleção da faixa nativa (`TextTrack`) ou arquivo local atribuído.
5. **Legendas primária e secundária:** configuração dos idiomas padrão, inversão rápida (*Inverter Principal e Secundária*), ordem de empilhamento (*Principal em cima* ou *Secundária em cima*) e visibilidade independente de cada faixa.
6. **Ajustes de aparência:** personalização em *Configurações → Aparência* com prévia ao vivo: família da fonte, tamanho da fonte, cor da legenda principal, cor da legenda secundária, opacidade do fundo, contorno do texto, sombra projetada, posicionamento vertical (topo/inferior) e espaçamento entre linhas.
7. **Sincronização:** ajuste fino de deslocamento em milissegundos (`primaryOffset` e `secondaryOffset`, onde valores positivos atrasam e negativos adiantam), botão zerar (`0 ms`) e seleção do modo do motor (`requestAnimationFrame` de alta precisão ou `timeupdate` de baixo consumo). *(Nota honesta: atalhos globais de teclado `chrome.commands` são apenas referência visual planejada para versão futura, conforme aviso na aba Atalhos.)*
8. **Importação de arquivos `.srt` e `.vtt`:** em *Configurações → Arquivos Locais* (ou botão *Importar Arquivo*), arrastar e soltar ou selecionar `.srt`/`.vtt`, conferir pré-visualização (contagem de legendas, duração, codificação e avisos do parser), atribuir o idioma e clicar em **Confirmar e Salvar Localmente** (salvo no `IndexedDB` local).
9. **Remoção de arquivos:** desvincular do player, remover arquivos individuais com confirmação ou limpar toda a biblioteca em *Limpar Todas as Legendas Locais* (mantendo preferências), ou remover tudo em *Configurações → Privacidade → Limpar Todos os Dados Locais*.
10. **Solução de problemas:** o que verificar quando o player aparece como `Sem Vídeo`, `Sem Faixas Nativas` ou quando a legenda não aparece em tela cheia.
11. **Limitações conhecidas:** declaração transparente (player controlado com `TextTrack` vs plataformas comerciais com renderizadores proprietários, `<iframe>` cross-origin, renderização em canvas, sem bypass de DRM, tela cheia em container vs `<video>` puro).
12. **Privacidade:** resumo claro das permissões (`storage`, `activeTab`, `scripting`), ausência de rede externa e link para `https://marquinhus0.github.io/SubtitleMe/privacy-policy/`.

---

## 4. FAQ — Chrome Extension `v1.0.0`

### 1. Como funciona o SubtitleMe?
O SubtitleMe detecta players de vídeo `<video>` HTML5 compatíveis na aba ativa quando você aciona a extensão e renderiza duas faixas de legenda simultâneas em uma camada isolada (Shadow DOM) sobre o vídeo — usando faixas nativas (`TextTrack`) expostas pelo player e/ou arquivos `.srt`/`.vtt` importados localmente.

### 2. Como ativar duas legendas?
Abra uma página com um player HTML5 compatível, clique no ícone do SubtitleMe na barra do Chrome, ative **Ativar SubtitleMe** e selecione a **Legenda Principal** e a **Legenda Secundária** (escolhendo faixas nativas disponíveis ou arquivos locais já importados). Você também pode definir idiomas padrão e a ordem de empilhamento em **Configurações → Idiomas**.

### 3. Quais formatos são suportados?
Na versão `1.0.0`, o SubtitleMe suporta importação local de **SubRip (`.srt`)** e **WebVTT (`.vtt`)**, além de faixas HTML5 `TextTrack` expostas pelo player. Formatos `.ass`/`.ssa` não fazem parte da importação da extensão `1.0.0` (estão listados apenas como planejados).

### 4. Como importar legendas?
Abra **Configurações → Arquivos Locais**, arraste e solte um arquivo `.srt` ou `.vtt` (ou clique em **Escolher arquivo**). O SubtitleMe valida o arquivo localmente, exibe uma pré-visualização com contagem de legendas, duração e codificação, permite atribuir o idioma e salva no `IndexedDB` do navegador ao clicar em **Confirmar e Salvar Localmente**.

### 5. Como ajustar a sincronização?
No popup (em **Ajuste rápido de sincronização**) ou em **Configurações → Sincronização**, ajuste independentemente o deslocamento em milissegundos da faixa principal e da faixa secundária. Valores positivos atrasam a legenda; valores negativos adiantam. Também é possível alternar entre o motor de alta precisão (`requestAnimationFrame`) e o modo de baixo consumo (`timeupdate`).

### 6. Onde os arquivos são armazenados?
Suas preferências (idiomas, aparência, offsets) ficam salvas em `chrome.storage.local` no seu navegador, e os arquivos `.srt`/`.vtt` importados ficam armazenados exclusivamente no `IndexedDB` local (`subtitleme-local-subtitles`) do seu dispositivo.

### 7. A extensão envia legendas para servidores?
**Não.** A extensão realiza zero requisições de rede externas (`fetch`, `XMLHttpRequest`, `WebSocket`, `sendBeacon`), não exige conta, não possui backend e não contém analytics ou telemetria. Todo o parsing, sincronização e armazenamento ocorre localmente no seu navegador.

### 8. Funciona em qualquer plataforma?
**Não.** O SubtitleMe v1.0.0 foi validado em players HTML5 `<video>` controlados que expõem `TextTrack` padrão e por importação local `.srt`/`.vtt`. Plataformas comerciais de streaming (como Netflix, YouTube, Prime Video, Disney+ e HBO Max) **não foram validadas** e frequentemente usam renderizadores proprietários fora de `TextTrack`. Players dentro de `<iframe>` cross-origin e legendas desenhadas em `<canvas>` também não são suportados para captura nativa na v1.0.0.

### 9. Por que algumas legendas não aparecem?
Os motivos mais comuns são: (a) o player exibe `Sem Faixas Nativas` porque não expõe `TextTrack` padrão no DOM — nesse caso, importe um arquivo `.srt` ou `.vtt` local; (b) o vídeo está dentro de um `<iframe>` cross-origin ou em página interna do navegador (`chrome://`); (c) a visibilidade de uma das faixas foi desativada nos controles rápidos; ou (d) o vídeo foi colocado em tela cheia diretamente no elemento `<video>` puro em vez do container do player.

### 10. Como remover dados locais?
Para remover apenas arquivos de legenda importados, acesse **Configurações → Arquivos Locais** e remova itens individuais ou clique em **Limpar Todas as Legendas Locais**. Para apagar todas as preferências e legendas armazenadas, acesse **Configurações → Privacidade → Limpar Todos os Dados Locais**.

---

## 5. Estratégia de Marketing (Pré-Lançamento / Pós-Aprovação CWS)

- **Posicionamento de lançamento:** ferramenta gratuita, local-first e sem telemetria para aprender idiomas assistindo a vídeos HTML5 com duas legendas simultâneas — transparência radical sobre o escopo real da `v1.0.0` (players HTML5 compatíveis + importação local `.srt`/`.vtt`, sem promessas irreais sobre streamings com DRM).
- **Público prioritário:**
  1. Comunidades de aprendizado de idiomas (inglês, espanhol, japonês, alemão, francês, português).
  2. Entusiastas de software open-source / privacidade digital (MIT, zero telemetria, Manifest V3 mínimo).
  3. Usuários que já conhecem o SubtitleMe Stremio Addon (`v1.0.1`) e querem experiência similar no navegador com arquivos locais ou players HTML5 abertos.
- **Canais de divulgação (a acionar somente após aprovação na CWS):**
  - Chrome Web Store (listagem bilíngue `en` / `pt-BR` otimizada) + GitHub Release / `README.md` + Landing Page (`https://marquinhus0.github.io/SubtitleMe/`).
  - Reddit: `r/languagelearning`, `r/chrome_extensions`, `r/opensource`, `r/privacy`.
  - LinkedIn e X/Twitter (build-in-public: arquitetura Manifest V3 sem telemetria + Shadow DOM).
  - Comunidades e fóruns de estudantes de idiomas no Discord.
- **Plano de lançamento em 3 momentos (após aprovação da Google):**
  1. **Dia 0 (Aprovação CWS):** atualizar landing page com link oficial da Chrome Web Store, linkar `./privacy-policy/` no rodapé e validar todos os links públicos.
  2. **Dias 1–7 (Onda Técnica & Open Source):** publicação no GitHub, LinkedIn/X e comunidades `r/chrome_extensions` / `r/opensource` destacando privacidade local-first e permissões mínimas.
  3. **Dias 8–30 (Onda Aprendizado de Idiomas):** demonstrações práticas de uso com `.srt`/`.vtt` locais, sincronização independente e estudo ativo de idiomas em `r/languagelearning` e grupos de estudo.
- **Ideias de demonstração (curtas, 20–45s):**
  1. *Importação local `.srt`/`.vtt` com pré-visualização* → exibindo duas legendas simultâneas em player HTML5 de teste/aula.
  2. *Ajuste de sincronização em tempo real (`±ms`)* → corrigindo uma legenda secundária atrasada sem reiniciar o vídeo.
  3. *Auditoria de privacidade no DevTools (aba Network vazia)* → provando zero requisições externas durante o uso.
- **Rascunhos de publicações sociais (prontos para uso pós-aprovação):**
  - **LinkedIn / X (PT-BR):** *"Acaba de sair na Chrome Web Store a v1.0.0 da extensão SubtitleMe: duas legendas simultâneas em players HTML5 compatíveis ou com seus próprios arquivos .srt/.vtt. Sem conta, sem servidores externos e zero telemetria — só storage, activeTab e scripting."*
  - **Reddit `r/languagelearning` (EN):** *"I built SubtitleMe (v1.0.0, MIT, zero telemetry) to show two subtitle tracks at once on compatible HTML5 players or with local .srt/.vtt files. Honest note: commercial DRM streaming sites aren't supported natively in v1.0, it works on standard TextTrack HTML5 players and local subtitle imports."*

---

## 6. Calendário de Conteúdo (30 Dias Pós-Aprovação)

| Período | Canal | Tema / Entregável | Objetivo |
| :--- | :--- | :--- | :--- |
| **Dia 1** | Landing Page + GitHub | Atualização da landing page com badge/URL da CWS e atualização do `README.md` | Consolidar fonte oficial única |
| **Dia 2** | LinkedIn / X | Post de anúncio oficial (`v1.0.0` publicada + foco em aprendizado + privacidade) | Alcance inicial na rede do autor |
| **Dia 4** | Reddit (`r/chrome_extensions`) | Apresentação técnica (Manifest V3 mínimo, Shadow DOM, IndexedDB) | Feedback técnico e primeiros usuários |
| **Dia 7** | X / LinkedIn | Clipe curto (30s): importando `.srt`/`.vtt` local com pré-visualização instantânea | Mostrar valor imediato mesmo sem `TextTrack` |
| **Dia 10** | Reddit (`r/languagelearning`) | Guia prático: como usar duas legendas sem virar muleta (ordem e visibilidade) | Atrair público-alvo principal |
| **Dia 14** | GitHub / X | Bastidores de privacidade: aba *Network* zerada + explicação de `activeTab`/`scripting` | Reforçar confiança e transparência |
| **Dia 18** | LinkedIn / Discord | Demonstração de sincronização independente (`±ms`) e motor `rAF` vs `timeupdate` | Destacar diferencial técnico |
| **Dia 22** | Reddit (`r/opensource`) | Arquitetura monorepo (shared `subtitle-parser` + `subtitle-core` entre Stremio e Chrome) | Engajar comunidade dev |
| **Dia 26** | X / LinkedIn | Compilado de dúvidas reais da semana 1–3 + link para o FAQ | Reduzir atrito e melhorar avaliação |
| **Dia 30** | GitHub Discussions / Issues | Retrospectiva de 30 dias (métricas da CWS, bugs reportados e roadmap `v1.0.x`/`v1.1`) | Planejar próxima iteração baseada em feedback |

---

## 7. Métricas (100% Sem Telemetria na Extensão)

Todas as métricas abaixo são coletadas **exclusivamente pelos painéis nativos da Chrome Web Store e do GitHub**, preservando zero rastreamento dentro da extensão e zero cookies/analytics na landing page:

| Indicador | Fonte de medição | Meta inicial de acompanhamento (30 dias) |
| :--- | :--- | :--- |
| **Visualizações da listagem** | Chrome Web Store Developer Dashboard | Medir funil de descoberta orgânica por idioma (`en` vs `pt-BR`) |
| **Instalações e desinstalações semanais** | Chrome Web Store Developer Dashboard | Acompanhar taxa de conversão *visita → instalação* e retenção líquida |
| **Usuários ativos semanais (agregado CWS)** | Chrome Web Store Developer Dashboard | Indicador nativo do Chrome sem código de tracking |
| **Avaliações e nota média** | Chrome Web Store Reviews | Meta qualitativa: responder 100% das avaliações e manter transparência sobre limitações |
| **Feedback e problemas reportados** | GitHub Issues + e-mail de suporte CWS | Classificar entre *dúvida de uso*, *player sem TextTrack* e *bug reproduzível* |
| **Cliques / tráfego de referência** *(opcional)* | GitHub Traffic (`Views` / `Referrers`) | Acompanhar apenas contagens agregadas nativas do GitHub, sem adicionar scripts na landing page |

---

## 8. Melhorias Recomendadas (Priorizadas para Pós-Aprovação)

1. **P0 — Alinhar a Landing Page para dois produtos (`Stremio Addon v1.0.1` + `Chrome Extension v1.0.0`):** atualizar `siteContent.ts`, `HeroSection.vue`, `InstallSection.vue` e `FAQ_ITEMS` assim que a CWS aprovar a publicação.
2. **P0 — Expor link direto para a Política de Privacidade da Extensão (`./privacy-policy/`):** adicionar no `SiteFooter.vue` e na `PrivacySection.vue`.
3. **P1 — Internacionalização (`en` / `pt-BR`) na Landing Page:** alinhar com a listagem bilíngue da Chrome Web Store.
4. **P1 — Publicar página dedicada de Guia do Usuário e FAQ da Extensão Chrome** (baseada nas Seções 3 e 4 deste documento) em `docs/CHROME_USER_GUIDE.md` ou na própria landing page.
5. **P2 — Harmonizar visualmente `privacy-policy/index.html`** com o sistema **Dual Track Sync** (Obsidian `#070B09` + Emerald/Mint) em uma atualização futura, sem tocar no conteúdo jurídico já aprovado.

---

## 9. Dependências da Aprovação da Google (Chrome Web Store)

Nenhuma ação pública de marketing ou atualização de link oficial deve ocorrer antes dos marcos abaixo:

- [ ] **Aprovação formal da submissão `1.0.0`** na Chrome Web Store (status atual: em análise).
- [ ] **Geração da URL pública oficial da listagem** (`https://chromewebstore.google.com/detail/...`).
- [ ] **Validação da instalação limpa pela loja** (baixar diretamente da CWS em perfil limpo e testar popup, opções e importação `.srt`/`.vtt`).
- [ ] **Verificação do link de Política de Privacidade** (`https://marquinhus0.github.io/SubtitleMe/privacy-policy/`) funcionando a partir da página publicada na CWS.

---

## 10. Próximas Sprints Recomendadas

1. **Sprint 24.1 — Publicação & Atualização da Landing Page (Pós-Aprovação CWS):** inserir URL oficial da Chrome Web Store, link `./privacy-policy/`, guia/FAQ da extensão Chrome na landing page e publicar via GitHub Pages.
2. **Sprint 24.2 — Execução do Lançamento Público (Onda 1 & 2):** executar o plano de divulgação e monitoramento de 30 dias com base apenas em métricas agregadas da CWS e GitHub Issues.
3. **Sprint 25.0 — Evolução Baseada em Feedback (`v1.0.x` / `v1.1.0`):** avaliar suporte a atalhos `chrome.commands`, melhorias de detecção de containers fullscreen e eventuais ajustes solicitados pelos primeiros usuários.
