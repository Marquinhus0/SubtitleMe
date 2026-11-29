# Sprint 28.3 — Netflix Native Subtitle Feasibility

## 1. Resumo executivo

A investigação técnica real realizada na **Netflix** (`netflix.com/watch/...`) no Google Chrome Stable (`Chrome/158.0.0.0`, Windows 11, em `2026-11-28`) demonstra que a captura e exibição simultânea de **duas faixas de legendas nativas** da plataforma utilizando exclusivamente interfaces públicas, estáveis e permitidas do navegador é **não viável (`Classe C`)**.

Mesmo com a legenda nativa explicitamente ativada e visível na tela durante a reprodução:

- `video.textTracks.length === 0` (`textTracksCount: 0`).
- Nenhum elemento `<track>` existe no DOM (`totalTrackElementsInDoc: 0`, `trackElements: 0`).
- As legendas nativas são renderizadas via overlay proprietário no DOM (`div.player-timedtext` / `div.player-timedtext-text-container`), expondo apenas o fragmento visual instantâneo da fala atual (`textLen: 45`, dividido em duas linhas de `22` e `23` caracteres), sem lista de cues, sem timestamps (`startTime`/`endTime`), sem metadados de idioma e sem acesso a uma segunda faixa nativa.
- A interface da Netflix permite ativar **somente 1 legenda nativa por vez** (confirmado em observação real).

Por outro lado, o elemento `<video>` principal (`1536×730`, `readyState: 4`, `currentTime: 531`, `duration: 1364`, `playbackRate: 1`) encontra-se diretamente acessível no DOM do frame principal dentro do contêiner `div.watch-video--player-view`, o que confirma que **overlay local independente (`.srt`/`.vtt`)** e **Modo Híbrido** (1 legenda nativa da Netflix + 1 legenda local via SubtitleMe) são estruturalmente viáveis sem violar nenhuma restrição de segurança ou privacidade.

Com este resultado, **3 de 3** grandes plataformas OTT investigadas com evidência real (**Prime Video**, **Max** e **Netflix**) confirmaram o mesmo padrão arquitetural: **`Classe C`** para captura dupla de legendas nativas via APIs públicas.

---

## 2. Objetivo

Avaliar, por meio de auditoria arquitetural e observação direta read-only em ambiente real de reprodução da **Netflix**, se é tecnicamente viável capturar e exibir **duas faixas de legendas nativas simultâneas** disponibilizadas pela própria plataforma, sem depender de:

- Upload manual de `.srt` ou `.vtt`.
- Traduções externas ou serviços externos de legendas.
- Backend próprio.
- Interceptação de rede (`fetch`/`XHR`/manifestos), injeção em `world: MAIN`, monkey-patching de objetos globais, bypass de DRM ou novas permissões de extensão.

---

## 3. Ambiente de testes

| Parâmetro | Valor observado |
|---|---|
| **Data da observação** | `2026-11-28` |
| **Sistema Operacional** | Windows 11 |
| **Navegador** | Google Chrome Stable (`Chrome/158.0.0.0`) |
| **Plataforma testada** | Netflix (`netflix.com/watch/...`) |
| **Runtime local** | Node.js `v24.19.0`, Corepack pnpm `12.21.0` |
| **Extensão SubtitleMe** | Manifest V3 (`storage`, `activeTab`, `scripting`) — sem alterações nesta sprint |
| **Método de coleta** | Inspeção read-only via DevTools Console durante reprodução real com legenda nativa ativada e visível |
| **Observação de ambiente** | Usuário confirmou desativação das extensões para o teste; o console ainda exibiu logs residuais de sessão anterior de uma extensão de terceiros (`netflix-subtitle-sniffer.js` / `intersub`), o que foi considerado na análise como evidência indireta de que abordagens de terceiros recorrem a sniffing de descritores privados (prática proibida no SubtitleMe). |

---

## 4. Estado Git inicial

- **Branch anterior**: `sprint-28-2-max-native-subtitle-feasibility`
- **Branch criada para a Sprint 28.3**: `sprint-28-3-netflix-native-subtitle-feasibility`
- **HEAD base**: `d3e62f2119472f526222be1e343a29f109b6df1b`
- **Artefatos anteriores preservados**:
  - `docs/SPRINT_28_1_1_NATIVE_SUBTITLE_FEASIBILITY.md` (presente e intacto)
  - `docs/SPRINT_28_2_MAX_NATIVE_SUBTITLE_FEASIBILITY.md` (presente e intacto)
  - `dist/release/subtitleme-chrome-v1.0.0.zip` — SHA-256 `1AD6F228390B3CE17E77A4A863BABD2655D281F9F4B3A7AEC01D58DDC9DC0F99` (intacto)
  - `dist/release/subtitleme-stremio-v1.0.1.tar.gz` — SHA-256 `AE0C27694B609C9585266AF4A8F72F55A9E1412E78A58A1BE2C6061A08B40E5D` (intacto)

---

## 5. Auditoria arquitetural

A arquitetura atual do SubtitleMe (`apps/chrome-extension/src/content/`) foi auditada para verificar prontidão frente à captura de legendas nativas:

| Componente | Papel atual | Compatibilidade com Netflix |
|---|---|---|
| `PlayerDetector` | Identifica o `<video>` ativo por visibilidade, `readyState` e `duration`, com suporte a Open Shadow DOM e iframes same-origin | **Compatível** — detecta o `<video>` principal (`1536×730`, `readyState: 4`, `duration: 1364`) diretamente no DOM principal |
| `NativeTextTrackAdapter` | Lê faixas nativas exclusivamente via `video.textTracks` e `TextTrack.cues` | **Sem faixas expostas** — Netflix retorna `video.textTracks.length === 0` mesmo com legenda ativa |
| `TrackManager` | Gerencia dois slots independentes de legendas (primária e secundária) com sincronização | **Pronto estruturalmente** — requer fontes com lista de cues + timestamps para alimentar os dois slots |
| `MediaSyncController` | Sincroniza o tempo de reprodução com `video.currentTime`, `playbackRate`, `play`/`pause`/`seeked` | **Compatível** — propriedades padrão de `<video>` estão acessíveis e responsivas |
| `OverlayManager` & `ShadowRenderer` | Renderiza overlay isolado em Shadow DOM, com suporte a fullscreen | **Estruturalmente viável** para overlay local (`.srt`/`.vtt`) ou modo híbrido, pendente de validação funcional dedicada em fullscreen da Netflix |

---

## 6. Identificação do player

Na reprodução real observada em `netflix.com/watch/...`:

- **Quantidade de elementos `<video>`**: `1` elemento ativo no documento principal.
- **Dimensões e estado do `<video>`**:
  - `w: 1536`, `h: 730`
  - `readyState: 4` (`HAVE_ENOUGH_DATA`)
  - `paused: true` (pausado no instante da captura)
  - `currentTime: 531`
  - `duration: 1364`
  - `playbackRate: 1`
- **Hierarquia de ancestrais observada**:
  1. `div#70273997` (ID dinâmico associado ao título)
  2. `div`
  3. `div.default-ltr-iqcdef-cache-18tyyic`
  4. `div.active.default-ltr-iqcdef-cache-fntwn3`
  5. `div.watch-video--player-view`
- **Shadow DOM e iframes**:
  - `openShadows: 5`
  - `iframes: 1` (o `<video>` principal está no top-frame, não dentro de iframe cross-origin)
- **Controles de áudio e legenda**:
  - Botão `button.default-ltr-iqcdef-cache-1enhvti` com atributo `data-uia="control-audio-subtitle"` (`uia: "control-audio-subtitle"`).

---

## 7. Investigação das legendas nativas

Evidência JSON real coletada via inspeção read-only no Chrome Stable (`Chrome/158.0.0.0`) com legenda nativa ligada e visível na tela:

```json
{
  "chrome": "Chrome/158.0.0.0",
  "totalTrackElementsInDoc": 0,
  "videos": [
    {
      "w": 1536,
      "h": 730,
      "readyState": 4,
      "paused": true,
      "currentTime": 531,
      "duration": 1364,
      "playbackRate": 1,
      "textTracksCount": 0,
      "textTracks": [],
      "trackElements": 0,
      "ancestors": [
        "div#70273997",
        "div",
        "div.default-ltr-iqcdef-cache-18tyyic",
        "div.active.default-ltr-iqcdef-cache-fntwn3",
        "div.watch-video--player-view"
      ]
    }
  ],
  "openShadows": 5,
  "iframes": 1,
  "captionNodes": [
    { "tag": "div", "cls": "player-timedtext", "uia": null, "hasText": true, "textLen": 45 },
    { "tag": "div", "cls": "player-timedtext-text-container", "uia": null, "hasText": true, "textLen": 22 },
    { "tag": "div", "cls": "player-timedtext-text-container", "uia": null, "hasText": true, "textLen": 23 },
    { "tag": "button", "cls": "default-ltr-iqcdef-cache-1enhvti", "uia": "control-audio-subtitle", "hasText": false, "textLen": 0 }
  ]
}
```

### Análise dos achados

1. **Zero faixas via API HTML5 padrão**: `video.textTracks` permanece completamente vazio (`textTracksCount: 0`) e não há elementos `<track>` no DOM (`totalTrackElementsInDoc: 0`, `trackElements: 0`).
2. **Renderer proprietário no DOM**: O texto da legenda ativa é desenhado em contêineres proprietários `div.player-timedtext` contendo filhos `div.player-timedtext-text-container` (no instante observado, duas linhas de `22` e `23` caracteres totalizando `45` caracteres).
3. **Sem acesso a faixas inativas**: Nenhuma interface pública expõe as demais faixas de legenda disponíveis para o título.
4. **Evidência complementar do ecossistema**: Logs residuais no console de uma extensão de terceiros (`netflix-subtitle-sniffer.js` / `intersub`) indicam que extensões que oferecem dual subtitles nativos na Netflix recorrem a sniffing de descritores internos e URLs de legendas (`Received URLs of video ... subtitles in 7 languages`), técnica baseada em interceptação/inspeção de rede privada e estritamente vedada pelas diretrizes de segurança, privacidade e conformidade do SubtitleMe.

---

## 8. Idiomas disponíveis

- **Via APIs públicas (`video.textTracks` / `<track>`)**: **0 idiomas listados** (`textTracks: []`).
- **Via UI nativa da Netflix**: Os idiomas existem no menu acionado por `button[data-uia="control-audio-subtitle"]`, porém o menu é efêmero (renderizado sob demanda ao abrir o popover) e permite seleção de **apenas 1 idioma de legenda por vez** (confirmado pelo usuário: `"somente 1 legenda por vez"`).
- **Implicação**: Não é possível enumerar nem ativar programaticamente duas faixas de idioma nativas via API pública.

---

## 9. Acesso aos textos

- **Faixa ativa única**: O texto instantâneo atualmente exibido na tela aparece no DOM dentro de `div.player-timedtext` / `div.player-timedtext-text-container`.
- **Faixas inativas / segunda faixa**: **Inacessíveis** via DOM público ou `HTMLMediaElement`.
- **Histórico ou cues futuros**: **Inacessíveis** — o DOM exibe apenas o cue renderizado no instante atual e o descarta/substitui na fala seguinte.

---

## 10. Acesso aos timestamps

- **`startTime` / `endTime` por cue**: **Indisponíveis**.
- Como `video.textTracks` é vazio, não há objetos `VTTCue` ou `TextTrackCue` expostos.
- Os nós `div.player-timedtext-text-container` contêm apenas marcação visual/textual efêmera, sem atributos de tempo inicial ou final.

---

## 11. Possibilidade de duas faixas

**Não viável via interfaces públicas.**

Para entregar duas legendas nativas simultâneas seria necessário:
1. Obter os dados (texto + timestamps) de pelo menos uma faixa adicional que **não está selecionada** na UI da Netflix; ou
2. Ativar simultaneamente duas faixas nativas no player da Netflix.

Nenhuma das duas condições existe nas interfaces públicas da Netflix:
- O player suporta apenas **1 legenda nativa ativa por vez**.
- `video.textTracks` não expõe nenhuma faixa (nem ativa, nem inativa).
- O DOM (`div.player-timedtext`) renderiza exclusivamente a fala instantânea da única legenda ativa.

Alternativas que dependeriam de interceptação de requisições de rede (DFXP/TTML/WebVTT), `world: MAIN` ou acesso a APIs internas do player Cadence/Netflix violam as restrições do projeto e não são adotadas.

---

## 12. Sincronização

- **Sincronização do `<video>` para overlay local / híbrido**: **Viável**. O elemento `<video>` expõe normalmente `currentTime`, `duration`, `playbackRate`, `paused` e eventos de mídia HTML5, compatíveis com o `MediaSyncController` do SubtitleMe.
- **Sincronização de duas faixas nativas**: **Não aplicável**, pois não há segunda faixa nativa acessível nem timestamps de cues nativos disponíveis.

---

## 13. Ciclo de vida

- A Netflix opera como uma SPA (Single Page Application) sob `netflix.com/watch/<id>`, com IDs de contêiner dinâmicos (ex.: `div#70273997`) e classes utilitárias com hash (`default-ltr-iqcdef-cache-*`).
- Em uma eventual futura implementação de **NetflixAdapter para Overlay Local / Modo Híbrido**, o ciclo de vida exigirá:
  - Detecção estável ancorada em `div.watch-video--player-view` e no elemento `<video>` ativo (`readyState >= 1`, `duration > 0`), evitando dependência de classes com hash.
  - Re-detecção em troca de episódio (auto-play / Next Episode) via observação de navegação SPA e mutação do elemento `<video>`.
  - Tratamento de posicionamento do overlay para não colidir com `div.player-timedtext` (no Modo Híbrido) e para permanecer visível em fullscreen.

---

## 14. Prova de conceito, se possível

**Não aplicável para duas faixas nativas.**

Como `video.textTracksCount === 0`, `totalTrackElementsInDoc === 0` e a UI nativa aceita somente 1 legenda por vez, não existe interface pública válida para construir uma PoC de captura dupla de legendas nativas na Netflix sem violar as restrições de segurança e conformidade (sem network sniffing, sem `world: MAIN`, sem monkey-patching).

---

## 15. Limitações

1. **Ausência total de `TextTrack` HTML5**: `video.textTracks` permanece vazio durante toda a reprodução.
2. **Renderer proprietário fechado**: `div.player-timedtext` expõe apenas o texto visual instantâneo da única faixa ativa, sem cues futuros nem timestamps.
3. **Seleção exclusiva na UI**: A Netflix permite apenas 1 faixa de legenda nativa ativa por vez.
4. **Classes CSS ofuscadas/hasheadas**: Classes como `default-ltr-iqcdef-cache-*` podem mudar entre deploys da Netflix; apenas seletores semânticos como `div.watch-video--player-view`, `div.player-timedtext` e `data-uia="control-audio-subtitle"` oferecem maior estabilidade relativa.
5. **Restrições de conformidade**: Captura de legendas via interceptação de rede ou APIs internas do player não é aceitável pela política de segurança/privacidade do SubtitleMe e pelas diretrizes da Chrome Web Store.

---

## 16. Classificação A/B/C/D

### Classificação definitiva para Netflix (duas faixas nativas via interfaces públicas): **`C — Não viável`**

| Critério | Resultado observado na Netflix |
|---|---|
| `video.textTracks` exposto | **Não** (`0` faixas) |
| Elementos `<track>` no DOM | **Não** (`0` elementos) |
| Múltiplas faixas nativas simultâneas na UI | **Não** (somente 1 legenda por vez) |
| Acesso a texto + timestamps de 2 faixas via API pública | **Não** |
| Acesso ao `<video>` para overlay local / Modo Híbrido | **Sim** (`1536×730`, `readyState: 4`, `currentTime: 531`, `duration: 1364`) |
| **Classificação final (Dual Native)** | **`C — Não viável`** |

### Panorama consolidado até a Sprint 28.3

| Plataforma | `textTracks` | Renderer nativo observado | Seleção simultânea na UI | Classificação Dual Native | Overlay Local / Híbrido |
|---|---|---|---|---|---|
| **Prime Video** (Sprint 28.1.1) | `0` | `span.atvwebplayersdk-captions-text` | 1 por vez | **`C — Não viável`** | Viável (`#dv-web-player`) |
| **Max** (Sprint 28.2) | `0` | `div[data-testid="caption_renderer_overlay"]` | 1 por vez | **`C — Não viável`** | Viável (`Fuse-Web-Play`) |
| **Netflix** (Sprint 28.3) | `0` | `div.player-timedtext` | 1 por vez | **`C — Não viável`** | Viável (`div.watch-video--player-view`) |

---

## 17. Segurança e privacidade

- **Zero alteração em permissões**: O `manifest.json` permanece restrito a `storage`, `activeTab` e `scripting`.
- **Zero interceptação de rede**: Nenhuma requisição de manifesto, licença DRM ou arquivo de legenda da Netflix foi ou será interceptada.
- **Zero injeção em `world: MAIN` ou monkey-patching**: Nenhum objeto global da página foi modificado.
- **Coleta estritamente read-only**: O diagnóstico utilizou exclusivamente leitura de propriedades DOM/HTMLMediaElement padrão, sem extração de credenciais, cookies, tokens ou conteúdo protegido.

---

## 18. Testes executados

| Verificação | Escopo | Resultado |
|---|---|---|
| Integridade Git e branch isolada | Criação de `sprint-28-3-netflix-native-subtitle-feasibility` a partir de `d3e62f2119472f526222be1e343a29f109b6df1b` preservando working tree | **PASS** |
| Integridade de releases | Validação de SHA-256 de `subtitleme-chrome-v1.0.0.zip` e `subtitleme-stremio-v1.0.1.tar.gz` | **PASS** |
| Auditoria arquitetural | Revisão de `PlayerDetector`, `NativeTextTrackAdapter`, `TrackManager`, `MediaSyncController` e `OverlayManager` | **PASS** |
| Observação real na Netflix | Inspeção read-only em `Chrome/158.0.0.0` (Windows 11) com legenda nativa ativa e visível | **PASS (Evidência conclusiva: Classe C)** |

> Nenhum código de produção foi modificado nesta sprint, mantendo intactos os resultados anteriores de unit tests (`47/47`, `244 passed | 1 skipped`), E2E (`11/11`) e QA Lab (`22/22`).

---

## 19. Testes pendentes

- Validação funcional real de **Overlay Local (`.srt`/`.vtt`)** e **Modo Híbrido** (1 legenda nativa da Netflix + 1 legenda local via SubtitleMe) em reprodução normal, fullscreen e troca de episódio na Netflix (caso aprovado na próxima fase).
- Observação real equivalente em **Disney+** e **Apple TV+** (caso o produto decida completar a pesquisa nas demais plataformas da matriz antes de consolidar a estratégia final).

---

## 20. Recomendação para a próxima sprint

Com **3 de 3** principais serviços de streaming (**Prime Video**, **Max** e **Netflix**) comprovadamente classificados como **`Classe C — Não viável`** para captura simultânea de duas legendas nativas via APIs públicas do navegador, a evidência técnica já estabelece um padrão estrutural claro do mercado OTT DRM: players comerciais não expõem faixas de legenda via `HTMLMediaElement.textTracks` e restringem a UI a uma legenda ativa por vez.

### Opções recomendadas para decisão do proprietário do projeto

1. **Opção A (Recomendada — Pivot de Produto para Valor Imediato): Modo Híbrido + Overlay Local Universal (`C2`) em Prime Video, Max e Netflix**
   - Aproveitar o fato comprovado nas 3 plataformas de que o elemento `<video>` (`currentTime`, `duration`, `playbackRate`) é acessível no DOM principal.
   - Entregar uma experiência limpa, 100% compatível com Manifest V3 e sem riscos de quebra/CWS: o usuário mantém a **1ª legenda nativa** da própria plataforma e carrega a **2ª legenda local (`.srt`/`.vtt`)** no SubtitleMe (ou carrega **2 legendas locais** simultâneas), com posicionamento inteligente para não sobrepor os contêineres nativos (`atvwebplayersdk-captions-text`, `caption_renderer_overlay`, `player-timedtext`).
2. **Opção B (Completar Pesquisa OTT): Sprint 28.4 — Disney+ / Apple TV+ Native Subtitle Feasibility**
   - Executar a mesma investigação read-only em Disney+ e/ou Apple TV+ antes de encerrar o ciclo de pesquisa de legendas nativas, para fechar 100% da matriz com evidência real.

> Nenhuma implementação definitiva será iniciada sem aprovação explícita do proprietário do projeto.
