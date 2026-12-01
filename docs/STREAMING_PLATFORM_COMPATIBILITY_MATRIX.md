# SubtitleMe — Streaming Platform Compatibility Matrix (Atualizada — Sprint 29.11 / v2.0.0 Prep)

**Data:** 2026-12-01  
**Branch de referência:** `sprint-29-7-1-security-hardening`  
**Estratégia:** `MAXIMUM COMPATIBILITY` — Trilha `STREAMING PLATFORMS` (Opt-in ADR-001 + Hardening 29.4 / 29.7.1 / 29.7.2 + Advanced Appearance 29.6)  
**Regra obrigatória:** Nenhum serviço comercial é declarado compatível antes de validação real controlada. Compatibilidade universal não é garantida. Disney+ e Apple TV+ permanecem **`NOT TESTED` (`NT`)**.

---

## Legenda de Níveis de Compatibilidade

| Código | Nível | Definição |
|---|---|---|
| **C1** | Nativo completo | Vídeo e legendas nativas (`TextTrack`) acessíveis por interfaces públicas; legendas duplas nativas + overlay local funcionais. |
| **C2** | Overlay local | Vídeo acessível e contêiner de overlay válido, porém legendas nativas não expostas via `TextTrack` (renderizador próprio); legendas locais `.srt`/`.vtt` duplas funcionais. |
| **C3** | Parcial | Detecção ou overlay funciona com restrições relevantes (ex.: perda em troca de episódio, fullscreen limitado ou múltiplos vídeos concorrentes). |
| **C4** | Restrito | Acesso bloqueado ou degradado por Shadow DOM fechado, iframe cross-origin ou política rígida de contêiner. |
| **C5** | Não suportado | Incompatibilidade estrutural ou restrição que impede operação segura sem violar política de privacidade/segurança. |
| **NT** | Não testado | Ainda sem validação manual controlada em ambiente real. |

---

## Matriz das Plataformas Prioritárias

| Plataforma | Status da Pesquisa | Detecção do Player | Acesso a Vídeo | Legendas Nativas | Overlay Local | Dual Subtitles | Sincronização | Fullscreen | Iframes | Shadow DOM | Testes Automatizados | Testes Manuais | Limitações Conhecidas / Hipóteses | Próximo Passo |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| **Netflix** | **Piloto 29.0 concluído e validado ao vivo** (ADR-001 opt-in `optional_host_permissions`) | **PASS** (`NetflixAdapter` em `.watch-video--player-view` / `/watch`; ignora `/browse`) | **PASS** (`<video>` ativo, `currentTime`/`duration` acessíveis) | **PASS — 2 faixas nativas opt-in** (`getTimedTextTrackList` + `PerformanceObserver` TTML `imsc1.1/text`, sem monkey-patching, 100% local) | **PASS** (Shadow DOM + supressão reversível de `.player-timedtext`) | **PASS** (2 legendas nativas simultâneas + fallback local `.srt`/`.vtt`) | **PASS** (ao vivo no Chrome Stable) | **PASS** (ao vivo no Chrome Stable) | **Observado** (`1` iframe auxiliar; `<video>` no top-frame) | **Observado** (`5` open shadows; `<video>` no top-frame) | **PASS** (`netflix-native-pilot.test.ts`, `dual-subtitle-experience.test.ts`, `49/49` Vitest) | **PASS ao vivo** (`Chrome/158`: `/browse` → `/watch` → troca de título/episódio, 2 idiomas nativos, fullscreen e seek) | Requer opt-in explícito do usuário (`*://*.netflix.com/*`) e 1 reload da aba após ativação inicial. | Replicar o mesmo padrão ADR-001 para **Prime Video** e **Max** na próxima sprint. |
| **Prime Video** | **Piloto 29.1 concluído e validado ao vivo** (ADR-001 opt-in `optional_host_permissions`) | **PASS** (`PrimeVideoAdapter` em `#dv-web-player`, sem sobrescrever `position: fixed`) | **PASS** (`1536×730`, `currentTime`/`duration` acessíveis) | **PASS — 2 faixas nativas opt-in** (`PlaybackResources` / `StartSession` `subtitleUrls` + TTML2 completo, 100% local) | **PASS** (Shadow DOM + supressão reversível de `.atvwebplayersdk-captions-overlay`) | **PASS** (2 legendas nativas simultâneas + fallback local `.srt`/`.vtt`) | **PASS** (ao vivo no Chrome Stable) | **PASS** (ao vivo no Chrome Stable) | **Observado** (`0` iframes) | **Observado** (`6` open shadows; `<video>` no top-frame) | **PASS** (`prime-video-pilot.test.ts`, `prime-video-native-pilot.test.ts`, `qa-lab-prime-video.mjs`, `50/50` Vitest) | **PASS ao vivo** (`Chrome/158`: Home intacta + player `#dv-web-player` normal + 2 legendas nativas simultâneas) | Requer opt-in explícito do usuário (`*://*.primevideo.com/*`) e 1 reload da aba após ativação inicial. | Replicar o mesmo padrão ADR-001 para **Max** (`Sprint 29.2`). |
| **Disney+** | Pesquisa concluída (Sprint 28.0) | `NOT TESTED` | `NOT TESTED` | `NOT TESTED` | `NOT TESTED` | `NOT TESTED` | `NOT TESTED` | `NOT TESTED` | `NOT TESTED` | `NOT TESTED` | `NOT TESTED` | `NOT TESTED` | Se Shadow DOM do player for fechado (`closed`), detecção fica restrita (`C4`); ainda não inspecionado ao vivo. | Manter `NOT TESTED` até sprint dedicada. |
| **Max** | **Piloto 29.2 concluído e validado ao vivo** (ADR-001 opt-in `optional_host_permissions`) | **PASS** (`MaxAdapter` em `#layer-root-player-screen` / `/video/watch`; ignora home) | **PASS** (`1536×730`, `currentTime`/`duration` acessíveis) | **PASS — 2 faixas nativas opt-in** (`PerformanceObserver` puro em `.mpd` multi-Period + compensação automática de anúncios SSAI + WebVTT, zero monkey-patching, 100% local) | **PASS** (Shadow DOM `fixed` + supressão reversível de `[data-testid="caption_renderer_overlay"]`) | **PASS** (2 legendas nativas simultâneas + fallback local `.srt`/`.vtt`) | **PASS** (ao vivo no Chrome Stable, incluindo títulos com anúncios SSAI) | **PASS** (ao vivo no Chrome Stable) | **Observado** (`8` iframes auxiliares; `<video>` no top-frame) | **Observado** (`5` open shadows; `<video>` no top-frame) | **PASS** (`max-native-pilot.test.ts`, `dual-subtitle-experience.test.ts`, `51/51` Vitest) | **PASS ao vivo** (`Chrome/158`: filmes e séries com e sem anúncios SSAI, troca de título SPA, 2 idiomas nativos simultâneos) | Requer opt-in explícito do usuário (`*://*.max.com/*` e `*://*.hbomax.com/*`) e 1 reload da aba após ativação inicial. | Consolidar Sprints 28.x–29.2 ou expandir ADR-001 para Disney+ / Apple TV+. |
| **Apple TV+** | Pesquisa concluída (Sprint 28.0) | `NOT TESTED` | `NOT TESTED` | `NOT TESTED` | `NOT TESTED` | `NOT TESTED` | `NOT TESTED` | `NOT TESTED` | `NOT TESTED` | `NOT TESTED` | `NOT TESTED` | `NOT TESTED` | Diferença entre Safari (HLS/FairPlay) e Chrome (MSE/Widevine); ainda não inspecionado ao vivo. | Manter `NOT TESTED` até sprint dedicada. |

---

## Classificação Detalhada por Dimensão (Evidência Atual — Sprint 29.3)

| Plataforma | Detecção | Legendas Nativas (Opt-in ADR-001) | SRT/VTT Local | 2 Legendas Simultâneas | Sincronização | Fullscreen | Troca de Episódios | Estabilidade | Classificação Atual |
|---|---|---|---|---|---|---|---|---|---|
| **Netflix** | `PASS` | `PASS` *(opt-in)* | `PASS` *(unit)* / `PENDING` *(ao vivo)* | `PASS` *(ao vivo)* | `PASS` *(ao vivo)* | `PASS` *(ao vivo)* | `PASS` *(ao vivo)* | `PASS` *(ao vivo)* | `C1 (Opt-in ADR-001)` |
| **Prime Video** | `PASS` | `PASS` *(opt-in)* | `PASS` *(fixture)* / `PENDING` *(ao vivo)* | `PASS` *(ao vivo)* | `PASS` *(ao vivo)* | `PASS` *(ao vivo)* | `PENDING` *(granular)* | `PASS` *(ao vivo)* | `C1 (Opt-in ADR-001)` |
| **Disney+** | `NT` | `NT` | `NT` | `NT` | `NT` | `NT` | `NT` | `NT` | `NOT TESTED` |
| **Max** | `PASS` | `PASS` *(opt-in + SSAI)* | `PASS` *(unit)* / `PENDING` *(ao vivo)* | `PASS` *(ao vivo)* | `PASS` *(ao vivo, incl. SSAI)* | `PASS` *(ao vivo)* | `PASS` *(ao vivo)* | `PASS` *(ao vivo)* | `C1 (Opt-in ADR-001)` |
| **Apple TV+** | `NT` | `NT` | `NT` | `NT` | `NT` | `NT` | `NT` | `NT` | `NOT TESTED` |
