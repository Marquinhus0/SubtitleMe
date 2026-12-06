# SPRINT 30.1 — RELATÓRIO DE IMPLEMENTAÇÃO: NETWORK RELIABILITY & ENCODING

**Projeto:** SubtitleMe (`Marquinhus0/SubtitleMe`)  
**Componente:** Stremio Addon (`apps/stremio-addon`)  
**Tipo:** Implementation + Tests + Documentation  
**Status:** `IMPLEMENTATION_COMPLETE`

---

## 1. Resumo da Implementação

A Sprint 30.1 implementou integralmente as melhorias prioritárias (**P0**) de confiabilidade de rede e decodificação de legendas identificadas na auditoria da Sprint 30.0, sem introduzir dependências externas (`package.json` e lockfiles intocados), sem alterar a extensão Chrome e preservando 100% do contrato público e das garantias de segurança do Stremio Addon.

Principais entregas:
- Decodificação real de bytes (`decodeSubtitleBytes` de `@subtitleme/subtitle-parser`) em todos os 4 fluxos HTTP externos que baixam arquivos de legenda.
- Leitura HTTP em streaming com limite rígido de 5 MB (`MAX_SOURCE_SUBTITLE_BYTES`), cancelamento imediato do stream e erro tipado `PayloadTooLargeError`.
- Padronização de timeout, cancelamento externo (`AbortSignal`) e classificação de erros (`HttpTimeoutError`, `HttpCancelledError`, `HttpConnectionError`).
- Ordenação determinística (lexicográfica) dos parâmetros de query da OpenSubtitles REST API v1 + validação hex de 16 caracteres para `moviehash`.
- Validação estrita de correspondência por hash (`entry.m === 'h'`) na OpenSubtitles v3 (`StremioOpenSubtitlesV3Provider`).
- Deduplicação concorrente (`SingleflightGroup`) com isolamento de cancelamento por consumidor.
- Cache de busca em memória com TTL curto (`BoundedTtlCache`) exclusivamente para provedores externos (`LocalDiscoveryProvider` permanece 100% fora do cache).
- Negative cache de URLs definitivamente indisponíveis (`DeadUrlCache`) sem armazenar URLs em texto claro (hash SHA-256).
- Circuit breaker isolado por provedor (`ProviderCircuitBreaker`) para falhas `401`/`403` (com reset imediato ao reconfigurar credenciais) e `429` (honrando `Retry-After`).

---

## 2. Arquivos Criados e Modificados

### Criados
- `apps/stremio-addon/src/network/http-client.ts` — Erros tipados (`PayloadTooLargeError`, `HttpTimeoutError`, `HttpCancelledError`, `HttpConnectionError`), `fetchWithTimeout`, `readResponseBytesWithLimit`, `readDecodedSubtitleResponse`, `buildSortedQueryString`.
- `apps/stremio-addon/src/network/resilience.ts` — `SingleflightGroup`, `BoundedTtlCache`, `DeadUrlCache`, `ProviderCircuitBreaker`, `parseRetryAfterMs`.
- `apps/stremio-addon/tests/network-reliability.test.ts` — Suite dedicada com 20 testes cobrindo todas as 9 áreas obrigatórias da Sprint 30.1.
- `docs/research/sprint-30/SPRINT_30_1_NETWORK_RELIABILITY_REPORT.md` — Este relatório.

### Modificados
- `apps/stremio-addon/src/discovery/opensubtitles-discovery-provider.ts`
- `apps/stremio-addon/src/discovery/stremio-opensubtitles-v3-provider.ts`
- `apps/stremio-addon/src/discovery/subtitle-sync-provider.ts`
- `apps/stremio-addon/src/sources/opensubtitles-source.ts`
- `apps/stremio-addon/src/index.ts` (somente exportação adicional dos novos módulos de rede)

---

## 3. Arquitetura Final

```
Stremio Request -> SubtitleDiscoveryOrchestrator
                     ├── LocalDiscoveryProvider (SEM cache externo; invalidação imediata)
                     ├── SubtitleSyncAddonProvider       ──┐
                     ├── OpenSubtitlesDiscoveryProvider  ──┼── network/resilience.ts
                     └── StremioOpenSubtitlesV3Provider  ──┘     (Singleflight, BoundedTtlCache,
                                                                  DeadUrlCache, CircuitBreaker)
                                                               └── network/http-client.ts
                                                                     (fetchWithTimeout,
                                                                      readResponseBytesWithLimit,
                                                                      readDecodedSubtitleResponse
                                                                      -> @subtitleme/subtitle-parser)
```

---

## 4. Estratégia de Encoding

- Inspeção via busca no código confirmou que exatamente 4 arquivos faziam download HTTP de legendas via `res.text()`: `opensubtitles-discovery-provider.ts`, `stremio-opensubtitles-v3-provider.ts`, `subtitle-sync-provider.ts` e `opensubtitles-source.ts`.
- Todos passaram a utilizar `readDecodedSubtitleResponse()`, que lê os bytes brutos via `readResponseBytesWithLimit()` e delega uma única vez para `decodeSubtitleBytes()` (`packages/subtitle-parser/src/encoding.ts`).
- Suporte preservado sem conversão duplicada: `UTF-8`, `UTF-8 BOM`, `UTF-16LE`, `UTF-16BE`, `Windows-1252` e fallback `utf-8-lossy`.
- `LocalDiscoveryProvider` e `LocalFileSubtitleSource` não foram alterados.

---

## 5. Estratégia de Limite de Leitura HTTP

- Limite padrão mantido em `MAX_SOURCE_SUBTITLE_BYTES` (`5 * 1024 * 1024` = 5 MiB).
- `readResponseBytesWithLimit()` aplica defesa em duas camadas:
  1. Fast-fail quando `Content-Length` válido já declara tamanho `> maxBytes`, cancelando `response.body`.
  2. Leitura incremental via `response.body.getReader()`: soma `chunk.byteLength` a cada chunk e interrompe imediatamente com `reader.cancel()` + `PayloadTooLargeError` assim que `totalBytes > maxBytes` — protegendo contra ausência de `Content-Length` e contra `Content-Length` mentiroso/menor.
- `reader.releaseLock()` e remoção de listeners de `AbortSignal` ocorrem sempre em `finally`.

---

## 6. Timeout e Cancelamento

- `fetchWithTimeout()` encapsula `AbortController`, timer por requisição e encadeamento com `signal?: AbortSignal` externo.
- Sempre limpa `clearTimeout(timer)` e `externalSignal.removeEventListener('abort', ...)` em `finally` (zero timers permanentes).
- Separação explícita de erros: `HttpTimeoutError`, `HttpCancelledError` e `HttpConnectionError`.
- Na leitura em streaming (`readResponseBytesWithLimit`), a checagem de `signal?.aborted` ocorre imediatamente após `reader.read()` (antes de `if (done) break`), garantindo que o cancelamento do reader nunca retorne buffer parcial silenciosamente.
- Sem retry automático indiscriminado: mantido apenas o retry controlado em `5xx` já existente na `OpenSubtitlesDiscoveryProvider`.

---

## 7. Singleflight

- `SingleflightGroup<T>` deduplica chamadas concorrentes em andamento por chave determinística (incluindo provedor, tipo de mídia, `canonicalId`, idioma normalizado e metadados relevantes de query; sem credenciais).
- Remoção garantida em `finally` tanto em sucesso quanto em falha (promises rejeitadas nunca ficam presas).
- **Isolamento de cancelamento**: o trabalho upstream compartilhado não é abortado quando apenas um consumidor cancela seu `AbortSignal`; somente a promise daquele consumidor rejeita com `HttpCancelledError`, enquanto os demais consumidores recebem normalmente o resultado compartilhado.

---

## 8. Cache de Busca e TTL

- `BoundedTtlCache<T>` aplicado exclusivamente nos provedores externos (`OpenSubtitlesDiscoveryProvider`, `StremioOpenSubtitlesV3Provider`, `SubtitleSyncAddonProvider`), com defaults conservadores: **TTL = 5 minutos**, **maxEntries = 200** (evicção LRU + limpeza de expirados).
- Apenas respostas positivas não-vazias são cacheadas (nunca armazena falhas nem listas vazias).
- Credenciais/tokens nunca entram nas chaves de cache; `configure()` / `setEnabled()` limpam o cache imediatamente.
- **`LocalDiscoveryProvider` não utiliza este cache**, mantendo invalidação imediata ao inserir/remover legendas no Companion.

---

## 9. Dead URL Cache

- `DeadUrlCache` armazena um **hash SHA-256** da URL de download (nunca URL/token em texto claro) com TTL conservador padrão de **15 minutos** e teto de **500 entradas**.
- Status considerados definitivamente indisponíveis:
  - `OpenSubtitlesDiscoveryProvider` e `SubtitleSyncAddonProvider`: **`404`, `410`**.
  - `StremioOpenSubtitlesV3Provider`: **`404`, `410`, `469`** — confirmado na auditoria Sprint 30.0 que o CDN `subs5.strem.io` (servido por `opensubtitles-v3.strem.io`) retorna HTTP `469` para legendas permanentemente expiradas/removidas.
- Timeouts, erros de conexão, `5xx` e `PayloadTooLargeError` **nunca** entram no `DeadUrlCache`.

---

## 10. Circuit Breaker

- `ProviderCircuitBreaker` instanciado individualmente por provedor (falha em um provedor nunca bloqueia os demais).
- **`401` / `403`**: abre circuito com `reason: 'auth'` por **15 minutos** (padrão conservador), resetando imediatamente quando `configure()` altera credenciais ou estado.
- **`429`**: abre circuito com `reason: 'rate_limit'` respeitando `Retry-After` (segundos inteiros ou HTTP-date, limitado a 1 hora) ou fallback conservador de **60 segundos**.
- Outros erros (`5xx`, `404`, timeout) não abrem o circuit breaker.
- Estado exposto via `getCircuitBreakerState()` sem qualquer credencial.

---

## 11. Alterações OpenSubtitles v1 e v3

- **OpenSubtitles REST v1** (`opensubtitles-discovery-provider.ts` e `opensubtitles-source.ts`):
  - Query string montada via `buildSortedQueryString()` (chaves ordenadas lexicograficamente, preservando encoding de URL e ordem de inserção para chaves repetidas).
  - Validação estrita `/^[0-9a-f]{16}$/i` para `moviehash` em `OpenSubtitlesDiscoveryProvider`.
- **OpenSubtitles v3** (`stremio-opensubtitles-v3-provider.ts`):
  - Corrigida linha de classificação hash de `q.hashQuery && (entry.m === 'h' || entry.m === undefined)` para **`q.hashQuery && entry.m === 'h'`**.
  - Entradas incompletas (sem `url` HTTPS válida ou sem `lang` string não vazia) são descartadas com segurança.

---

## 12. Testes Executados e Resultados

- `pnpm typecheck`: **PASS** (0 erros nos 8 pacotes/apps do monorepo).
- `pnpm lint`: **PASS** (0 erros, 0 warnings).
- `apps/stremio-addon/tests/network-reliability.test.ts`: **20/20 PASS**.
- Suites de provedores e descoberta (`subtitle-discovery.test.ts`, `opensubtitles-source.test.ts`, `dualsubs-replication.test.ts`, `source-fallback.test.ts`): **13/13 PASS**.
- Suites do parser (`tests/unit/encoding.test.ts`, `srt-parser.test.ts`, `vtt-parser.test.ts`): **24/24 PASS**.
- Regressão geral (`pnpm test`): **39/40 arquivos aprovados — 198 testes PASS, 1 skipped, 2 falhas preexistentes de ambiente** em `apps/stremio-addon/tests/release-readiness.test.ts` (`VaultUnavailableError: linux-secret-service` ausente na VM headless e `start-companion.sh` sem `dist/index.mjs` pré-compilado — idênticas ao baseline antes das alterações). **Zero regressões.**

---

## 13. Limitações Conhecidas

- O ambiente Linux headless da VM não possui serviço de desktop OS Secret Service (`secret-tool` / `gnome-keyring`) nem artefato `dist/index.mjs` pré-compilado, causando 2 falhas preexistentes em `apps/stremio-addon/tests/release-readiness.test.ts` (já verificadas no baseline antes de qualquer modificação da Sprint 30.1).
- O cache de busca e o `DeadUrlCache` são estritamente em memória (reiniciam com o processo do Companion), em alinhamento com a política de privacidade do projeto.

---

## 14. Riscos Residuais

- Se um provedor externo retornar `Content-Type` com encoding não-Western (ex.: Cyrillic `windows-1251` ou Shift-JIS sem BOM), `decodeSubtitleBytes` ainda fará fallback para `windows-1252` (comportamento existente do `@subtitleme/subtitle-parser`, fora do escopo de alteração desta sprint).
- Mudanças futuras no protocolo do `opensubtitles-v3.strem.io` quanto ao campo `m` podem exigir ajuste na regra estrita `entry.m === 'h'`.

---

## 15. Itens Pendentes

- Nenhuma pendência bloqueante para a Sprint 30.1.
- Próxima etapa sugerida (mediante aprovação): **Sprint 30.2 (P1 — Extrator ZIP seguro + Provedor SubDL opt-in BYOK)**, conforme roadmap em `SPRINT_30_0_INTEGRATION_ROADMAP.md`.
