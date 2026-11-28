# Sprint 26.3 — Subframe Injection Feasibility Prototype

Branch: `sprint-26-3-subframes-prototype` (sem commit). Nenhuma mudança em manifest, permissões, Stremio Addon, v1.0.0, `subtitle-core`, `subtitle-sync` ou `subtitle-renderer`. O protótipo está isolado em `tools/subframe-prototype/`, `tools/qa-lab/public/subframes/` e `tests/e2e/subframe-prototype.mjs`. Dados brutos: [`sprint26-3-subframe-results.json`](sprint26-3-subframe-results.json).

> [!IMPORTANT]
> **Limite metodológico.** O Playwright injeta via DevTools Protocol, que **não está sujeito às permissões de extensão**. As medições E2/E3 mostram o que o código do SubtitleMe faz **uma vez presente** num frame, e **não provam** que o Chrome permitiria a injeção. O `activeTab` só é concedido por um gesto real do usuário (botão da barra, atalho, menu de contexto), que a automação não pode produzir e que não foi simulado. Por isso a injeção real foi medida **apenas sem concessão**. O comportamento **com** concessão vem da documentação (Chrome/MDN) e está marcado como **documentado, não medido**.

## 1. Resumo executivo
- `allFrames: true` com `activeTab` **não é uma solução segura**. A documentação indica que o `activeTab` cobre a página de topo e frames de mesma origem. Segundo o MDN, no Chrome qualquer permissão ausente impede a execução inteira da chamada, então **um único iframe cross-origin (anúncio, embed) pode derrubar a injeção em todos os frames**. Isso **não foi medido** aqui e precisa de validação manual com o gesto real.
- Cross-origin com as permissões atuais: não há caminho legítimo. O navegador bloqueia (`contentDocument === null`), e isso não foi contornado.
- Uma alternativa **sem permissão nova** funciona parcialmente: o content script do frame principal alcança iframes **de mesma origem** (aninhados inclusive), mas o código atual **falha entre realms** (ver §5). Exige uma correção pequena e isolada.
- Os frames de mesma origem em `allFrames` simulado funcionam hoje sem mudança: uma sessão, um overlay e diagnóstico `compatible` por frame, de forma independente.
- Recomendação: **pesquisar mais** (validação manual do `activeTab` com gesto real) e, se confirmado, implementar apenas a travessia same-origin a partir do frame principal. Não implementar `allFrames` nem pedir permissões por enquanto.

## 2. Arquitetura atual (auditoria)
| Aspecto | Situação |
|---|---|
| Injeção | `tab-messaging.ts` → `injectContentScript(tabId)` → `chrome.scripting.executeScript({ target: { tabId }, files: ['content/index.js'] })`, **sem `allFrames`/`frameIds`**; só roda quando `sendMessage` falha e depois de checar URL restrita |
| `activeTab` | Concedido pelo gesto de abrir o popup. Sem `host_permissions` e sem `content_scripts` estáticos |
| `allFrames` | Ausente. Documentação: o resultado traz um item por frame, com o frame principal em primeiro (`frameId` em cada item); só os frames em que a injeção deu certo aparecem |
| Duplicação | `content/index.ts` usa `Symbol.for('subtitleme.content.controller')` por `window`, então a reinjeção só chama `refresh()` (medido: 0 duplicatas em todos os cenários) |
| Frames dinâmicos | `executeScript` é pontual: frames criados depois **não** recebem o script (medido, S6) |
| Identificação de frame | O relatório não contém URL, hostname nem texto. Em uma implementação futura, `sender.frameId` seria a chave opaca |
| Mensagens | O popup fala com a aba por `chrome.tabs.sendMessage(tabId, msg)`, **sem `frameId`**, então só o frame principal responde |
| `PlayerLifecycleManager` | Uma instância por `window`: sessões, observers e overlays naturalmente isolados por frame |

## 3. Matriz de permissões e resultados
Permissões atuais: `activeTab`, `scripting`, `storage`. Manifest verificado em execução: versão 1.0.0, `host_permissions` ausente.

| Cenário | Medido (real, sem concessão do `activeTab`) | Esperado com concessão (documentado, **não medido**) |
|---|---|---|
| Frame principal | `executeScript` falha: *"Cannot access contents of the page. Extension manifest must request permission…"* → causa **permissão** (gesto ausente) | Permitido |
| Iframe same-origin | idem | Cobertura do `activeTab` prevista para frames de mesma origem |
| Iframe cross-origin | idem | **Não coberto**; precisa de `host_permissions` |
| Iframe aninhado | idem | Depende da origem de cada nível |
| URL restrita | Classificada como `restricted-url` pelo helper (`chrome://`, loja) e já bloqueada antes por `isRestrictedTabUrl` | Continua bloqueada |

A falha acima é do **ambiente de teste** (sem gesto), e não do SubtitleMe nem de uma limitação das permissões.

## 4. Evidências
Cada cenário foi medido em três estratégias. **E1** = só frame principal (comportamento atual). **E2** = entrega simulada em todos os frames (limite superior, **não** teste de permissão). **E3** = travessia same-origin a partir do frame principal (sem permissão nova). Formato: frames/alcançados/vídeos/sessões/overlays/faixas/diagnóstico.

| # | Cenário | E1 (atual) | E2 (simulado) | E3 (alcançáveis/bloqueados/vídeos/sessões) |
|---|---|---|---|---|
| S1 | Página com vídeo | 1 vídeo, 1 sessão, 1 overlay, 3 faixas, `compatible` | idem | 0/0/0/0 |
| S2 | Iframe same-origin | 0 vídeos, 0 sessões, `unknown` | 2/2, 1 vídeo, 1 sessão, 1 overlay, 3 faixas, `compatible` | 1/0/1/**0** |
| S3 | Iframe cross-origin | 0, `unknown` | 2/2, 1, 1, 1, 3, `compatible` | 0/**1**/0/0 |
| S4a | Aninhado, tudo same-origin | 0, `unknown` | 3/3, 1, 1, 1, 3, `compatible` | 2/0/1/**0** |
| S4b | Aninhado, filho cross-origin | 0, `unknown` | 3/3, 1, 1, 1, 3, `compatible` | 1/1/0/0 |
| S5 | Dois iframes (same + cross) | 0, `unknown` | 3/3, 2 vídeos, 2 sessões, 2 overlays, 6 faixas, `compatible` | 1/1/1/**0** |
| S6 | Iframe criado dinamicamente | 0, `unknown` | frame novo **sem** SubtitleMe até reinjeção | 0/0/0/0 |
| S7 | Iframe removido | 0 | sem sessões residuais após remoção | n/a |
| S8 | Frame sem vídeo | 0, `unknown` | 2/2, 0 vídeos, `unknown` | 1/0/0/0 |
| S9 | Iframe sandbox (origem opaca) | 0, `unknown` | 1 vídeo, 1 sessão, 1 overlay, 3 faixas, `partially-compatible` | 0/**1**/0/0 |

Leitura:
- **E3 criou 0 sessões mesmo com vídeos alcançáveis (S2/S4a/S5).** Causa **confirmada** por teste dedicado: `video instanceof HTMLVideoElement` é `false` no realm do pai para um vídeo do iframe (`localName === 'video'`). `NativeTextTrackAdapter.matches` usa `instanceof`, então o `PlatformRegistry` não seleciona adaptador. Correção hipotética: checagem independente de realm (`localName`), em outra sprint. **Nada foi alterado em produção.**
- **S9:** `partially-compatible` no frame sandbox reflete que o frame, em origem opaca, não carregou os cues. Não foi investigado se a causa é a política de CORS das faixas.
- A agregação por frame foi prototipada em `frame-analysis.mjs` (`aggregateFrameReports`, `classifyInjectionError`), com 9 testes unitários passando. Ela escolhe o melhor frame, marca **cobertura parcial** quando só alguns frames são acessíveis e identifica frames por chave opaca.
- S7: em E2/E3 não restou sessão após remover o frame, e overlays e sessões sempre coincidiram (`overlays == sessions`).

## 5. Limitações identificadas
1. Injeção pontual: frames dinâmicos e navegações em iframe não são cobertos sem reinjeção (e sem `webNavigation`, não há gancho para saber quando reinjetar).
2. `matches()` e outros `instanceof` quebram entre realms (E3).
3. Popup → `sendMessage` sem `frameId`: só o frame principal responde. Agregação exigiria que cada frame respondesse e que o popup juntasse as respostas.
4. Cross-origin e sandbox sem `allow-same-origin` são inacessíveis por design.
5. A concessão real do `activeTab` não pôde ser medida (sem gesto).
6. Os resultados vêm de Chromium for Testing, em um único ambiente.

## 6. Riscos de segurança e privacidade
- `allFrames` injeta o content script em iframes de terceiros (anúncios, embeds): mais superfície, mais custo e maior chance de erro em páginas hostis. O script já valida mensagens e não confia no texto das legendas.
- Agregar relatórios exige manter a regra atual: sem URL, hostname ou texto de legenda; frames só por `frameId`.
- A falha total de `allFrames` por um frame não permitido (conforme documentação) seria um risco funcional, já que o popup deixaria de funcionar em páginas com anúncios.

## 7. Impacto na arquitetura
| Opção | Mudança | Permissão nova |
|---|---|---|
| A. Travessia same-origin a partir do topo | Tornar adaptador/detector independentes de realm; `PlayerDetector` observa documentos de iframes acessíveis; novos iframes via `MutationObserver` do pai | **Nenhuma** |
| B. `allFrames` | Agregação por `frameId` no popup, reinjeção por frame, tratamento de falha total | Nenhuma nova, mas risco de falha total com iframe cross-origin |
| C. Cross-origin | `host_permissions` (ou opcional) + injeção por `frameIds` | Sim (ver abaixo) |

Se fosse necessário cobrir cross-origin (apenas documentação, **não implementado**):
- **Permissão:** `host_permissions` dos domínios do player, preferencialmente `optional_host_permissions` solicitadas sob demanda, e `webNavigation` apenas se for preciso descobrir `frameIds`.
- **Funcionalidade habilitada:** injetar nos iframes desses domínios.
- **Impacto de privacidade:** a extensão passa a poder ler e alterar páginas desses sites; precisa constar na política de privacidade e na revisão da Chrome Web Store.
- **Mensagem de consentimento sugerida:** "Permitir que o SubtitleMe mostre legendas nos vídeos de <domínio>? A extensão poderá ver o conteúdo dessas páginas apenas neste dispositivo e não envia dados."
- **Alternativa menos permissiva:** opção A (same-origin) e, para o resto, o usuário abrir o player direto na própria aba.

## 8. Resultados de testes e regressão
| Verificação | Resultado |
|---|---|
| `pnpm typecheck` | 0 erros |
| `pnpm lint` | passou (depois de corrigir 4 erros no script novo) |
| `pnpm build` | 0 erros |
| `pnpm test` | **216 passaram, 1 pulado, 2 falharam**. Novos: `frame-analysis` (9) |
| QA Lab 24.1 (`qa-lab.mjs`) | PASS, 0 erros de console |
| QA Lab Shadow DOM (26.2) | 8/8 PASS |
| E2E da extensão | PASS |
| `subframe-prototype.mjs` | executa e grava os resultados; asserts: `overlays == sessions`, reinjeção idempotente, manifest com só `activeTab`/`scripting`/`storage` e sem `host_permissions` |

Classificação das 2 falhas: **preexistentes e do ambiente**, ambas em `apps/stremio-addon/tests/release-readiness.test.ts` (arquivo não modificado): `VaultUnavailableError: linux-secret-service` e launcher Linux. Falhas novas: nenhuma. **Não declaro aprovação integral.**

## 9. Recomendação
**Pesquisar mais.** Não implementar `allFrames`. Próximo passo barato: validar manualmente, em Chrome Stable com clique real no ícone, (a) o que o `activeTab` cobre em iframe same-origin e cross-origin, e (b) se `allFrames: true` falha por inteiro com um iframe cross-origin. Esses dois fatos definem o desenho.

## 10. Critérios para uma eventual Sprint 26.4
- [ ] Validação manual do `activeTab` (iframe same-origin, cross-origin, `allFrames`) registrada.
- [ ] Opção A implementada sem mudança de permissões: adaptador e detector independentes de realm, com testes entre realms.
- [ ] Um relatório por frame, agregado com chaves opacas, sem URL/hostname/texto; cobertura parcial explícita no popup.
- [ ] Novos iframes detectados pelo `MutationObserver` do pai, sem observers duplicados.
- [ ] Limpeza de sessões e overlays na remoção do iframe (validada nos fixtures S2–S9).
- [ ] Manifest e permissões inalterados; regressão completa; versão nova só em release separado (1.1.0).
