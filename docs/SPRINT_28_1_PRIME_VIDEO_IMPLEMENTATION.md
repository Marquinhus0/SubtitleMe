# SubtitleMe — Sprint 28.1: Prime Video Pilot Implementation

**Data:** 2026-11-28  
**Branch:** `sprint-28-1-prime-video-pilot`  
**Base:** `sprint-27-0-consolidated` (`d3e62f2119472f526222be1e343a29f109b6df1b`)

---

## 1. Decisão Arquitetural (Fase 4)

A investigação real no Prime Video (`Chrome/158.0.0.0`) demonstrou que **não há necessidade de introduzir a camada paralela `StreamingPlatformAdapter` neste momento**:

1. `PlayerDetector`, `PlatformRegistry`, `PlayerAdapter`, `OverlayManager`, `PlayerLifecycleManager` e `CompatibilityDiagnostics` já atendem integralmente ao Prime Video.
2. O único gap genérico identificado foi no ranking de múltiplos vídeos: o Prime Video mantém um `<video>` ocioso (`readyState: 0`, `duration: 0`, `.draper-player-container`) simultaneamente ao filme principal (`readyState: 4`, `duration: 6204`, `#dv-web-player`).
3. **Solução limpa e de alto reuso:**
   - **Melhoria genérica em `scoreVideoCandidate()` (`player-detector.ts`):** bonificar vídeos com mídia carregada (`readyState >= 1 || duration > 0`, `+250`) e penalizar placeholders vazios (`-250`), beneficiando todas as plataformas de streaming.
   - **Adaptador leve `PrimeVideoAdapter` (`adapters/prime-video-adapter.ts`, `id: 'prime-video'`, `playerName: 'Prime Video'`, `priority: 28`):** utiliza exclusivamente marcadores DOM públicos e semânticos (`#dv-web-player`, `.atvwebplayersdk-video-surface`), **ignorando classes hasheadas**, seleciona `#dv-web-player` como contêiner preferencial de overlay/fullscreen e reporta `'custom-caption-renderer'` quando `video.textTracks` não expõe cues.

---

## 2. UX e Diagnósticos (Fase 7)

Reutilizando o `CompatibilityPanel.vue` e o destaque de importação da Sprint 26.7 (em EN e PT-BR, sem novas strings necessárias):
- Exibe `Prime Video` na linha de integração (`playerName`).
- Exibe `Parcialmente compatível` / `Partially compatible` (nunca inflado para `Compatível` sem faixas nativas).
- Exibe `Overlay local: Disponível (.srt/.vtt)` → `Ativo (.srt/.vtt)` ao importar arquivos locais.
- Destaca discretamente o botão **Importar Arquivo / Import File** quando `custom-caption-renderer` está ativo sem overlay local.

---

## 3. QA e Separação de Evidências (Fase 6)

- **Fixture controlada:** `tools/qa-lab/public/players/prime-video.html` (reproduz fielmente os 2 `<video>` observados, `#dv-web-player`, `.atvwebplayersdk-video-surface`, `.draper-player-container`, troca SPA de episódio e reconstrução de contêiner).
- **Testes unitários:** `tests/unit/prime-video-pilot.test.ts` (`4/4` cenários).
- **Testes E2E Chromium:** `tests/e2e/qa-lab-prime-video.mjs` (`4/4` cenários: ranking ativo vs. ocioso, importação local SRT+VTT + play/pause/seek/speed 2x, troca SPA de episódio e reconstrução do player).
- **Testes reais pendentes em `primevideo.com`:** após recarregar `apps/chrome-extension/dist`, validar ao vivo a exibição de legendas locais `.srt`/`.vtt`, fullscreen e troca de episódio em uma sessão real do proprietário.

---

## 4. Segurança e Privacidade

- `manifest.json`: **inalterado** (MV3, `storage`, `activeTab`, `scripting`; sem `host_permissions`, `allFrames` ou `world: "MAIN"`).
- `apps/stremio-addon/` e releases `v1.0.0` / `v1.0.1`: **intocados**.
- Zero acesso a APIs privadas, rede, tokens, DRM ou scraping de legendas.
