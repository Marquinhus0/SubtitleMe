# SubtitleMe — Sprint 28.1.1: Native Subtitle Capture Feasibility (Prime Video)

**Data:** 2026-11-28  
**Branch:** `sprint-28-1-prime-video-pilot` (referência consolidada `d3e62f2119472f526222be1e343a29f109b6df1b`)  
**Resultado da Classificação:** **`C — Não viável pela interface pública disponível`** (para captura simultânea de duas faixas nativas no Prime Video sem violar restrições de privacidade/segurança).

---

## 1. Resumo Executivo

A Sprint 28.1.1 investigou, por meio de observação real somente leitura no **Prime Video** (`Chrome/158.0.0.0`, Windows 11), se o SubtitleMe consegue capturar e exibir simultaneamente **duas faixas de legendas nativas** do serviço utilizando exclusivamente interfaces públicas do navegador.

A evidência real comprovou que, mesmo com uma legenda nativa **ativamente ligada e visível na tela**:
- `video.textTracks.length === 0` e `<track>` no documento `=== 0`.
- O Prime Video renderiza apenas o texto visual instantâneo de **uma única legenda ativa** em nós `span.atvwebplayersdk-captions-text`, sem expor lista de faixas, timestamps (`startTime`/`endTime`) ou uma segunda faixa de idioma.
- A interface do Prime Video permite selecionar **somente uma legenda por vez**.

Conclusão objetiva: **Classificação C — Não viável pela interface pública disponível** para duas faixas nativas simultâneas. Qualquer captura de duas faixas nativas exigiria interceptação de manifestos privados (`GetVodPlaybackResources` / `playerChromeResources`), monkey-patching de rede ou `world: MAIN` — técnicas expressamente proibidas pela política de segurança e privacidade do SubtitleMe.

---

## 2. Objetivo

Verificar com evidência real (não especulativa) se é possível oferecer duas faixas nativas simultâneas do Prime Video sem upload de `.srt`/`.vtt`, sem tradução externa, sem backend, sem interceptação de rede, sem `world: MAIN` e sem novas permissões.

---

## 3. Ambiente de Testes

- **Navegador:** Google Chrome Stable `Chrome/158.0.0.0` (Windows 11)
- **Serviço observado:** Amazon Prime Video (`primevideo.com`), reprodução real autenticada pelo proprietário
- **Extensão:** Manifest V3 (`storage`, `activeTab`, `scripting`), sem modificações em `manifest.json`

---

## 4. Arquitetura Atual (Auditoria — Fase 1)

| Componente | Papel Atual | Suporte a Múltiplas Faixas | Limitação Frente ao Prime Video |
|---|---|---|---|
| `PlayerAdapter` / `PlatformRegistry` | Seleção determinística por prioridade (`videojs`, `prime-video`, `plyr`, `shaka-player`, `html5-generic`) | Agnóstico | Depende de interfaces públicas do DOM/`TextTrack` |
| `PlayerDetector` | Detecção em DOM, Open Shadow DOM, same-origin iframes e ranking por `readyState`/`duration` | Múltiplos `<video>` isolados | Funciona no Prime Video (`readyState=4` priorizado) |
| `NativeSubtitleObserver` / `NativeTextTrackAdapter` | Lê `video.textTracks` (`subtitles`/`captions`) e converte cues para `SubtitleTrack` | Suporta N faixas nativas simultâneas | Recebe `0` faixas no Prime Video (`textTracks: []`) |
| `TrackManager` (`subtitle-core`) | Gerencia 2 slots independentes (`primary` e `secondary`) com origens `player` ou `local` | **Sim (2 slots independentes)** | Pronto para dual subtitles se houver fonte legítima |
| `MediaSyncController` (`subtitle-sync`) | Sincroniza cues contra `video.currentTime` / `playbackRate` | Sim | Requer timestamps `start`/`end` por cue |
| `OverlayManager` / `ShadowSubtitleRenderer` | Renderiza overlay duplo em Shadow DOM (`#dv-web-player`) | Sim | Operacional para overlay local (`C2`) |

---

## 5. Evidências Observadas no Prime Video (Fase 2)

Coleta real em `2026-11-28` com legenda nativa do Prime Video **ativa e visível na tela**:

```json
{
  "videos": [
    {
      "readyState": 4,
      "textTracksCount": 0,
      "textTracks": [],
      "trackElements": 0
    }
  ],
  "totalTrackElementsInDoc": 0,
  "captionNodes": [
    { "tag": "span", "cls": "atvwebplayersdk-captions-text", "role": null, "ariaLive": null, "hasText": true, "textLen": 45 },
    { "tag": "span", "cls": "atvwebplayersdk-captions-text", "role": null, "ariaLive": null, "hasText": true, "textLen": 8 },
    { "tag": "span", "cls": "atvwebplayersdk-captions-text", "role": null, "ariaLive": null, "hasText": true, "textLen": 8 }
  ]
}
```

- **Confirmação adicional do proprietário:** *"Ele permite selecionar somente uma legenda."*
- **Observação incidental de segurança no Console:** logs de uma extensão de terceiros instalada no ambiente do usuário (`amazon-prime-subtitle-sniffer.js` / `intersub`) evidenciaram que ferramentas desse tipo recorrem à interceptação de manifestos privados (`GetVodPlaybackResources`, `playerChromeResources`) e patching de legendas — exatamente o padrão invasivo que o SubtitleMe **proíbe por política**.

---

## 6. Interfaces Públicas Investigadas

| Interface Pública | Resultado Observado |
|---|---|
| `video.textTracks` | Vazio (`length === 0`) mesmo com legenda nativa ativa na tela. |
| Elementos `<track>` no DOM | `0` elementos em todo o documento. |
| `video.addTextTrack` | API do navegador existe, mas o player não popula faixas nela. |
| Eventos públicos de mídia (`play`, `pause`, `seeked`, `timeupdate`, `ratechange`) | Acessíveis no `<video>` ativo (`readyState: 4`). |
| Nós DOM públicos (`span.atvwebplayersdk-captions-text`) | Exibem **apenas texto visual instantâneo** da única legenda ativa, sem `role`/`aria-live`, sem idioma e sem timestamps. |
| Menu nativo de idiomas | Seleção exclusiva (1 idioma por vez); não ativa 2 faixas simultaneamente. |

---

## 7. Descobertas sobre as Faixas Nativas

1. **Ausência de interface pública estruturada:** não há `TextTrack`, `<track>`, `VTTCue` ou objeto público documentado expondo faixas nativas.
2. **Apenas texto visual de 1 faixa:** `span.atvwebplayersdk-captions-text` contém exclusivamente os fragmentos visuais do momento atual de uma única faixa.
3. **Impossibilidade legítima de 2ª faixa nativa:** sem desativar a 1ª legenda e sem interceptar requisições privadas de rede, não existe fonte pública legítima para obter uma segunda faixa nativa do Prime Video.

---

## 8. Descobertas sobre Sincronização

- O relógio do `<video>` (`currentTime`, `duration`, `playbackRate`, `paused`) é 100% acessível por interface pública no Prime Video.
- Entretanto, os nós `span.atvwebplayersdk-captions-text` não expõem `startTime`/`endTime` nem cues futuras — apenas o estado visual instantâneo pintado pelo SDK do player.
- Logo, a sincronização temporal determinística (`MediaSyncController`) funciona perfeitamente para **arquivos locais `.srt`/`.vtt`** (`C2`), mas não dispõe de cues nativas com timestamps vindas do Prime Video.

---

## 9. Prova de Conceito (Fase 3)

- **Não executada para duas faixas nativas reais**, pois a Fase 2 comprovou a inexistência de interface pública legítima que exponha duas faixas nativas (ou sequer uma faixa estruturada com timestamps) no Prime Video.
- Conforme diretriz obrigatória da Sprint 28.1.1, **não** foram usadas legendas fictícias nem traduções externas para simular compatibilidade nativa.

---

## 10. Limitações

1. `video.textTracks` permanece vazio mesmo com legendas ativadas no Prime Video.
2. Menu do Prime Video aceita somente 1 idioma ativo por vez.
3. Nós DOM visuais não contêm metadados de idioma, lista de faixas ou timestamps.
4. Interceptar manifestos privados (`GetVodPlaybackResources`), injetar em `world: MAIN` ou fazer monkey-patch de `fetch`/`XHR` viola as restrições obrigatórias do projeto e aumenta drasticamente o risco de rejeição/remoção na Chrome Web Store.

---

## 11. Classificação Final (A / B / C / D)

### **Classificação: `C — Não viável pela interface pública disponível`**

**Justificativa baseada em evidência real:**
- Para o objetivo específico da Sprint 28.1.1 (**capturar e exibir duas faixas nativas simultâneas do Prime Video sem upload local e sem mecanismos privados**), a plataforma não disponibiliza nenhuma interface pública acessível que forneça os textos, idiomas e tempos de duas faixas.
- **Diferenciação explícita:**
  - *Captura de 2 legendas nativas no Prime Video:* **Não viável (`C`)**.
  - *Overlay local independente (`.srt`/`.vtt`) em 1 ou 2 idiomas no Prime Video:* **Viável (`C2`)**.
  - *Modo Híbrido (1 legenda nativa visível do próprio Prime Video + 1 legenda local `.srt`/`.vtt` posicionada pelo SubtitleMe no topo ou acima):* **Viável (`C2+`)** sem violar nenhuma restrição!

---

## 12. Arquitetura Recomendada (Fase 4 — Proposta TypeScript, Não Implementada)

Preservar `PlayerAdapter`, `PlatformRegistry`, `OverlayManager` e `TrackManager`, evoluindo futuramente apenas a abstração de origem de legendas (`SubtitleTrackSource`) para distinguir claramente players `TextTrack`-compatíveis de players `custom-caption-renderer` (com opção de **Modo Híbrido: 1 faixa nativa preservada na tela + 1 faixa local no overlay**):

```ts
export type NativeCaptureCapability =
  | 'dual-native-texttrack'   // Ex.: HTML5, Video.js, Plyr, HLS.js, Shaka Native
  | 'single-visual-only'      // Ex.: Prime Video, Shaka UITextDisplayer (sem 2ª faixa pública)
  | 'none';

export interface NativeSubtitleSource {
  readonly sourceId: string;
  readonly capability: NativeCaptureCapability;
  listAvailableTracks(video: HTMLVideoElement): ReadonlyArray<{
    readonly id: string;
    readonly language: string;
    readonly label: string;
  }>;
  subscribe(
    video: HTMLVideoElement,
    onUpdate: (tracks: ReadonlyArray<import('@subtitleme/shared-types').SubtitleTrack>) => void,
  ): () => void;
}
```

---

## 13. Impactos de Segurança e Privacidade

- **Nenhum impacto negativo:** `manifest.json` (`MV3`, `storage`, `activeTab`, `scripting`), ausência de `host_permissions`/`allFrames`/`world: MAIN`, zero telemetria, zero interceptação de rede e zero bypass de DRM 100% preservados.
- A decisão de rejeitar interceptação de manifestos privados protege diretamente a conformidade do SubtitleMe com a Política de Privacidade pública e a Chrome Web Store.

---

## 14. Testes Executados

| Camada | Escopo | Resultado |
|---|---|---|
| **1. Observação real no Prime Video** | Inspeção DOM somente leitura com legenda nativa ativa (`Chrome/158.0.0.0`, `2026-11-28`) | **Concluída** (`textTracksCount: 0`, `trackElements: 0`, `span.atvwebplayersdk-captions-text`, seleção única) |
| **2. Prova de conceito com dados reais (2 faixas nativas)** | Não aplicável após comprovação de inviabilidade pública (`Classificação C`) | **Dispensada com justificativa** |
| **3. Fixture local & 4. Testes automatizados** | Mantidos intactos da Sprint 28.1 (`11/11` PASS; zero alteração de código nesta sprint) | **Intactos** |

---

## 15. Testes Pendentes

- Validação manual ao vivo no `primevideo.com` do **overlay local `.srt`/`.vtt`** (1 ou 2 faixas locais, ou modo híbrido com a legenda nativa do Prime Video) usando a build `apps/chrome-extension/dist` da Sprint 28.1.

---

## 16. Recomendação para a Próxima Sprint

1. **Encerrar a hipótese de captura de 2 faixas nativas via API pública no Prime Video** (Classificação `C` comprovada) e **não** recorrer a sniffing de rede ou `world: MAIN`.
2. **Validar manualmente no `primevideo.com` a experiência `C2` (overlay local `.srt`/`.vtt` + modo híbrido)** com a build da Sprint 28.1, confirmando posicionamento no topo/inferior sem colidir com a legenda nativa do Prime Video.
3. **Investigar o Piloto #2 (Max)** com o mesmo protocolo observacional somente leitura (verificando `video.textTracks` com legenda ligada).
