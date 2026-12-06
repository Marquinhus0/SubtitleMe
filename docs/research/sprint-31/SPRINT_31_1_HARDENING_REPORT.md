# SPRINT 31.1 — SECURITY, MEMORY & FORMAT CONSISTENCY HARDENING REPORT

**Data:** 05/12/2026  
**Veredito Final:** `IMPLEMENTATION_COMPLETE`

---

## 1. Estado Inicial do Workspace

- **Raiz:** `/home/antigravity/Marquinhus0/SubtitleMe` (`subtitleme@1.0.0`)
- **Branch / Commit base:** `main` @ `d1947c51771df5d2b08e792a4e30994cca923cdc` (`d1947c5 docs(privacy): update hosted Privacy Policy to v2.0.0`)
- **Alterações locais preexistentes (Sprints 30.0–31.0):** integralmente preservadas (19 arquivos modificados, 10 arquivos/diretórios novos e todos os relatórios das Sprints 30.0–31.0). Nenhum arquivo de `docs/research/sprint-31/SPRINT_31_0_*.md` foi alterado.

---

## 2. Diagnóstico dos Quatro Achados P2 (Sprint 31.0)

| Achado | Status | Evidência | Testes Correspondentes | Risco Residual |
| --- | --- | --- | --- | --- |
| `SEC-01` | **RESOLVIDO** | `fetchWithStrictAllowlist` aplicado nos downloads de OpenSubtitles v1 (`OpenSubtitlesDiscoveryProvider` e `OpenSubtitlesSourceProvider`), OpenSubtitles v3 (`StremioOpenSubtitlesV3Provider`) e SubtitleSync (`SubtitleSyncAddonProvider`). | `hardening-sprint31.test.ts` (3 testes SEC-01), `subdl-provider.test.ts`, `network-reliability.test.ts`. | Baixo: novos hosts CDN oficiais futuros dos upstreams exigirão atualização explícita da allowlist. |
| `PERF-01` | **RESOLVIDO** | `BoundedByteTtlCache<RawSubtitleAsset>` com teto independente de contagem (`100`) + volume total (`10 MiB` por provider) + entrada individual (`2 MiB`) integrado nos 4 providers externos. | `hardening-sprint31.test.ts` (2 testes PERF-01), `network-reliability.test.ts`, `subdl-provider.test.ts`. | Baixo: medições de runtime/latência p95 em produção ainda não executadas. |
| `ARCH-01` | **RESOLVIDO** | `companion-validation.ts`, `opensubtitles-discovery-provider.ts`, `stremio-opensubtitles-v3-provider.ts`, `subtitle-sync-provider.ts` e `opensubtitles-source.ts` agora delegam detecção estrutural para `detectSubtitleFormat` + validação via `parseSubtitle` (SRT, VTT, ASS, SSA). | `hardening-sprint31.test.ts` (2 testes ARCH-01), `ass-parser.test.ts` (10/10), `srt-parser.test.ts` (10/10), `vtt-parser.test.ts` (11/11), `subdl-provider.test.ts` (7/7). | Baixo: suporte permanece estritamente de parsing/normalização textual (não renderização visual ASS). |
| `TEST-01` | **RESOLVIDO** | `release-readiness.test.ts`: `InMemoryKeyVault` injetado na linha 136 (espelhando linha 68) e pré-build de `dist/index.mjs` + `SUBTITLEME_PERSISTENCE=0` explícito no teste do launcher `start-companion.sh` sem alterar o script de produção. | `release-readiness.test.ts` (**5/5 PASS** em 542ms). | Baixo: não há `.github/workflows` no repositório; pipelines CI futuros devem manter etapa `pnpm --filter @subtitleme/stremio-addon build`. |

---

## 3. Arquivos Criados e Modificados (Sprint 31.1)

### Criados
- `apps/stremio-addon/tests/hardening-sprint31.test.ts` — Suíte dedicada com 7 testes cobrindo integralmente `SEC-01`, `PERF-01` e `ARCH-01`.
- `docs/research/sprint-31/SPRINT_31_1_HARDENING_REPORT.md` — Este relatório técnico.

### Modificados
- `apps/stremio-addon/src/network/url-security.ts` — Exportação das allowlists exatas `OPENSUBTITLES_API_ALLOWED_HOSTS`, `OPENSUBTITLES_DOWNLOAD_ALLOWED_HOSTS`, `STREMIO_OPENSUBTITLES_V3_ALLOWED_HOSTS` e helper `extractAllowedHttpsHost`.
- `apps/stremio-addon/src/network/resilience.ts` — Implementação de `BoundedByteTtlCache<T>`, `estimateValueByteLength`, `DEFAULT_PROVIDER_DOWNLOAD_CACHE_MAX_BYTES` (`10 MiB`) e `DEFAULT_PROVIDER_DOWNLOAD_CACHE_MAX_ENTRY_BYTES` (`2 MiB`).
- `apps/stremio-addon/src/discovery/opensubtitles-discovery-provider.ts` — `SEC-01`, `PERF-01` (`BoundedByteTtlCache`) e `ARCH-01` (`detectSubtitleFormat` + `parseSubtitle`).
- `apps/stremio-addon/src/discovery/stremio-opensubtitles-v3-provider.ts` — `SEC-01`, `PERF-01` e `ARCH-01`.
- `apps/stremio-addon/src/discovery/subtitle-sync-provider.ts` — `SEC-01`, `PERF-01` e `ARCH-01`.
- `apps/stremio-addon/src/discovery/subdl-discovery-provider.ts` — `PERF-01` (`BoundedByteTtlCache`).
- `apps/stremio-addon/src/sources/opensubtitles-source.ts` — `SEC-01` (`fetchWithStrictAllowlist` + código `UNSAFE_URL`) e `ARCH-01`.
- `apps/stremio-addon/src/companion/companion-validation.ts` — `ARCH-01` (upload local SRT/VTT/ASS/SSA validado estruturalmente via `detectSubtitleFormat` + `parseSubtitle`).
- `apps/stremio-addon/src/index.ts` — Exportação dos novos símbolos públicos de `resilience.ts` e `url-security.ts`.
- `apps/stremio-addon/tests/release-readiness.test.ts` — `TEST-01`.

**Arquivos preservados intactos (0 diff):** `package.json`, `pnpm-lock.yaml`, `apps/chrome-extension`, `auto-sync.ts`, `subtitle-merger.ts`, `local-discovery-provider.ts`, `apps/stremio-addon/bin/start-companion.sh` e os 7 relatórios da Sprint 31.0.

---

## 4. Implementação da Proteção SSRF (`SEC-01`)

Todos os downloads externos agora trafegam por `fetchWithStrictAllowlist`:
- Validação prévia obrigatória via `validateAllowedHttpsUrl`: HTTPS exclusivo, ausência de userinfo, porta padrão `443`, bloqueio de literais IPv4/IPv6 e correspondência **exata** de hostname (zero wildcards).
- Redirecionamentos manuais (`redirect: 'manual'`, teto de 3 hops) validando cada destino contra a allowlist do provider e cancelando o corpo intermediário.
- Remoção automática de headers sensíveis (`authorization`, `api-key`, `x-api-key`, `cookie`) e `api_key` query quando há troca de host; parâmetros legítimos de URLs assinadas (ex.: `?sig=...&expires=...`) são preservados.
- `UnsafeUrlError` é tratado isoladamente por cada provider (retornando `null` sem afetar outros providers nem o orquestrador).

---

## 5. Hosts Autorizados por Provider e Justificativas

| Provider | Allowlist Exata | Justificativa |
| --- | --- | --- |
| **OpenSubtitles REST v1** | `downloads.opensubtitles.com`, `www.opensubtitles.com`, `opensubtitles.com`, `api.opensubtitles.com`, `vip-api.opensubtitles.com`, `dl.opensubtitles.org` (+ host HTTPS exato de `baseUrl` customizada, se configurada) | Hosts oficiais de API e links assinados de download retornados por `POST /api/v1/download` no contrato real e nos testes do projeto. |
| **OpenSubtitles v3** | `opensubtitles-v3.strem.io`, `subs1.strem.io` .. `subs9.strem.io` (+ host HTTPS exato de `baseUrl`, se configurada) | Endpoint público do addon Stremio OpenSubtitles v3 e seus nós CDN numerados (sem wildcard `*.strem.io`). |
| **SubtitleSync** | Host HTTPS exato extraído da `manifestUrl` configurada pelo usuário (ex.: `subtitlesync.stream`) via `extractAllowedHttpsHost` | Garante que downloads de um addon SubtitleSync só possam ocorrer no próprio host HTTPS autorizado, bloqueando subdomínios arbitrários, HTTP, IPs e redirecionamentos externos. |
| **SubDL BYOK** *(Sprint 30.2)* | `api.subdl.com` (API) e `dl.subdl.com` (download) | Preservado integralmente. |

---

## 6. Política de Limites de Memória (`PERF-01`)

- **Cache implementado:** `BoundedByteTtlCache<T>` em `apps/stremio-addon/src/network/resilience.ts`.
- **Limites adotados por provider externo:**
  - `maxEntries = 100`
  - `maxTotalBytes = 10 MiB` (`DEFAULT_PROVIDER_DOWNLOAD_CACHE_MAX_BYTES`)
  - `maxEntryBytes = 2 MiB` (`DEFAULT_PROVIDER_DOWNLOAD_CACHE_MAX_ENTRY_BYTES`)
  - `ttlMs = 15 min`
- **Justificativa:** Com 4 providers externos, `10 MiB` por provider garante um teto combinado rígido de **40 MiB** (60 MiB somado aos 20 MiB de `GeneratedSubtitleCache`), evitando o pior caso teórico anterior (`4 × 100 × 5 MiB = 2 GiB`). O teto individual de `2 MiB` permite que legendas raras entre 2 MB e 5 MB continuem sendo baixadas e processadas normalmente sem despejar dezenas de legendas comuns do cache.
- **Contabilização:** Mede `Buffer`, `Uint8Array`, `string` e `RawSubtitleAsset.content` em bytes UTF-8 exatos, atualizando `totalBytes` com precisão em inserções, substituições, remoções manuais, evicção LRU e expiração por TTL, mantendo `totalBytes` inalterado em cache hits e preservando `SingleflightGroup`. `LocalDiscoveryProvider` não foi alterado.

---

## 7. Compatibilidade ASS/SSA (`ARCH-01`)

- **Upload Local (`companion-validation.ts`):** aceita `.srt`, `.vtt`, `.ass` e `.ssa`; detecta o formato estrutural exclusivamente a partir do conteúdo (`detectSubtitleFormat(payload.content)`), rejeita extensões falsificadas (ex.: SRT nomeado `.ass`, ASS nomeado `.srt`), rejeita conteúdo arbitrário mesmo com extensão `.ass`/`.ssa`, valida tamanho (5 MB → HTTP 413), bloqueia binários/HTML e exige `parseSubtitle(content, effectiveFormat)` com `>= 1` cue válida.
- **Providers Externos (`opensubtitles-discovery-provider.ts`, `stremio-opensubtitles-v3-provider.ts`, `subtitle-sync-provider.ts`, `opensubtitles-source.ts`):** substituídos os helpers locais restritos a `.srt`/`.vtt` por detecção estrutural via `detectSubtitleFormat` + validação via `parseSubtitle`, garantindo paridade total SRT/VTT/ASS/SSA com o `SubdlDiscoveryProvider`.

---

## 8. Correções de Release Readiness (`TEST-01`)

- **Falha 1 (`release-readiness.test.ts:136`):** injetado `keyVault: new InMemoryKeyVault()` no teste de symlink recovery (idêntico à linha 68), preservando integralmente todas as asserções de `assertNotSymlink`, `recovery.records === []` e `corruptedSkippedCount === 1`.
- **Falha 2 (`release-readiness.test.ts:175-233`):** pré-build explícito de `apps/stremio-addon/dist/index.mjs` antes de executar `bash apps/stremio-addon/bin/start-companion.sh` (quando o bundle ainda não existe) e `SUBTITLEME_PERSISTENCE: '0'` explícito no ambiente de teste headless — sem alterar `start-companion.sh` nem o comportamento fail-closed do OS Key Vault em produção. Verificado que o repositório não possui `.github/workflows` configurados no momento.

---

## 9. Testes Executados e Resultados

| Comando | Resultado | Quantidade | Duração |
| --- | --- | --- | --- |
| `pnpm typecheck` | **PASS** | 0 erros (8 pacotes/apps) | — |
| `pnpm lint` | **PASS** | 0 erros, 0 avisos (`eslint .`) | — |
| `apps/stremio-addon/tests/hardening-sprint31.test.ts` | **PASS** | **7/7** | 106ms |
| `apps/stremio-addon/tests/release-readiness.test.ts` | **PASS** | **5/5** | 542ms |
| `pnpm test` (suíte completa) | **PASS (exit 0)** | **45/45 arquivos, 235 passed, 1 skipped, 0 failed** | 24.68s |

---

## 10. Comparação com a Sprint 31.0

| Métrica | Sprint 31.0 (Baseline) | Sprint 31.1 (Atual) | Evolução |
| --- | --- | --- | --- |
| Arquivos de teste aprovados | 43/44 | **45/45** | **+2 arquivos PASS (0 falhas)** |
| Testes aprovados | 226 | **235** | **+9 testes PASS** (+7 novos + 2 falhas corrigidas) |
| Testes ignorados | 1 | **1** | Inalterado (`persistence-security.test.ts`) |
| Testes com falha | 2 (`release-readiness.test.ts`) | **0** | **100% eliminadas** |
| `pnpm typecheck` / `pnpm lint` | PASS / PASS | **PASS / PASS** | 0 regressões |

---

## 11. Limitações e Riscos Remanescentes

- Testes contra APIs externas reais (OpenSubtitles v1, SubDL live, SubtitleSync live) e benchmarks de latência/memória em desktop com Stremio permanecem como validação pré-release manual.
- `inflateRawSync` em `safe-zip-extractor.ts` continua síncrono (`P3 — LOW`, limitado a 5 MB).

---

## 12. Estado Final do Git

Todas as alterações locais das Sprints 30.0–31.1 estão presentes exclusivamente no working tree local (branch `main`, base `d1947c5`), com `dist/` ignorado pelo `.gitignore` e zero alterações em `package.json`, `pnpm-lock.yaml`, `apps/chrome-extension`, `auto-sync.ts`, `subtitle-merger.ts` ou relatórios anteriores.

---

## 13. Declaração Explícita de Operações Não Realizadas

Confirmado explicitamente que **NÃO** foram executados: `git commit`, `git push`, `git merge`, `git rebase`, `git tag`, release, deploy, publicação do addon, upload para Chrome Web Store, instalação de dependências ou início automático da Sprint 31.2.

---

## 14. Veredito Final

**`IMPLEMENTATION_COMPLETE`** — Os quatro achados P2 (`SEC-01`, `PERF-01`, `ARCH-01`, `TEST-01`) foram resolvidos com 100% da suíte do monorepo verde (`45/45` arquivos, `235 passed`, `0 failed`). Aguardando revisão e autorização expressa antes de qualquer sprint posterior ou operação de publicação.
