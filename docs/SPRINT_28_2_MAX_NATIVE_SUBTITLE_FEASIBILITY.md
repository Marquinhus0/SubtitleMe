# SubtitleMe — Sprint 28.2: Max Native Subtitle Feasibility

**Data:** 2026-11-28  
**Branch:** `sprint-28-2-max-native-subtitle-feasibility` (HEAD `d3e62f2119472f526222be1e343a29f109b6df1b`, preservando o working tree das Sprints 28.1 e 28.1.1)  
**Classificação Final (2 faixas nativas simultâneas via interface pública):** **`C — Não viável`**

---

## 1. Resumo Executivo

A investigação observacional real no **Max** (`Chrome/158.0.0.0`, Windows 11) com uma legenda nativa **ativamente ligada e visível na tela** comprovou dois fatos centrais:
1. O player web do Max (`Fuse-Web-Play`) **não** expõe marcadores DOM públicos do Shaka UI (`shakaContainerCount: 0`), embora exponha o elemento `<video>` ativo (`readyState: 4`) diretamente no documento principal (`#layer-root-player-screen`).
2. Mesmo com legenda nativa visível na tela, `video.textTracks.length === 0` e `<track>` no documento `=== 0`. O serviço renderiza apenas o texto visual instantâneo de **uma única legenda** em `div[data-testid="caption_renderer_overlay"]` e permite selecionar **somente uma legenda por vez**.

Conclusão objetiva: **Classificação `C — Não viável`** para captura simultânea de duas faixas nativas por interfaces públicas disponíveis. O overlay local independente `.srt`/`.vtt` (`C2`) e o modo híbrido permanecem estruturalmente viáveis.

---

## 2. Objetivo

Determinar, com base em observação real no Max no Chrome Stable, se existem interfaces públicas e acessíveis que permitam descobrir, ler textos e timestamps, sincronizar e apresentar **duas faixas nativas simultâneas** sem upload local, sem tradução externa, sem interceptação de rede, sem `world: MAIN` e sem novas permissões.

---

## 3. Ambiente de Testes

- **Data / Horário:** 2026-11-28 (~18:18 BRT)
- **Navegador:** Google Chrome Stable `Chrome/158.0.0.0`
- **Sistema Operacional:** Windows 11
- **Estado da extensão SubtitleMe:** Manifest V3 (`storage`, `activeTab`, `scripting`), sem alterações de código nesta sprint
- **Extensões de terceiros:** Proprietário confirmou desativação para o teste *(nota: logs residuais de aba anterior de `hbo-max-subtitle-sniffer.js` / `intersub` apareciam no histórico do Console antes da coleta, registrando incidentalmente que extensões desse tipo interceptam requisições privadas `CMS` e `playbackInfo`)*
- **Conteúdo:** Reprodução legítima autenticada pelo proprietário (nenhum dado pessoal registrado)

---

## 4. Estado Git Inicial

- Branch anterior: `sprint-28-1-prime-video-pilot` → criada branch isolada `sprint-28-2-max-native-subtitle-feasibility` (`HEAD d3e62f2119472f526222be1e343a29f109b6df1b`).
- Alterações das Sprints 28.1 e 28.1.1 preservadas integralmente sem commits, resets ou descartes.
- Releases intactos: `v1.0.0` (`1AD6F228...`) e `v1.0.1` (`AE0C2769...`).

---

## 5. Auditoria da Arquitetura & `ShakaPlayerAdapter` (Fase 2)

- `ShakaPlayerAdapter` (`apps/chrome-extension/src/content/adapters/shaka-adapter.ts`):
  - Identifica Shaka exclusivamente por DOM público (`.shaka-video-container`, `[data-shaka-player-container]`, `[data-shaka-player]`).
  - Delega extração de faixas a `NativeTextTrackAdapter` (`video.textTracks`) e sinaliza `'custom-caption-renderer'` quando `.shaka-text-container` existe sem cues nativas.
  - **Resultado no Max real:** `shakaContainerCount === 0`, logo `ShakaPlayerAdapter` **não** casa com o DOM de produção do Max (`Fuse-Web-Play`); a seleção recai corretamente no fallback `NativeTextTrackAdapter` (`html5-generic`).
- Distinção confirmada:
  - *Identificação do player* ≠ *identificação das faixas* ≠ *acesso aos textos* ≠ *acesso aos timestamps* ≠ *renderização simultânea de 2 faixas*.
  - `TrackManager` (`subtitle-core`) suporta 2 faixas independentes, mas depende de uma fonte legítima que entregue textos e timestamps.

---

## 6. Identificação do Player (Evidência Real no Max)

```json
{
  "chrome": "Chrome/158.0.0.0",
  "totalTrackElementsInDoc": 0,
  "shakaContainerCount": 0,
  "videos": [
    {
      "w": 1536,
      "h": 730,
      "readyState": 4,
      "paused": true,
      "currentTime": 623,
      "duration": 4497,
      "playbackRate": 1,
      "textTracksCount": 0,
      "textTracks": [],
      "trackElements": 0,
      "ancestors": [
        "div.PlayerRootContainer-Fuse-Web-Play__sc-50072596-0.StyledPlayerContainer-Fuse-Web-Play__sc-52d81a56-1",
        "div.StyledPlayerShrinkTransitionContainer-Fuse-Web-Play__sc-52d81a56-0.FIJNB",
        "div#layer-root-player-screen.StyledLayerRoot-Fuse-Web-Play__sc-9333760e-0",
        "div#app-root.border-tokens.spacer-tokens.font-english-like"
      ]
    }
  ],
  "openShadows": 5,
  "iframes": 8
}
```

- O vídeo ativo (`1536×730`, `readyState: 4`, `currentTime: 623`, `duration: 4497`) está diretamente no documento principal dentro de `#layer-root-player-screen` (fora dos `8` iframes auxiliares e fora de Closed Shadow DOM).

---

## 7. Investigação das Legendas Nativas

- `video.textTracks.length === 0` e `<track>` no documento `=== 0`, mesmo com legenda nativa ativa e visível na tela.
- A legenda visível é renderizada em `div[data-testid="caption_renderer_overlay"]` > `div.CaptionWindow-Fuse-Web-Play__...` (`hasText: true`, `textLen: 52`).

---

## 8. Idiomas Disponíveis

- Os idiomas constam apenas como itens visuais do menu do player (ex.: ícones `data-testid="player-ux-text-track-check-en-US-closedcaptions"`, `pt-BR-subtitles`, `pt-BR-closedcaptions`, `es-419-subtitles`, `es-419-closedcaptions`), sem exposição de objetos `TextTrack` correspondentes no navegador.

---

## 9. Acesso aos Textos

- Apenas o texto visual instantâneo da **única** legenda ativa aparece no DOM (`caption_renderer_overlay`).
- Não existe estrutura pública com a lista completa de cues ou com o texto de uma segunda faixa.

---

## 10. Acesso aos Timestamps

- **Indisponível** por interfaces públicas: `caption_renderer_overlay` não expõe `startTime`/`endTime` nem cues futuras.
- O relógio do `<video>` (`currentTime`, `duration`, `playbackRate`) é público e acessível, servindo para sincronização de arquivos locais `.srt`/`.vtt` (`C2`).

---

## 11. Possibilidade de Duas Faixas Simultâneas

1. A plataforma disponibiliza múltiplos idiomas no menu: **Sim** (`en-US`, `pt-BR`, `es-419`).
2. O player permite selecionar quantas faixas por vez: **Somente uma** (confirmado pelo proprietário).
3. O navegador expõe dados de ambas via interface pública: **Não** (`video.textTracks` vazio).
4. A extensão consegue obter a 2ª faixa sem desativar a original e sem interceptar rede: **Não**.
5. A extensão consegue apresentar 2 legendas nativas simultaneamente via interface pública: **Não**.

---

## 12. Sincronização

- Eventos e relógio do `<video>` (`play`, `pause`, `seeked`, `currentTime`, `playbackRate`) são públicos e compatíveis com `MediaSyncController` para **legendas locais `.srt`/`.vtt`**.
- Não há timestamps públicos das legendas nativas do Max.

---

## 13. Prova de Conceito (Fase 4)

- **Não executada para 2 faixas nativas reais**, pois a Fase 3 comprovou ausência de interface pública acessível (`textTracksCount: 0`, seleção única, apenas texto visual instantâneo).
- Conforme restrições obrigatórias, não foram utilizados dados fictícios, scraping nem interceptação de manifestos (`playbackInfo`).

---

## 14. Limitações

1. `video.textTracks` vazio mesmo com legenda ativa.
2. Menu do Max restringe a seleção a 1 idioma por vez.
3. Classes CSS de `Fuse-Web-Play` utilizam sufixos hasheados (`__sc-...`) sujeitos a mudança entre builds.
4. `ShakaPlayerAdapter` não casa com o Max em produção (`shakaContainerCount: 0`).
5. Capturar 2 faixas nativas exigiria interceptação de requisições privadas (`CMS`/`playbackInfo`) — estritamente proibida.

---

## 15. Classificação Final (A / B / C / D)

### **Classificação: `C — Não viável`** *(para duas legendas nativas simultâneas via interfaces públicas disponíveis no Max)*

- **Nota de escopo:** assim como no Prime Video, o **overlay local independente (`.srt`/`.vtt`, `C2`)** e o **Modo Híbrido** (1 legenda nativa do Max + 1 legenda local no SubtitleMe) são estruturalmente viáveis sobre o `<video>` ativo (`#layer-root-player-screen`), sem novas permissões.

---

## 16. Segurança e Privacidade

- `manifest.json` (MV3, `storage`, `activeTab`, `scripting`), ausência de `host_permissions`/`allFrames`/`world: MAIN`, zero telemetria, zero interceptação de rede e zero bypass de DRM 100% preservados.
- Nenhuma linha de código de produção foi modificada nesta sprint.

---

## 17. Testes Executados

- **Observação real no Max (`Chrome/158.0.0.0`, `2026-11-28`):** concluída com evidência JSON e confirmação de seleção única.
- **Auditoria do `ShakaPlayerAdapter`:** concluída (`shakaContainerCount: 0`).

---

## 18. Testes Pendentes

- Validação manual ao vivo no Max do overlay local `.srt`/`.vtt` (`C2`) e fullscreen em `#layer-root-player-screen` (caso o proprietário decida seguir pela trilha `C2` no Max).

---

## 19. Recomendação para a Próxima Sprint

1. **Reconhecer o padrão consolidado do mercado OTT (Prime Video = Classe `C`, Max = Classe `C`):** grandes serviços de streaming com DRM não expõem duas faixas nativas em `video.textTracks`.
2. **Decisão estratégica de produto antes de investigar Netflix/Disney+/Apple TV+:**
   - **Caminho 1 (100% compatível com privacidade e CWS):** focar a trilha de streaming em **Overlay Local (`C2`) + Modo Híbrido** (1 legenda nativa da plataforma + 1 legenda local `.srt`/`.vtt` posicionada no topo) e validar no `primevideo.com` e `hbomax.com`.
   - **Caminho 2 (continuar investigação observacional):** executar o mesmo protocolo rápido nas demais plataformas (Netflix / Disney+ / Apple TV+) para fechar a matriz de viabilidade nativa com evidência real antes de decidir o roadmap de `v1.1.0`.
