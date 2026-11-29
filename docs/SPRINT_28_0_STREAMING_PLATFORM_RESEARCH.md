# SubtitleMe — Sprint 28.0: Streaming Platform Research & Compatibility Strategy

**Data:** 2026-11-28  
**Branch de referência:** `sprint-27-0-consolidated` (`d3e62f2119472f526222be1e343a29f109b6df1b`)  
**Natureza da Sprint:** Pesquisa técnica, auditoria arquitetural e planejamento estratégico (**zero alterações em código de produção, manifest, permissões ou releases**).

---

## 1. Resumo Executivo

Com a conclusão e consolidação das Sprints 26.0–26.9 (`22/22` cenários manuais no QA Lab + `10/10` suítes automatizadas), o SubtitleMe inicia a trilha **MAXIMUM COMPATIBILITY — STREAMING PLATFORMS**, priorizando **Netflix**, **Prime Video**, **Disney+**, **Max** e **Apple TV+**.

Principais conclusões desta pesquisa:
1. **Padrão comum do mercado OTT:** todas as 5 plataformas operam sobre `HTMLVideoElement` + MSE/EME (Widevine no Chrome) e, em sua maioria, utilizam renderizadores próprios de legendas (TTML/IMSC/WebVTT em DOM ou Shadow DOM) em vez de expor múltiplas faixas nativas em `video.textTracks`.
2. **Alavanca imediata do SubtitleMe:** a estratégia de **Overlay Local Independente (`C2`)** construída na Sprint 26.6 — que sincroniza arquivos `.srt`/`.vtt` diretamente no relógio do `<video>` sem depender de `TextTrack`, sem scraping e sem tocar em DRM — é o caminho mais realista, seguro e compatível com a política da Chrome Web Store.
3. **Lacunas arquiteturais atuais para SPAs de streaming:** o modelo atual baseado em `activeTab` + `scripting` requer reativação manual após navegações full-page, mas **sobrevive a navegações SPA** (troca de episódio via History API), desde que o `PlayerLifecycleManager` trate corretamente troca de `src`/recriação de `<video>` e ajuste de margem inferior para evitar colisão com barras de controle dinâmicas das plataformas.
4. **Primeiro piloto recomendado:** **Prime Video** (com **Max** como segundo piloto), por menor risco estrutural de Shadow DOM fechado e maior aderência à arquitetura atual (`NativeTextTrackAdapter` + `ShakaPlayerAdapter` + overlay local `C2`).

---

## 2. Estado da Arquitetura Atual (Fase 1 — Auditoria)

Auditoria sobre `sprint-27-0-consolidated` (`d3e62f2`):

| Capacidade | Estado Atual | Prontidão para Streaming Comercial | Limitação Identificada |
|---|---|---|---|
| **Detecção de `<video>` principal** | `PlayerDetector` com `MutationObserver` + ranking por visibilidade, área, fullscreen, reprodução ativa e interação recente | **Alta** | Players de streaming podem manter vídeos ocultos de preview/trailer ou anúncios no DOM simultaneamente ao player principal; o ranking já penaliza vídeos ocultos/pequenos (`<120×80`), mas requer validação real em SPA. |
| **Múltiplos vídeos** | Sessões isoladas por `WeakMap<HTMLVideoElement, string>` | **Alta** | Sem duplicação de sessões. |
| **Shadow DOM** | Travessia de Open Shadow DOM (simples e aninhado) + rescan por `pointerdown` | **Média-Alta** | Shadow DOM fechado (`mode: 'closed'`) é inacessível por política do navegador (risco relevante em Disney+ / Web Components). |
| **Iframes** | Same-origin (simples, aninhado, dinâmico); cross-origin reportado como `coverage: 'partial'` | **Alta** | Sem `allFrames` nem `host_permissions`; plataformas de streaming geralmente hospedam o player no top-frame, mas embeds cross-origin permanecem inacessíveis. |
| **Posicionamento de overlays** | `OverlayManager` + `ShadowSubtitleRenderer` (`z-index: 2147483647`, `transform: translateZ(0)`, `pointer-events: none`) | **Alta** | Contêineres com barra de controle alta ou botões flutuantes ("Skip Intro", "Próximo Episódio") podem exigir margem inferior configurável futuramente. |
| **Fullscreen** | Reconciliação de wrapper fullscreen (`position: fixed; inset: 0; padding-bottom: max(8%, 72px)`) + aviso `videoElementFullscreen` | **Alta** | Depende de o player usar wrapper fullscreen (padrão em streaming) e não `<video>` direto. |
| **Ciclo de vida & troca de episódios (SPA)** | Escuta `emptied` e `loadedmetadata` no `<video>`, além de remoção/inserção no DOM | **Média** | Em SPAs de streaming, ao trocar de episódio: (a) se o `<video>` for recriado, a sessão é recriada e as legendas locais **ainda selecionadas no store** permanecem associadas ao episódio anterior — será necessário um aviso ou botão rápido de limpeza/troca de legenda ao mudar de episódio. |
| **Persistência & Comunicação** | `chrome.storage.local` + IndexedDB local + mensagens validadas Popup ↔ Content Script | **Alta** | Nenhuma permissão adicional necessária para validação manual via `activeTab`. |

---

## 3. Análise Individual das Plataformas (Fase 2)

> **Convenção de rigor:** Cada afirmação está rotulada como **[Doc. oficial / eng. pública]**, **[Evidência observada]**, **[Hipótese técnica]** ou **[Desconhecido]**. Nenhuma inspeção autenticada em produção foi executada nesta sprint.

### 3.1 Netflix
1. **Player utilizado:** **[Doc. oficial / eng. pública]** Player HTML5 proprietário baseado em MSE/EME (Widevine no Chrome) com pipeline de legendas W3C TTML / IMSC (Netflix TechBlog).
2. **Estrutura pública do DOM:** **[Desconhecido no build atual]** Não inspecionado ao vivo nesta sprint; historicamente usa React/DOM dinâmico com classes frequentemente alteradas.
3. **Localização do `<video>`:** **[Hipótese técnica]** Elemento `<video>` padrão no documento principal alimentado via `MediaSource` (`blob:`).
4. **Shadow DOM:** **[Desconhecido]** Sem evidência pública consolidada de Shadow DOM fechado envolvendo o `<video>`.
5. **Iframes:** **[Hipótese técnica]** Player principal no top-frame (não em iframe cross-origin).
6. **Renderização de legendas:** **[Doc. oficial / eng. pública]** Renderização customizada em nós DOM (`<div>`/`<span>`) a partir de TTML/IMSC sincronizados por timeline, sem uso de `<track>` nativo.
7. **Legendas nativas via API pública:** **[Hipótese técnica]** Improvável (`video.textTracks` vazio ou não utilizado para legendas TTML).
8. **Overlay local (`.srt`/`.vtt`):** **[Hipótese técnica]** Viável (`C2`) se `<video>` e contêiner wrapper forem acessíveis no DOM principal.
9. **Fullscreen:** **[Hipótese técnica]** Wrapper do player entra em fullscreen (`document.fullscreenElement` = wrapper).
10. **Navegação entre episódios:** **[Hipótese técnica]** SPA (History API) com troca de stream ou recriação do `<video>` e overlay de "Próximo episódio".
11. **Mudanças dinâmicas do player:** **[Hipótese técnica]** Alta frequência de mutações DOM (controles, HUD, Skip Intro, previews automáticos no catálogo).
12. **Limitações de segurança:** DRM Widevine (EME); proibido interceptar manifestos, acessar variáveis internas ou raspar legendas DOM.
13. **Evidências utilizadas:** Netflix TechBlog (TTML/IMSC, Timed Text Toolkit `ttt`, renderização DOM). **[Evidência observada: nenhuma nesta sprint.]**
14. **Testes pendentes:** Detecção de `<video>`, verificação de `video.textTracks`, validação de contêiner de overlay, fullscreen, troca de episódio SPA e colisão com HUD.

### 3.2 Prime Video
1. **Player utilizado:** **[Doc. oficial / eng. pública]** Player HTML5 próprio sobre MSE/EME (DASH/HLS, Widevine no Chrome) integrado ao ecossistema AWS/TTML/SMPTE-TT com conversão para WebVTT ou renderização web.
2. **Estrutura pública do DOM:** **[Desconhecido no build atual]** Requer inspeção manual controlada.
3. **Localização do `<video>`:** **[Hipótese técnica]** Elemento `<video>` no documento principal dentro de wrapper do player.
4. **Shadow DOM:** **[Desconhecido]** Sem indicação pública de bloqueio por Shadow DOM fechado no `<video>`.
5. **Iframes:** **[Hipótese técnica]** Player principal no top-frame.
6. **Renderização de legendas:** **[Doc. oficial / eng. pública]** Pipeline master em TTML/SMPTE-TT (incluindo Forced Narratives) com entrega web em WebVTT ou camada DOM própria.
7. **Legendas nativas via API pública:** **[Hipótese técnica]** Possível (`C1`) se o player popular `video.textTracks` via WebVTT; caso use camada DOM própria, recai para `C2`.
8. **Overlay local (`.srt`/`.vtt`):** **[Hipótese técnica]** Alta viabilidade (`C2`).
9. **Fullscreen:** **[Hipótese técnica]** Fullscreen no wrapper do player.
10. **Navegação entre episódios:** **[Hipótese técnica]** SPA com transição automática de episódio e recriação/reuso de `<video>`.
11. **Mudanças dinâmicas do player:** **[Hipótese técnica]** X-Ray overlay e barra de controles dinâmica.
12. **Limitações de segurança:** DRM Widevine; não interceptar rede nem acessar APIs privadas.
13. **Evidências utilizadas:** Documentação pública Amazon Prime Video Direct / AWS Elemental MediaConvert (TTML/SMPTE-TT/Forced Narratives/WebVTT). **[Evidência observada: nenhuma nesta sprint.]**
14. **Testes pendentes:** Verificar se `video.textTracks` é populado, testar overlay local SRT+VTT, X-Ray/controles, fullscreen e troca de episódio.

### 3.3 Disney+
1. **Player utilizado:** **[Doc. oficial / eng. pública]** Player HTML5 proprietário sobre MSE/EME com renderizador customizado de legendas encapsulado em Shadow DOM.
2. **Estrutura pública do DOM:** **[Desconhecido no build atual]** Requer inspeção manual controlada.
3. **Localização do `<video>`:** **[Hipótese técnica]** `<video>` no documento principal ou dentro de Web Component com Shadow DOM.
4. **Shadow DOM:** **[Hipótese técnica forte / relatos públicos da comunidade]** Uso de Shadow DOM no player/legendas; **desconhecido** se o `ShadowRoot` atual em produção é `open` ou `closed`.
5. **Iframes:** **[Hipótese técnica]** Player principal no top-frame.
6. **Renderização de legendas:** **[Hipótese técnica / relatos públicos]** Renderizador customizado dentro de Shadow DOM (sem `<track>` nativo).
7. **Legendas nativas via API pública:** **[Hipótese técnica]** Improvável (`video.textTracks` não exposto).
8. **Overlay local (`.srt`/`.vtt`):** **[Hipótese técnica]** Viável (`C2`) se `<video>` estiver em DOM ou Open Shadow DOM; restrito (`C4`) se estiver em Closed Shadow DOM.
9. **Fullscreen:** **[Hipótese técnica]** Verificar retargeting de `document.fullscreenElement` caso o wrapper esteja em Shadow DOM.
10. **Navegação entre episódios:** **[Hipótese técnica]** SPA com tela de créditos/próximo episódio.
11. **Mudanças dinâmicas do player:** **[Hipótese técnica]** Encapsulamento em Web Components.
12. **Limitações de segurança:** DRM Widevine + possível Closed Shadow DOM (proibido tentar contornar encapsulamento).
13. **Evidências utilizadas:** Documentação de ajuda Disney+ (personalização de legendas) + relatos técnicos públicos sobre Shadow DOM no player web. **[Evidência observada: nenhuma nesta sprint.]**
14. **Testes pendentes:** Confirmar se `<video>` é alcançável sem violar Shadow DOM fechado, validar overlay local e fullscreen.

### 3.4 Max
1. **Player utilizado:** **[Doc. oficial / eng. pública]** Arquitetura web baseada em MSE/EME com forte alinhamento ao modelo **Shaka Player** (DASH/HLS + `UITextDisplayer` ou renderizador DOM equivalente).
2. **Estrutura pública do DOM:** **[Desconhecido no build atual]** Requer inspeção manual controlada.
3. **Localização do `<video>`:** **[Hipótese técnica]** `<video>` no documento principal dentro de contêiner wrapper.
4. **Shadow DOM:** **[Desconhecido]** Sem indicação de bloqueio por Shadow DOM fechado.
5. **Iframes:** **[Hipótese técnica]** Player principal no top-frame.
6. **Renderização de legendas:** **[Doc. oficial / eng. pública]** Contêiner DOM customizado (modelo `UITextDisplayer` / TTML-IMSC) para paridade visual entre dispositivos.
7. **Legendas nativas via API pública:** **[Hipótese técnica]** Improvável se usar `UITextDisplayer`; possível apenas se usar `NativeTextDisplayer`.
8. **Overlay local (`.srt`/`.vtt`):** **[Hipótese técnica]** Alta viabilidade (`C2`), potencialmente reutilizando `ShakaPlayerAdapter` ou `NativeTextTrackAdapter`.
9. **Fullscreen:** **[Hipótese técnica]** Wrapper fullscreen.
10. **Navegação entre episódios:** **[Hipótese técnica]** SPA com prompts dinâmicos ("Skip Intro", "Next Episode").
11. **Mudanças dinâmicas do player:** **[Hipótese técnica]** Mutações de HUD e contêiner de legendas próprio.
12. **Limitações de segurança:** DRM Widevine; sem acesso a `shakaPlayer` privado ou scraping do DOM de legendas.
13. **Evidências utilizadas:** Documentação oficial do Shaka Player (`NativeTextDisplayer` vs `UITextDisplayer`) e artigos técnicos públicos sobre arquitetura web OTT. **[Evidência observada: nenhuma nesta sprint.]**
14. **Testes pendentes:** Verificar se `.shaka-video-container` existe em produção, testar overlay local SRT+VTT, fullscreen e troca de episódio.

### 3.5 Apple TV+ (`tv.apple.com`)
1. **Player utilizado:** **[Doc. oficial / eng. pública]** Player web HTML5 baseado em HLS (nativo no Safari; via MSE + Widevine no Chrome/Edge) sobre `<video>` e camadas UI modernas (Web Components / Ember).
2. **Estrutura pública do DOM:** **[Desconhecido no build atual]** Requer inspeção manual controlada no Chrome Stable.
3. **Localização do `<video>`:** **[Hipótese técnica]** `<video>` possivelmente dentro de Web Component (Shadow DOM aberto ou fechado a verificar).
4. **Shadow DOM:** **[Hipótese técnica]** Possível uso de Web Components (`shadowRoot` a verificar).
5. **Iframes:** **[Hipótese técnica]** Top-frame.
6. **Renderização de legendas:** **[Doc. oficial / eng. pública]** Manifestos HLS (`#EXT-X-MEDIA:TYPE=SUBTITLES`, WebVTT/IMSC1) renderizados via `TextTrack` ou camada virtual HTML/SVG.
7. **Legendas nativas via API pública:** **[Hipótese técnica]** A verificar no Chrome Stable (`C1` se `TextTrack` populado; `C2` se camada virtual).
8. **Overlay local (`.srt`/`.vtt`):** **[Hipótese técnica]** Viável (`C2`) se `<video>` não estiver em Closed Shadow DOM.
9. **Fullscreen:** **[Hipótese técnica]** Wrapper fullscreen.
10. **Navegação entre episódios:** **[Hipótese técnica]** SPA.
11. **Mudanças dinâmicas do player:** **[Hipótese técnica]** Comportamento pode diferir entre Chrome (MSE/Widevine) e Safari (HLS/FairPlay).
12. **Limitações de segurança:** DRM Widevine no Chrome; sem interceptação de `.m3u8` ou chaves.
13. **Evidências utilizadas:** Especificação pública Apple HLS (`#EXT-X-MEDIA`) e arquitetura pública de reprodução web MSE/EME. **[Evidência observada: nenhuma nesta sprint.]**
14. **Testes pendentes:** Inspeção de Shadow DOM, `video.textTracks`, overlay local, fullscreen e SPA no Chrome Stable.

---

## 4. Limitações Técnicas Transversais

1. **DRM / EME (Widevine):** O vídeo decodificado é protegido por hardware/EME. O SubtitleMe **nunca** acessa buffers decodificados nem intercepta manifestos; depende exclusivamente do elemento `<video>` (`currentTime`, `paused`, `playbackRate`) e de um contêiner DOM acima dele.
2. **Renderizadores próprios de legendas:** Nenhuma das plataformas garante exposição de múltiplas faixas em `video.textTracks`; portanto, a experiência de **legendas duplas nativas (`C1`)** pode não estar disponível em parte ou na maioria delas, tornando o **overlay local independente (`C2`)** o pilar central.
3. **Closed Shadow DOM:** Se uma plataforma encapsular o `<video>` em `attachShadow({ mode: 'closed' })`, o navegador impede acesso legítimo por extensões (classificação `C4`/`C5`).
4. **Troca de episódio em SPA:** Sem `host_permissions` persistentes, a sessão permanece ativa enquanto a aba não recarregar, mas legendas locais carregadas para o Episódio 1 precisam ser facilmente trocadas/limpas pelo usuário ao avançar para o Episódio 2.

---

## 5. Matriz de Compatibilidade

A matriz dedicada com todas as 14 colunas exigidas e classificação inicial `NT` (`NOT TESTED`) encontra-se em:
- [docs/STREAMING_PLATFORM_COMPATIBILITY_MATRIX.md](file:///e:/SubtitleMe/SubtitleMe/docs/STREAMING_PLATFORM_COMPATIBILITY_MATRIX.md)

---

## 6. Proposta Arquitetural Futura (Fase 4 — Apenas Design, Não Implementado)

### Separação em 3 Camadas Complementares

1. **`StreamingPlatformAdapter` (nova camada opcional, complementar):** identifica características públicas da plataforma de streaming (ex.: margem segura de controles, detecção de transição SPA de episódio, heurística de vídeo principal vs. trailer) **sem substituir** `PlayerAdapter` e **sem** fazer scraping ou usar APIs privadas.
2. **`PlayerAdapter` (existente):** continua responsável pela mecânica do player (`matches`, `getOverlayContainer`, `getNativeTracks`, `extractSubtitleTrack`, `getLimitationReasons`).
3. **`SubtitleExperienceCore` (existente — `subtitle-core`, `subtitle-sync`, `subtitle-renderer`):** continua totalmente agnóstico a plataformas e players.

> **Regra de parcimônia:** Um `StreamingPlatformAdapter` só deve ser registrado quando houver benefício técnico comprovado por evidência manual real (ex.: ajuste de contêiner/fullscreen ou desambiguação de vídeo principal vs. preview). Quando `NativeTextTrackAdapter` ou `ShakaPlayerAdapter` já bastarem, **não criar adaptador específico**.

### Proposta de Interfaces TypeScript (Design — Não Criado em `src/`)

```ts
export type StreamingCompatibilityTier = 'C1' | 'C2' | 'C3' | 'C4' | 'C5' | 'NT';

export interface StreamingPlatformCapabilities {
  readonly expectedTier: StreamingCompatibilityTier;
  readonly supportsNativeTextTracks: boolean;
  readonly supportsLocalOverlay: boolean;
  readonly recommendedBottomInsetPx?: number;
  readonly spaEpisodeTransitions: boolean;
}

/**
 * Optional, privacy-safe platform metadata layer complementary to PlayerAdapter.
 * Must rely strictly on public DOM traits or transient active-tab context;
 * never persists URLs/hostnames, never accesses private JS globals, never scrapes captions.
 */
export interface StreamingPlatformAdapter {
  readonly platformId: string;
  readonly displayName: string;
  readonly capabilities: StreamingPlatformCapabilities;

  /** Identifies the platform from public DOM structure in the active document. */
  matchesDocument(doc: Document): boolean;

  /** Optional safe container override (e.g., to avoid colliding with platform HUD). */
  resolveOverlayContainer?(video: HTMLVideoElement): HTMLElement | null;

  /** Optional predicate to deprioritize catalog hover-previews or trailers. */
  isPrimaryPlaybackVideo?(video: HTMLVideoElement): boolean;
}
```

---

## 7. Riscos

| Risco | Impacto | Mitigação |
|---|---|---|
| Mudança frequente de classes CSS/DOM nas plataformas | Quebra de seletores específicos | Priorizar sempre `HTMLVideoElement` + adaptadores genéricos; evitar seletores ofuscados/gerados por build. |
| Closed Shadow DOM em produção (ex.: Disney+) | Impossibilidade de detectar `<video>` (`C4`) | Reportar limitação com transparência no Popup; nunca tentar contornar encapsulamento. |
| Colisão visual com HUD ("Skip Intro", barra de controles) | Legenda sobreposta a botões | Margem inferior configurável pelo usuário + `pointer-events: none` (já implementado). |
| Dessincronização após troca de episódio SPA | Legenda local do episódio anterior continua exibida | Detectar `emptied` / recriação de `<video>` e exibir indicação clara no Popup para trocar/limpar legenda local. |
| Violação de políticas da Chrome Web Store | Rejeição ou suspensão da extensão | Zero `host_permissions` desnecessárias, zero scraping, zero interceptação de rede, zero bypass de DRM. |

---

## 8. Recomendações e Escolha do Primeiro Piloto (Fase 6)

### Primeiro Piloto Recomendado: **Prime Video** (com **Max** como Piloto #2)

**Justificativa objetiva:**
1. **Menor risco de bloqueio estrutural inicial:** diferentemente de Disney+ (forte hipótese de Shadow DOM encapsulado) e Netflix (DOM altamente dinâmico/ofuscado), Prime Video e Max apresentam alta probabilidade de expor `<video>` diretamente no documento principal.
2. **Dupla oportunidade de validação:** Prime Video permite testar simultaneamente a hipótese `C1` (caso exponha WebVTT via `video.textTracks`) e `C2` (overlay local independente `.srt`/`.vtt`), enquanto Max valida na prática a aderência do nosso `ShakaPlayerAdapter` já pronto.
3. **Zero mudança de permissões:** o piloto pode ser executado integralmente com `activeTab` + `scripting` atuais, usando a própria conta do proprietário em sessão manual controlada (sem automação autenticada, sem credenciais no código e sem scraping).

### Critérios de Aceite para o Piloto (Sprint 28.1)

O piloto será considerado concluído quando:
1. Protocolo observacional manual (somente leitura/diagnóstico) for executado pelo proprietário no Chrome Stable na plataforma piloto.
2. Forem registrados com evidência real (não inferida):
   - Presença e acessibilidade de `<video>` (DOM vs. Shadow DOM vs. iframe).
   - Comportamento de `video.textTracks` (quantidade, idiomas, cues).
   - Funcionamento do overlay local `.srt` + `.vtt` (play, pause, seek, velocidade, fullscreen).
   - Comportamento na troca de episódio SPA.
3. Classificação oficial (`C1`–`C5`) for atribuída na matriz `docs/STREAMING_PLATFORM_COMPATIBILITY_MATRIX.md` com base exclusivamente em evidências observadas.
4. Decisão explícita for tomada sobre se o adaptador genérico atual já é suficiente ou se há justificativa técnica comprovada para um `StreamingPlatformAdapter` mínimo.
5. Nenhuma permissão, manifest, pacote `v1.0.0` ou Stremio `v1.0.1` for alterado.
