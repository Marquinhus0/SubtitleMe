# Sprint 26.2 — Open Shadow DOM Detection & Compatibility UI

Branch: `sprint-26-1-compat-foundation` (sem commit). Sem mudança em manifest, permissões, `host_permissions`, `allFrames`, `world: MAIN`, Stremio Addon, pacote v1.0.0 ou `subtitle-core`/`-sync`/`-renderer`.

## Arquitetura de detecção
- `detectVideoElements(root, foundRoots?)` (`player-detector.ts`) percorre o DOM e todo `shadowRoot` **aberto**, de forma recursiva. Cada árvore é visitada uma vez por chamada (`visited`), e os vídeos são deduplicados em um `Set`. Shadow root fechado expõe `shadowRoot === null` e nunca é acessado.
- O overlay do próprio SubtitleMe (`data-subtitleme-overlay`) é ignorado, o que evita varrer ou reobservar nossa árvore e gerar laços.
- `isComposedAncestor(a, n)` atravessa shadow boundaries. É usado no ranking (`scoreVideoCandidate`) e no `OverlayManager`, porque `Node.contains` não enxerga shadow roots e `document.fullscreenElement` é retargeted para o host.

## Estratégia de observação
- Um único `MutationObserver` observa o documento e cada shadow root aberto descoberto (`observedRoots`, sem observar a mesma raiz duas vezes).
- Após cada `scanNow`, `syncObservedRoots` observa as raízes novas. Se alguma raiz observada sumiu (host removido ou desconectado), o observer é reconstruído, sem alvos obsoletos.
- Uma mutação dispara varredura (com debounce) se o nó adicionado ou removido for `video`, tiver `shadowRoot` ou contiver `video`/hosts com shadow.
- `dispose()` desconecta o observer, limpa as raízes e remove os listeners.

## Limitações de Shadow DOM
1. `attachShadow` não emite evento de mutação. Se o shadow for anexado **depois** da inserção do host e do ciclo de debounce, o vídeo só é achado quando houver outra mutação, um `refresh()`, mudança de fullscreen ou um **`pointerdown` composto** dentro de um host com shadow ainda não observado (listener em captura no documento). Não há como detectar de forma segura sem monkey-patch de `attachShadow`, o que exigiria `world: MAIN` e está fora de escopo.
2. Shadow roots fechados são invisíveis por design e **não serão suportados**.
3. Shadow roots anexados antes da instalação do content script são cobertos pela varredura inicial (`querySelectorAll('*')` + `.shadowRoot`).
4. Custo: a varredura percorre todos os elementos. Ela é debounced e só ocorre quando uma mutação é relevante.
5. Continuam valendo: apenas o frame principal, sem iframes.

## Integração com o PlatformRegistry
Todo vídeo detectado, em light DOM ou em shadow, entra em `registerVideo` e passa por `platformRegistry.select()`. Continua uma sessão, um observer e um overlay por vídeo, e há fallback para `NativeTextTrackAdapter`. O contêiner do overlay em `NativeTextTrackAdapter.getOverlayContainer`: `parentElement`; se o vídeo for filho direto de um ShadowRoot, usa o **host**; caso contrário, `body`. Em fullscreen, `OverlayManager` usa o `fullscreenElement` quando ele é ancestral composto do vídeo. O `parentElement` nem sempre é o contêiner visual ideal em players customizados; adaptadores específicos futuros poderão sobrescrever esse método.

## Diagnóstico no popup
Nova mensagem `GET_COMPATIBILITY_REPORT` → `COMPATIBILITY_REPORT` (tipos movidos para `shared-types`; era necessário para o popup tipar a resposta). `CompatibilityPanel.vue` (acessível: `section` com `aria-labelledby`, badge `role="status"`) mostra status, player detectado, integração, quantidade de faixas, idiomas e se há legendas, além de mensagens claras para: nenhum vídeo, sem faixas nativas, sem cues, compatível, parcial, incompatível e indeterminado. Textos em en e pt-BR. Não exibe texto de legenda, hostname ou dados pessoais, e não há telemetria. Os dados são atualizados a cada Atualizar/abertura do popup, depois do carregamento das faixas.

## QA Lab (`tools/qa-lab/public/shadow-dom.html?fx=N`)
| fx | Fixture | Resultado esperado |
|---|---|---|
| 1 | Vídeo no DOM convencional | 1 sessão, 1 overlay, `compatible`, 3 faixas, idiomas en/es/pt-BR |
| 2 | Shadow root aberto | 1 sessão, 1 overlay, `compatible`; play/seek renderiza legenda |
| 3 | Shadow roots aninhados | 1 sessão, 1 overlay |
| 4 | Vídeo adicionado dinamicamente | 0 sessões (`unknown`), depois exatamente 1 |
| 5 | Remoção dinâmica | sessão e overlay descartados; reinserção funciona |
| 6 | Dois vídeos em shadows distintos | 2 sessões, 2 overlays, `videoCount` 2 |
| 7 | Shadow fechado | 0 sessões, `shadowRoot === null`, sem acesso |
| L | Shadow anexado após inserção | detectado (ver limitação 1) |

## Evidências
| Verificação | Comando | Resultado |
|---|---|---|
| TypeScript | `pnpm typecheck` | 0 erros |
| ESLint | `pnpm lint` | 0 problemas |
| Build | `pnpm build` | 0 erros |
| Vitest | `pnpm test` | 207 passaram, 1 pulado, **2 falharam**, ambos em `apps/stremio-addon/tests/release-readiness.test.ts` (cofre `linux-secret-service` e launcher Linux, limitações do ambiente; arquivo não modificado). Novos: `shadow-dom-detection` (7), `compatibility-panel` (6) |
| QA Lab 24.1 | `node tests/e2e/qa-lab.mjs` | PASS, 0 erros de console/página |
| E2E extensão | `node tests/e2e/chrome-extension.mjs` | PASS |
| QA Lab Shadow | `node tests/e2e/qa-lab-shadow.mjs` | 8/8 PASS |

## Limitações conhecidas
- Fullscreen em shadow coberto por testes unitários (`isComposedAncestor`); sem E2E real de fullscreen em headless.
- O E2E do popup valida o componente e o handler de mensagem, não o popup real dentro do Chrome.
- Estados "mostrados no popup" ainda não validados manualmente no Chrome Stable.

## Próximos passos (26.3)
Subframes (`allFrames`) com `activeTab`: protótipo, medição do impacto em permissões e fixtures com iframe cross-origin; validação manual do popup no Chrome Stable.
