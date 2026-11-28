# Sprint 26.1 — Compatibility Foundation

Branch de trabalho: `sprint-26-1-compat-foundation` (sem commit). A v1.0.0 aprovada, o manifest, as permissões e o Stremio Addon não foram alterados.

## Arquitetura implementada
```mermaid
flowchart TD
  PD[PlayerDetector] --> LM[PlayerLifecycleManager]
  LM --> PR[PlatformRegistry: prioridade, ordem de registro]
  PR -->|match| SA[Adaptadores registrados - nenhum ainda]
  PR -->|fallback| NA[NativeTextTrackAdapter]
  SA --> S[PlayerSession.adapter]
  NA --> S
  S --> NO[NativeSubtitleObserver] --> TM[subtitle-core] --> SY[subtitle-sync] --> RN[subtitle-renderer]
  S --> OM[OverlayManager]
  LM --> CD[CompatibilityDiagnostics, local]
```

## Contratos
- `PlayerAdapter` (`player-adapter.ts`): ganhou `priority?` e `matches(video, context?)`. `AdapterMatchContext = { isTopFrame }` (sem URL/hostname). Os demais métodos não mudaram.
- `NativeTextTrackAdapter` (`native-text-track-adapter.ts`): código movido de `Html5VideoAdapter` (id `html5-generic` mantido). `Html5VideoAdapter` continua exportado como alias, sem duplicação. A restauração dos modos das faixas continua no `NativeSubtitleObserver`, que não foi alterado.
- `PlatformRegistry` (`platform-registry.ts`): `register` (rejeita id duplicado ou id do fallback), `unregister`, `has`, `list`, `select`. A ordem é prioridade decrescente e depois ordem de registro, o que é determinístico. `select` retorna `{adapter, isFallback, candidateCount}` ou `null`. Um adaptador que lança exceção em `matches` é tratado como não correspondente.
- `CompatibilityDiagnostics` (`compatibility-diagnostics.ts`): `collectCompatibilityDiagnostics` é uma função pura e local.
- `PlayerLifecycleManager`: aceita `platformRegistry` (ou `adapter` como fallback), seleciona o adaptador por vídeo, guarda `session.adapter` e expõe `getCompatibilityReport()` e `getPlatformRegistry()`. Um vídeo continua com uma sessão, um overlay e um observer.

## Diagnóstico
Campos: vídeo detectado, quantidade de vídeos, `isTopFrame`, adaptador e uso do fallback, quantidade de TextTracks, tipos, idiomas, quantidade de cues, contêiner de overlay, fullscreen e motivos.

| Situação | Status | Motivo |
|---|---|---|
| Sem vídeo | `unknown` | `no-video-detected` |
| Nenhum adaptador | `unsupported` | `no-adapter-matched` |
| Sem contêiner | `unsupported` | `overlay-container-unavailable` |
| Faixas inacessíveis | `unknown` | `text-tracks-inaccessible` |
| Sem faixas nativas | `partially-compatible` | `no-text-tracks` (importação local SRT/VTT segue funcionando) |
| Faixas sem cues | `partially-compatible` | `no-cues-loaded` |
| Faixas com cues | `compatible` | — |

Exemplo:
```json
{"status":"compatible","videoDetected":true,"videoCount":1,"isTopFrame":true,"adapterId":"html5-generic","usedFallback":true,"textTrackCount":3,"subtitleTrackKinds":["subtitles"],"languages":["en","es","pt-BR"],"cueCount":18,"overlayContainerAvailable":true,"fullscreen":false,"reasons":[]}
```
O relatório não contém texto de legenda nem hostname, não infere DRM e não é enviado a lugar nenhum. Não existe telemetria.

## Testes
Arquivo novo: `tests/unit/compatibility-foundation.test.ts`. Cobre registro, remoção, prioridade, seleção, fallback, ausência de adaptador, múltiplos candidatos, duplicados, adaptador com exceção, alias, status do diagnóstico e ciclo de vida (sem duplicação, dispose).

## Limitações
- Nenhum adaptador específico existe; o registro só tem o fallback.
- O diagnóstico ainda não está exposto na UI nem no popup, só via API do lifecycle.
- Continua valendo: injeção só no frame principal e sem Shadow DOM.
- O diagnóstico lê `track.cues`, que fica `null` para faixas desabilitadas antes do observer ativá-las.

## Próximos passos
Sprint 26.2: detecção em Shadow DOM aberto e exposição do diagnóstico no popup, sem novas permissões.
