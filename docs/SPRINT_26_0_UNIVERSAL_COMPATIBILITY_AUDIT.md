# Sprint 26.0 — Universal Platform Compatibility: Research & Architecture Audit

**Escopo:** pesquisa e planejamento. Nenhuma integração implementada. Extensão v1.0.0, manifest, permissões e Stremio Addon intocados.
**Metodologia:** a Fase 1 vem de leitura real do código. A Fase 2 vem de **conhecimento geral sobre as plataformas, não validado em campo neste sprint**. Nenhuma plataforma de streaming foi testada. Todas devem ser revalidadas manualmente antes de qualquer afirmação pública.

## 1. Resumo executivo

- O núcleo é de fato genérico: detecta qualquer `<video>`, lê `textTracks` e renderiza em Shadow DOM. Isso cobre players HTML5 nativos, Video.js e Plyr quando eles usam `<track>`/`TextTrack` e estão no frame principal.
- Limitação estrutural nº 1: a injeção é **somente no frame principal** (`executeScript` sem `allFrames`) e é **sob demanda** (`activeTab`). Vídeos em iframes (cursos, embeds Vimeo/YouTube) não são alcançados.
- Limitação nº 2: grandes serviços de streaming normalmente renderizam legendas **fora de `TextTrack`** (DOM/canvas próprio, ou cues carregados por MSE/JS), então não há faixas para ler. Netflix e Prime Video são os casos mais prováveis.
- Recomendação: evoluir o design **sem novas permissões** primeiro (diagnóstico, adapters para players HTML5 comuns). Tratar iframes e streaming como decisões separadas, com impacto na Chrome Web Store.
- A única forma sustentável de dar suporte a serviços DRM é usar legendas que o **usuário importa** (SRT/VTT locais, já suportados) sobre o vídeo detectado. Isso não exige extração de nada da plataforma.

## 2. Arquitetura atual (auditada)

| Componente | Arquivo (`apps/chrome-extension/src/`) | Papel |
|---|---|---|
| Bootstrap | `content/index.ts` | Guarda idempotente (`Symbol.for`), hidrata settings do `chrome.storage.local`, escuta mensagens validadas (`isValidExtensionMessage`) |
| Detecção | `content/player-detector.ts` (`PlayerDetector`, `scoreVideoCandidate`) | `querySelectorAll('video')` + `MutationObserver`, ranking por fullscreen, visibilidade, área e interação |
| Adapter | `content/player-adapter.ts` (`PlayerAdapter`, `Html5VideoAdapter`) | Interface já existe; única implementação `html5-generic`; contêiner = `parentElement` |
| Faixas nativas | `content/subtitle-observer.ts` (`NativeSubtitleObserver`) | Eventos de `textTracks`; `disabled`→`hidden` para popular cues; restaura modos no `dispose()` |
| Ciclo de vida | `content/player-lifecycle.ts` (`PlayerLifecycleManager`) | Orquestra detector, observer, sync, overlay, TrackManager |
| Overlay | `content/overlay-manager.ts` (`OverlayManager`) | Monta overlay; trata fullscreen (remonta no `fullscreenElement`; se for o próprio `<video>`, usa fallback) |
| Injeção | `services/tab-messaging.ts` (`injectContentScript`) | `chrome.scripting.executeScript({target:{tabId}, files})`, **sem `allFrames`**, bloqueia URLs restritas |
| Background | `background/service-worker.ts` | Mínimo |
| Pacotes | `packages/subtitle-core`, `-sync`, `-renderer`, `-parser`, `-storage`, `shared-types` | Domínio independente de plataforma |

Manifest: MV3, `storage`, `activeTab`, `scripting`; sem `host_permissions`; sem `content_scripts` estáticos; CSP `script-src 'self'`.

```mermaid
flowchart TD
  U[Popup / Options] -->|mensagem tipada| TM[tab-messaging + activeTab]
  TM -->|executeScript, frame principal| CI[content/index.ts]
  CI --> LM[PlayerLifecycleManager]
  LM --> PD[PlayerDetector + MutationObserver]
  LM --> AD[Html5VideoAdapter]
  AD --> NO[NativeSubtitleObserver / TextTrack]
  LM --> TMg[TrackManager subtitle-core]
  LI[SRT/VTT local] --> TMg
  TMg --> SY[subtitle-sync]
  SY --> RN[subtitle-renderer Shadow DOM]
  LM --> OM[OverlayManager]
  RN --> OM
```

**Pontos fortes:** o domínio já está separado da integração e a interface `PlayerAdapter` já existe. **Lacunas:** não há registro de adapters (só um adapter fixo), não há diagnóstico de por que um vídeo não funciona, não há tratamento de iframe ou Shadow DOM aberto, e `querySelectorAll` não atravessa shadow roots.

## 3. Pesquisa por plataforma

Legenda das dimensões: **TT** = `TextTrack` acessível; **Iframe**; **SD** = Shadow DOM; **DRM**. Todas as avaliações abaixo são **hipóteses a validar**.

| Plataforma | Estrutura / `HTMLVideoElement` | TextTrack | Iframes / Shadow DOM | Legenda própria | Fullscreen | DRM / segurança | Integração permitida e sustentável |
|---|---|---|---|---|---|---|---|
| YouTube (`youtube.com`) | `<video>` no frame principal, player próprio | Normalmente **sem** TextTrack: legendas renderizadas pelo player em DOM (`.ca-caption-segment`); faixas vêm via API interna | Principal: sem iframe. Embeds: iframe cross-origin | Sim (DOM) | Remonta no container do player; precisa teste | Sem DRM para vídeo comum | Legendas locais importadas sobre o vídeo: viável. Ler legendas do player exigiria leitura do DOM ou API interna: frágil, a avaliar contra ToS e política CWS |
| Netflix | `<video>` via MSE | Legendas renderizadas como DOM/imagem pelo player, não via TextTrack | Principal; Shadow DOM não esperado | Sim | Container próprio | **Widevine/EME**; uso de dados da plataforma é sensível | Apenas legenda local do usuário sobre o vídeo, **sem** extração |
| Prime Video | `<video>` via MSE | Similar: renderização própria | Pode usar vários vídeos/camadas | Sim | Container próprio | DRM | Igual ao Netflix |
| Disney+ | `<video>` via MSE; componentes web (possível Shadow DOM) | Provável renderização própria | SD possível | Provável | A testar | DRM | Igual; testar se `querySelector` encontra o vídeo |
| HBO Max / Max | `<video>` via MSE | Provável renderização própria | A testar | Provável | A testar | DRM | Igual |
| Apple TV+ | `<video>` MSE, estrutura de web components | A testar | **SD provável** | Provável | A testar | FairPlay | Igual; precisa de detecção em shadow roots |
| HTML5 puro | `<video>` + `<track>` | **Sim** | Normalmente não | Nativa | Mesma lógica do QA Lab | Não | **Já suportado** (QA Lab validado com 3 faixas) |
| Video.js | `<video>` + TextTracks nativos (modo `hidden`/`showing`) | Sim, com cues carregados | Não | Opcional (`TextTrackDisplay`) | Container próprio | Opcional | Provável compatível; validar |
| Plyr | `<video>` + `<track>` | Sim | Não | Usa `TextTrack` | Container próprio | Opcional | Provável compatível; validar |
| HLS.js | Anexa a `<video>`; legendas WebVTT viram `TextTrack` | Sim (se configurado) | Não | Via TextTrack | — | AES/DRM opcional | Provável compatível; validar |
| Shaka | Anexa a `<video>`; pode usar TextDisplayer próprio | **Depende** da configuração | Não | Possível | — | EME opcional | Parcial; depende do `TextDisplayer` |
| Moodle / Coursera / Udemy / Vimeo | Muitas vezes **iframe** de terceiros (Vimeo, YouTube, Kaltura) ou Video.js | Varia | **Iframe cross-origin** comum | Varia | Varia | Em geral sem DRM, exceto conteúdo protegido | Exige injeção em subframes, o que é uma decisão de permissões |

Pontos transversais:
- **Isolated world:** o content script enxerga o DOM e `TextTrack` do frame (mesmos objetos DOM), mas **não** as variáveis JS do player. Ler APIs do player exigiria `world: "MAIN"`, o que aumenta a superfície de segurança e o risco na CWS.
- **Cross-origin iframe:** só é acessível injetando no próprio frame (`allFrames`/`frameIds`). Com `activeTab` isso funciona para frames do tab ativo se a injeção for explícita; é preciso validar quais frames o `activeTab` cobre.
- **Fullscreen:** `OverlayManager` cobre o caso do container; o caso `fullscreenElement === video` tem fallback e precisa de QA por plataforma.

## 4. Arquitetura universal proposta

| Módulo | Situação | Responsabilidade |
|---|---|---|
| `PlayerDetector` | Existe | Evoluir para varrer shadow roots abertos e reportar frame |
| `PlayerAdapter` | Existe | Manter interface como fronteira de integração |
| `NativeTextTrackAdapter` | Novo (extrair do `Html5VideoAdapter`) | Caminho padrão: `TextTrack` |
| `PlatformRegistry` | Novo | Escolhe adapter por `matches(video)` e hostname; fallback genérico |
| `SubtitleSourceManager` | Novo | Unifica fontes: nativa, local SRT/VTT e, no futuro, adapter específico |
| `SubtitleRenderer` | Existe (`subtitle-renderer`) | Sem mudanças |
| `SynchronizationEngine` | Existe (`subtitle-sync`) | Sem mudanças |
| `CompatibilityDiagnostics` | Novo | Relatório local: vídeo achado? frame? TextTrack? cues? DRM (`mediaKeys`)? Exibido ao usuário e **nunca enviado** |

```mermaid
flowchart TD
  PD[PlayerDetector: frame + shadow roots] --> PR[PlatformRegistry]
  PR --> NA[NativeTextTrackAdapter - padrão]
  PR --> SA[Adapters específicos - só se justificados]
  NA --> SS[SubtitleSourceManager]
  SA --> SS
  LOC[Importação local SRT/VTT] --> SS
  SS --> SE[SynchronizationEngine]
  SE --> SR[SubtitleRenderer]
  PR --> CD[CompatibilityDiagnostics]
  NA --> CD
```

**Regra de separação:** domínio (`subtitle-core`, `-sync`, `-renderer`) nunca importa nada de plataforma. Adapters só entregam `video`, contêiner e fontes de legenda.
**Quando um adapter específico é necessário:** (a) o contêiner correto de overlay difere de `parentElement`; (b) as legendas não existem como `TextTrack`; (c) o vídeo fica em Shadow DOM. Em todos os outros casos, o adapter genérico basta. Para streaming DRM, um adapter só deveria resolver (a) e (c), **nunca** (b).

## 5. Matriz de compatibilidade

Status em escala: Compatível, Compatível parcialmente, Experimental, Incompatível, Não validado. Nada além do QA Lab foi validado.

| Plataforma | Tipo de player | Faixas acessíveis | Integração permitida | Status |
|---|---|---|---|---|
| HTML5 puro (`<track>`) | `<video>` nativo | Sim (3 faixas validadas) | Atual (`activeTab`) | **Compatível** (QA Lab, Chrome Stable) |
| Video.js | `<video>` + TextTrack | Provável | Atual | **Não validado** |
| Plyr | `<video>` + TextTrack | Provável | Atual | **Não validado** |
| HLS.js | `<video>` + MSE | Se WebVTT virar TextTrack | Atual | **Não validado** |
| Shaka Player | `<video>` + MSE | Depende do TextDisplayer | Atual | **Não validado** |
| YouTube | Player proprietário | Provavelmente não | Só legendas locais | **Não validado** |
| Netflix | MSE + DRM | Provavelmente não | Só legendas locais | **Não validado** |
| Prime Video | MSE + DRM | Provavelmente não | Só legendas locais | **Não validado** |
| Disney+ | MSE + DRM | Provavelmente não | Só legendas locais | **Não validado** |
| HBO Max | MSE + DRM | Provavelmente não | Só legendas locais | **Não validado** |
| Apple TV+ | MSE + DRM, Shadow DOM provável | Provavelmente não | Só legendas locais | **Não validado** |
| Vimeo / LMS (iframe) | Iframe cross-origin | Varia | Exige injeção em subframes | **Não validado** |
| Moodle / Coursera / Udemy | Video.js ou iframe | Varia | Atual ou subframes | **Não validado** |

Declarar apenas "Compatível" para HTML5 puro. A página de compatibilidade pública (`docs/user-guide/COMPATIBILITY.md`) deve continuar sem prometer nada além disso.

## 6. Limitações técnicas

1. Injeção só no frame principal.
2. `querySelectorAll('video')` não penetra Shadow DOM.
3. Legendas que o player desenha (DOM/canvas) não são `TextTrack`, então não há cues para ler.
4. O `NativeSubtitleObserver` muda `disabled`→`hidden`, o que depende de o player não reverter o modo.
5. Isolated world: sem acesso às variáveis do player.
6. Fullscreen sobre o próprio `<video>` depende de fallback.
7. Cues de `track.cues` podem ficar `null` para tracks cross-origin sem CORS (`crossorigin`).

## 7. Riscos e viabilidade

| Tipo | Risco | Mitigação |
|---|---|---|
| Técnico | Mudanças frequentes de DOM em players | Preferir caminho genérico e adapters mínimos, testes de contrato |
| Técnico | `world: "MAIN"` aumenta superfície e revisão | Evitar sem justificativa |
| Técnico | DRM impede leitura de mídia (não de `TextTrack`) | Não tocar em mídia; só overlay |
| Produto | Promessa de "funciona no Netflix" sem suporte real | Matriz honesta; status "Não validado" |
| Produto | Legendas próprias do player duplicam as do SubtitleMe | Já mitigado (oculta `showing`), validar por plataforma |
| Manutenção | Custo de um adapter por plataforma | Limitar a casos justificados; ordem por valor |
| CWS | `host_permissions`/`<all_urls>` ou `allFrames` ampliam revisão e causam atrito de instalação | Introduzir só com justificativa; considerar `optional_host_permissions` |
| Privacidade | Qualquer extração de legendas da plataforma muda a história de privacidade | Manter processamento 100% local e sem telemetria |
| Legal | ToS de plataformas | Não extrair/contornar; apenas legendas fornecidas pelo usuário |
| QA | Contas pagas, DRM, regiões | Matriz manual limitada, QA Lab expandido com Video.js/Plyr/HLS.js/Shaka |

**Viabilidade:** HTML5/Video.js/Plyr/HLS.js: alta. Iframes: média, com impacto de permissão. Streaming DRM com legendas nativas: baixa e não recomendada. Streaming DRM com legendas locais do usuário: média, depende de detecção e overlay.

## 8. Permissões

| Cenário | Permissão | Impacto |
|---|---|---|
| Manter atual | `activeTab`, `scripting`, `storage` | Nenhum |
| Subframes do tab ativo | Injeção com `allFrames`/`frameIds` (via `webNavigation` para listar frames, se necessário) | `webNavigation` é nova permissão; avaliar se `scripting` basta para `allFrames` |
| Execução automática | `host_permissions` em hosts específicos ou `optional_host_permissions` | Revisão mais lenta e aviso no install |
| Acesso a variáveis de player | `world: "MAIN"` | Segurança e revisão; evitar |

Recomendação: nenhuma mudança agora. Em sprint futura, prototipar `allFrames` com `activeTab` e medir antes de pedir qualquer permissão.

## 9. Roadmap recomendado

| Sprint | Foco | Critério de aceite |
|---|---|---|
| 26.1 | `CompatibilityDiagnostics` + extração de `NativeTextTrackAdapter` + `PlatformRegistry` (sem mudar permissões) | Testes unitários passam; comportamento v1.0.0 idêntico; diagnóstico local exibe causa |
| 26.2 | Detecção em Shadow DOM aberto | Vídeo em shadow root detectado em fixture; sem regressão no QA Lab |
| 26.3 | QA Lab ampliado: Video.js, Plyr, HLS.js, Shaka | Matriz atualizada só com resultados reais |
| 26.4 | Protótipo de subframes (`allFrames` com `activeTab`) | Decisão documentada de permissão; teste com iframe cross-origin |
| 26.5 | Estudo de YouTube: legendas locais sobre o player, fullscreen | Resultado manual documentado; sem leitura de API interna |
| 26.6 | Viabilidade de serviços DRM só com legendas locais | Relatório; sem extração; decisão go/no-go |
| 26.7 | QA multiplataforma + atualização do `COMPATIBILITY.md` | Todos os itens marcados com evidência |

Qualquer mudança de código gera versão nova da extensão e nova submissão à CWS: planejar como release separado (1.1.0).

## 10. Confirmação de restrições

Nenhum código, manifest, permissão, pacote ou Stremio Addon alterado. Nenhum commit, push, tag, release ou deploy.
