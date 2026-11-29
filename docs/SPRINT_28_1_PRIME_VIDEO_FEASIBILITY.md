# SubtitleMe — Sprint 28.1: Prime Video Feasibility Report

**Data da investigação:** 2026-11-28  
**Ambiente observado:** Google Chrome Stable `Chrome/158.0.0.0` (Windows 11)  
**Branch:** `sprint-28-1-prime-video-pilot` (a partir de `sprint-27-0-consolidated` @ `d3e62f2`)  
**Cenário testado:** Reprodução real de conteúdo no Prime Video (`primevideo.com`) inspecionada exclusivamente por propriedades públicas do DOM (sem APIs privadas, sem interceptação de rede, sem DRM/tokens e sem leitura de legendas privadas).

---

## 1. Evidência Observada em Tempo Real (Chrome/158.0.0.0)

Saída JSON coletada diretamente na aba de reprodução real do Prime Video pelo proprietário:

- **Vídeos no DOM (`2` elementos `<video>` simultâneos):**
  1. **Vídeo 0 (placeholder/idle):** `1536×664`, `readyState: 0`, `paused: true`, `currentTime: 0`, `duration: 0`, `textTracks: []`, ancestrais: `div.` → `div.atvwebplayersdk-video-surface.f1q6xino` → `div.f1prfwap` → `div.draper-player-container`.
  2. **Vídeo 1 (reprodução principal ativa):** `1536×730`, `readyState: 4`, `paused: true`, `currentTime: 1664`, `duration: 6204`, `playbackRate: 1`, `textTracks: []`, ancestrais: `div.` → `div.atvwebplayersdk-video-surface.fk9ydtn` → `div.f1prfwap` → `div#dv-web-player.dv-player-fullscreen`.
- **Shadow DOM / Iframes:** `openShadows: 6`, `iframes: 0` (vídeo principal diretamente no documento raiz, fora de iframes e fora de Closed Shadow DOM).
- **Legendas nativas (`video.textTracks`):** `[]` (vazio mesmo com `readyState: 4` e reprodução em `1664s / 6204s`), comprovando que o Prime Video utiliza **renderizador próprio de legendas** no Chrome Stable.

---

## 2. Separação entre Evidência, Documentação, Hipótese e Desconhecido

| Item | Classificação | Detalhe |
|---|---|---|
| Presença de `<video>` acessível no DOM raiz (`iframes: 0`) | **Evidência observada** | `2` elementos `<video>` visíveis no documento principal. |
| Presença simultânea de `<video>` ocioso (`readyState: 0`, `.draper-player-container`) e `<video>` ativo (`readyState: 4`, `#dv-web-player`) | **Evidência observada** | Exige priorização por `readyState`/`duration` no `PlayerDetector` para não selecionar o vídeo vazio. |
| `video.textTracks` vazio (`[]`) durante reprodução ativa | **Evidência observada** | Confirma ausência de faixas HTML5 nativas acessíveis no Chrome Stable. |
| Contêineres públicos semânticos `#dv-web-player` e `.atvwebplayersdk-video-surface` | **Evidência observada** | Classes hasheadas (`.fk9ydtn`, `.f1prfwap`, `.f1q6xino`) identificadas e explicitamente **descartadas** para evitar fragilidade. |
| Pipeline master TTML/SMPTE-TT/WebVTT e DRM Widevine | **Documentação oficial** | AWS Elemental / Prime Video Direct. |
| Overlay local `.srt`/`.vtt` + fullscreen em `#dv-web-player` + troca de episódio SPA ao vivo em `primevideo.com` | **Hipótese validada em fixture local / Pendente em produção real** | Aguardando validação manual pós-build no `primevideo.com`. |

---

## 3. Classificação por Capacidade (Prime Video)

| Capacidade | Classificação Real (`primevideo.com`) | Classificação em Fixture Local (`qa-lab-prime-video.mjs`) | Observação |
|---|---|---|---|
| Detecção do `<video>` principal | **PASS** *(observado)* | **PASS** | `readyState: 4`, `duration: 6204`, `1536×730` |
| Acesso ao relógio (`currentTime`, `duration`, `playbackRate`) | **PASS** *(observado)* | **PASS** | `currentTime: 1664`, `duration: 6204`, `playbackRate: 1` |
| Contêiner de overlay acessível (`#dv-web-player`) | **PASS** *(observado)* | **PASS** | No top-frame (`iframes: 0`) |
| Legendas nativas via `video.textTracks` | **BLOCKED** *(renderizador próprio)* | **BLOCKED** *(por design)* | `textTracks: []`; sem scraping |
| Importação e overlay local `.srt` + `.vtt` | **NOT TESTED** *(ao vivo)* | **PASS** | Pronto para validação manual pós-build |
| Play / Pause / Seek / Speed | **NOT TESTED** *(ao vivo)* | **PASS** | Relógio público acessível |
| Fullscreen (`#dv-web-player`) | **NOT TESTED** *(ao vivo)* | **PASS** | Contêiner `#dv-web-player.dv-player-fullscreen` |
| Navegação SPA / troca de episódio | **NOT TESTED** *(ao vivo)* | **PASS** | `MutationObserver` + `WeakMap` |

---

## 4. Classificação Preliminar e Recomendação Técnica

- **Classificação preliminar:** **`C2` (Overlay local independente `.srt`/`.vtt`)** — viabilidade estrutural comprovada em Chrome Stable (`Chrome/158.0.0.0`); pendente confirmação manual pós-build de exibição ao vivo em `primevideo.com`.
- **Recomendação técnica:** Implementar suporte mínimo e não invasivo reutilizando 100% da arquitetura existente (`PlayerAdapter` + `PlatformRegistry` + `PlayerDetector`), sem criar ainda uma camada paralela `StreamingPlatformAdapter` e sem adicionar permissões.
