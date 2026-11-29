# Sprint 28.4 — Dual Subtitle Experience (Hybrid Mode & Local Overlay Validation)

## 1. Resumo executivo

A **Sprint 28.4** auditou a arquitetura atual do SubtitleMe para **Modo Híbrido** (1 legenda nativa visual da plataforma + 1 legenda local do SubtitleMe) e **Modo Dual Local** (2 legendas `.srt`/`.vtt` simultâneas), identificou e corrigiu **4 defeitos arquiteturais reais** que afetavam diretamente a experiência em produção e validou todas as correções com **100% de aprovação** na regressão automatizada (`48/48` suítes Vitest, `248 passed | 1 skipped`, `7/7` suítes E2E).

Os testes manuais ao vivo em **Prime Video**, **Max** e **Netflix** permanecem registrados como **`PENDING`** (não declarados como `PASS`), pois durante a sprint o proprietário do projeto decidiu **revisar formalmente as restrições de produto** para priorizar a captura de **duas legendas nativas** começando pela **Netflix** (formalizado em [ADR_001_OTT_NATIVE_SUBTITLE_CAPTURE_POLICY.md](file:///e:/SubtitleMe/SubtitleMe/docs/ADR_001_OTT_NATIVE_SUBTITLE_CAPTURE_POLICY.md)).

---

## 2. Objetivos

- Auditar `PlayerDetector`, `PlayerLifecycleManager`, `OverlayManager`, `TrackManager`, `MediaSyncController`, `NativeTextTrackAdapter`, `PrimeVideoAdapter`, `subtitle.store.ts`, `FileImporter`, `SubtitleControls` e `CompatibilityPanel`.
- Corrigir defeitos encontrados preservando a arquitetura existente e as permissões (`storage`, `activeTab`, `scripting`).
- Executar regressão automatizada completa (`typecheck`, `lint`, `test`, `build` e todas as 7 suítes E2E).
- Atualizar a matriz de compatibilidade separando resultados automatizados/fixtures de validação manual real.

---

## 3. Estado Git inicial

- **Branch de origem**: `sprint-28-3-netflix-native-subtitle-feasibility` (`HEAD d3e62f2119472f526222be1e343a29f109b6df1b`).
- **Branch isolada criada**: `sprint-28-4-dual-subtitle-experience` (preservando todas as alterações locais das Sprints 28.1–28.3, sem commits).
- **Documentos das Sprints 28.1, 28.1.1, 28.2 e 28.3**: todos presentes e preservados.

---

## 4. Auditoria arquitetural

Respostas às 10 questões da Fase 2:

1. **Suporte a dois slots locais**: Sim, `TrackManager` e `ShadowRenderer` já suportam `primary` e `secondary` independentes, porém `PlayerLifecycleManager.applyLocalTracksToSession` e `subtitle.store.ts` apresentavam defeitos ao desselecionar/trocar slots e ao reabrir o popup (corrigidos nesta sprint).
2. **Faixa nativa visual da plataforma + faixa local (Modo Híbrido)**: Sim; o Shadow DOM do SubtitleMe não remove nem interfere em renderizadores proprietários externos (como `div.player-timedtext` da Netflix com `top: 79%`).
3. **Overlay independente de `TextTrack`**: Sim, `OverlayManager` + `ShadowRenderer` dependem apenas do `<video>` e do contêiner ancestral.
4. **Posicionamento**: Flexbox no `.sm-stage` dentro do Shadow DOM com `data-position="bottom"` ou `"top"` configurável pelo usuário.
5. **Fullscreen**: `OverlayManager` escuta `fullscreenchange`, remonta o host dentro de `document.fullscreenElement` quando é wrapper ancestral e aplica `position: fixed; inset: 0; z-index: 2147483647`.
6. **Acompanhamento de `currentTime`**: `MediaSyncController` (`raf-scheduler.ts`) usa `requestAnimationFrame` enquanto o vídeo está tocando e cancela imediatamente em `pause`/`ended`.
7. **Pause, play, seek e playbackRate**: tratados por listeners dedicados (`play`, `playing`, `pause`, `seeking`, `seeked`, `ratechange`, `durationchange`, `loadedmetadata`, `ended`).
8. **Limpeza de sessões**: `PlayerLifecycleManager.unregisterVideo` e `session.dispose()` removem listeners, desconectam observers e desmontam o Shadow DOM.
9. **Troca de episódio**: suportada tanto via substituição do `<video>` (MutationObserver) quanto via troca de mídia no mesmo `<video>` (`emptied`/`loadedmetadata`, reforçado nesta sprint com `reconcileMountContainer()`).
10. **Limitações CSS / Shadow DOM / contêineres**: `fullscreenElement === video` impede overlays no DOM por limitação do navegador (detectado e comunicado honestamente pelo `CompatibilityPanel`); plataformas Classe C desenham legendas nativas na base da tela, exigindo posicionamento **Topo** no Modo Híbrido para evitar sobreposição visual.

---

## 5. Problemas encontrados

1. **Desseleção e troca de slots locais (`player-lifecycle.ts`)**: `applyLocalTracksToSession` ignorava `null`, impedindo limpar um slot local (ex.: alternar de Dual Local para Modo Híbrido) e falhava silenciosamente ao inverter um arquivo entre `primary` e `secondary` por colisão no `TrackManager`.
2. **Perda da seleção local ao reabrir o Popup (`subtitle.store.ts`)**: `primaryRecordId` e `secondaryRecordId` reiniciavam como `null` sem hidratação a partir de `playerStatus.selectedPrimaryTrackId` / `selectedSecondaryTrackId` (`runtime:player-X:local:<id>`), causando sobrescrita acidental do outro slot ao salvar nova seleção.
3. **Promoção tardia de `<video>` pausado com mídia carregada (`player-detector.ts`)**: `trackVideo` não escutava `loadedmetadata`, atrasando o ranking baseado em `readyState >= 1` até a interação do usuário.
4. **Reconciliação de contêiner em troca de mídia SPA (`player-lifecycle.ts`)**: `onSourceChange` (`emptied`/`loadedmetadata`) não chamava `overlayManager.reconcileMountContainer()`.

---

## 6. Correções implementadas

- [player-lifecycle.ts](file:///e:/SubtitleMe/SubtitleMe/apps/chrome-extension/src/content/player-lifecycle.ts): limpeza prévia de slots locais desselecionados/trocados em `applyLocalTracksToSession` + chamada a `session.overlayManager.reconcileMountContainer()` em `onSourceChange`.
- [subtitle.store.ts](file:///e:/SubtitleMe/SubtitleMe/apps/chrome-extension/src/stores/subtitle.store.ts): hidratação automática de `primaryRecordId` e `secondaryRecordId` a partir de `playerStatus` via `extractLocalRecordIdFromRuntimeTrackId` e `hydrateSelectionsFromPlayerStatus`.
- [player-detector.ts](file:///e:/SubtitleMe/SubtitleMe/apps/chrome-extension/src/content/player-detector.ts): listener `loadedmetadata` em `trackVideo` com limpeza correspondente em `untrackVideo`.
- [dual-subtitle-experience.test.ts](file:///e:/SubtitleMe/SubtitleMe/tests/unit/dual-subtitle-experience.test.ts): nova suíte unitária cobrindo Dual Local, Modo Híbrido, desseleção/swap de slots, offsets independentes, seek/pause/playbackRate, fullscreen, troca de episódio/reconstrução de player e hidratação do `useSubtitleStore`.

---

## 7. Testes automatizados

| Comando | Resultado |
|---|---|
| `corepack pnpm -r typecheck` | **PASS** (todos os pacotes e apps) |
| `corepack pnpm lint` | **PASS** (`0` erros, `0` warnings) |
| `corepack pnpm test` | **PASS** (`48/48` arquivos, `248 passed \| 1 skipped`) |
| `corepack pnpm -r build` | **PASS** (`apps/chrome-extension/dist` compilado) |

---

## 8. Testes em fixtures (E2E)

| Suíte E2E | Resultado |
|---|---|
| `node tests/e2e/qa-lab.mjs` | **PASS** (`consoleErrors: 0`, `pageErrors: 0`) |
| `node tests/e2e/qa-lab-shadow.mjs` | **PASS** (`8/8`) |
| `node tests/e2e/qa-lab-iframes.mjs` | **PASS** (`9/9`) |
| `node tests/e2e/qa-lab-adapters.mjs` | **PASS** (`6/6`) |
| `node tests/e2e/chrome-extension.mjs` | **PASS** (Chromium real, `pageErrors: 0`) |
| `node tests/e2e/qa-lab-custom-renderer.mjs` | **PASS** (`5/5`) |
| `node tests/e2e/qa-lab-prime-video.mjs` | **PASS** (`4/4`) |

---

## 9. Testes manuais por plataforma

| Plataforma | Status Manual Real | Observação |
|---|---|---|
| **Prime Video** | **`PENDING`** | Requer execução autenticada no Chrome Stable com `apps/chrome-extension/dist`. |
| **Max** | **`PENDING`** | Requer execução autenticada no Chrome Stable com `apps/chrome-extension/dist`. |
| **Netflix** | **`PENDING`** | Evidência adicional coletada confirmou posicionamento da legenda nativa (`div.player-timedtext-text-container`, `top: 79.0036%`), compatível com Modo Híbrido no topo; testes completos de reprodução permanecem `PENDING` com prioridade redirecionada para Sprint 29.0 (captura nativa Netflix). |
| **Disney+** | **`NOT TESTED`** | Mantido sem alteração. |
| **Apple TV+** | **`NOT TESTED`** | Mantido sem alteração. |

---

## 10. Resultados do modo híbrido

- **Automatizado / Fixture**: **PASS** (coexistência de legenda visual externa da plataforma + 1 faixa local no SubtitleMe, desseleção limpa de slot e preservação intacta do DOM nativo).
- **Manual em serviços reais (Prime Video / Max / Netflix)**: **`PENDING`** (não declarado `PASS`).

---

## 11. Resultados de duas legendas locais

- **Automatizado / Fixture**: **PASS** (2 slots locais simultâneos, idiomas distintos, offsets independentes, swap entre slots e hidratação ao reabrir popup).
- **Manual em serviços reais**: **`PENDING`**.

---

## 12. Sincronização

- **Automatizado / Fixture**: **PASS** (play, pause, seek, `playbackRate: 1.5x/2x`, offset independente por slot).
- **Manual em serviços reais**: **`PENDING`**.

---

## 13. Fullscreen

- **Automatizado / Fixture**: **PASS** (wrapper fullscreen `fixed; inset: 0; z-index: 2147483647` + restauração limpa na saída).
- **Manual em serviços reais**: **`PENDING`**.

---

## 14. Limitações

- Testes manuais ao vivo em Prime Video, Max e Netflix ainda não executados (`PENDING`).
- Modo Híbrido e Modo Dual Local exigem arquivos `.srt`/`.vtt` locais e não substituem a captura de duas legendas nativas das plataformas OTT.

---

## 15. Matriz atualizada

Atualizada em [STREAMING_PLATFORM_COMPATIBILITY_MATRIX.md](file:///e:/SubtitleMe/SubtitleMe/docs/STREAMING_PLATFORM_COMPATIBILITY_MATRIX.md) distinguindo validação automatizada/fixture de validação manual real (`PENDING`) e preservando **Disney+** e **Apple TV+** como `NOT TESTED`.

---

## 16. Segurança e privacidade

- **Permissões no `manifest.json`**: inalteradas nesta sprint (`storage`, `activeTab`, `scripting`).
- Zero interceptação de rede, zero `world: MAIN`, zero bypass de DRM, zero telemetria, zero backend, zero upload.

---

## 17. Integridade dos releases

- `dist/release/subtitleme-chrome-v1.0.0.zip`: `1AD6F228390B3CE17E77A4A863BABD2655D281F9F4B3A7AEC01D58DDC9DC0F99` (**Intacto**)
- `dist/release/subtitleme-stremio-v1.0.1.tar.gz`: `AE0C27694B609C9585266AF4A8F72F55A9E1412E78A58A1BE2C6061A08B40E5D` (**Intacto**)

---

## 18. Estado Git final

- **Branch**: `sprint-28-4-dual-subtitle-experience`
- **HEAD**: `d3e62f2119472f526222be1e343a29f109b6df1b`
- **Operações remotas/commits**: nenhuma executada (`commit`, `push`, `merge`, `tag`, release, deploy ou publicação).

---

## 19. Critérios de aceite

- [x] Auditoria arquitetural concluída.
- [x] Estado Git inicial registrado.
- [x] Branch isolada criada preservando alterações.
- [ ] Prime Video testado manualmente (**PENDING** — depende de ação do proprietário).
- [ ] Max testado manualmente (**PENDING** — depende de ação do proprietário).
- [ ] Netflix testada manualmente (**PENDING** — depende de ação do proprietário).
- [x] Modo híbrido e duas legendas locais auditados, corrigidos e validados em testes automatizados/fixtures (validação manual ao vivo **PENDING**).
- [x] Regressão automatizada completa executada (`48/48` Vitest, `7/7` E2E).
- [x] Matriz atualizada separando evidência automatizada de manual (`PENDING`), mantendo Disney+ e Apple TV+ como `NOT TESTED`.
- [x] Permissões e releases preservados; nenhuma operação remota executada.

---

## 20. Recomendação para a próxima sprint

Iniciar a **Sprint 29.0 — Netflix Native Dual Subtitles Pilot**, sob a nova política formalizada no [ADR_001_OTT_NATIVE_SUBTITLE_CAPTURE_POLICY.md](file:///e:/SubtitleMe/SubtitleMe/docs/ADR_001_OTT_NATIVE_SUBTITLE_CAPTURE_POLICY.md), usando `optional_host_permissions` opt-in para `*://*.netflix.com/*`, observação read-only de metadados de legendas TTML/DFXP em `world: "MAIN"` com ponte validada via `window.postMessage`, parser TTML/DFXP no `@subtitleme/subtitle-parser` e renderização de **2 idiomas nativos simultâneos** no `TrackManager` + `OverlayManager` existentes.
