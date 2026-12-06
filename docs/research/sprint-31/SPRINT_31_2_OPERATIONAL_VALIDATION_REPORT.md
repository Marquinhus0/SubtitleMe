# SPRINT 31.2 — OPERATIONAL VALIDATION & RELEASE EVIDENCE REPORT

**Data:** 05/12/2026  
**Classificação da Sprint:** `VALIDATION_PARTIAL`  
**Motivo:** Todas as validações locais, automatizadas, de segurança SSRF/credenciais, memória, performance em runtime, resiliência e regressão completa (`45/45` arquivos, `235 passed`, `0 failed`) foram concluídas com sucesso; os **smoke tests contra APIs externas reais** permaneceram pendentes por ausência de credenciais no ambiente (`CREDENTIALS_UNAVAILABLE`) e restrição de egress de rede na VM (`NETWORK_RESTRICTED`).

---

## 1. Estado Inicial do Workspace

- **Raiz:** `/home/antigravity/Marquinhus0/SubtitleMe` (`subtitleme@1.0.0`)
- **Branch / Commit base:** `main` @ `d1947c51771df5d2b08e792a4e30994cca923cdc` (`d1947c5 docs(privacy): update hosted Privacy Policy to v2.0.0`)
- **Alterações locais preexistentes (Sprints 30.0–31.1):** integralmente preservadas; nenhum arquivo de código, teste, configuração ou relatório anterior foi modificado nesta sprint.
- **Workflows de CI:** nenhum arquivo em `.github/workflows/` presente no repositório.

---

## 2. Ambiente e Versões Utilizadas

| Parâmetro | Valor Verificado |
| --- | --- |
| Sistema Operacional | Linux x64 (Ubuntu 24.04 VM, kernel `6.18.65`) |
| CPU | 2 vCPUs — `Intel(R) Xeon(R) CPU @ 2.30GHz` |
| Memória Total do Ambiente | `7959 MB` (~7.8 GiB) |
| Node.js | `v22.23.5` |
| pnpm | `12.21.0` |
| Vitest | `v5.1.1` |
| Credenciais Externas no Ambiente | `OPENSUBTITLES_API_KEY`: ausente; `SUBDL_API_KEY`: ausente; `SUBTITLE_SYNC_URL`: ausente |
| Acesso Egress Externo | Restrito pelo sandbox da VM (`opensubtitles-v3.strem.io` inacessível) |

---

## 3. Resultados por Provider

| Provider | Operacional Local / Mock | Smoke Test API Real | Formatos Validados | Observações |
| --- | --- | --- | --- | --- |
| **LocalDiscoveryProvider** | **PASS** (servidor HTTP real `127.0.0.1` + `subtitle-discovery.test.ts` + `companion.test.ts`) | N/A (local) | SRT, VTT, ASS, SSA | Upload `.ass` + `.ssa` → descoberta → entrega `.vtt` (1.469 bytes) em `43.37 ms` (HTTP 201/201/200/200). |
| **OpenSubtitles v1** | **PASS** (mock HTTP: `hardening-sprint31.test.ts`, `network-reliability.test.ts`, `subtitle-discovery.test.ts`, `opensubtitles-source.test.ts`) | `NOT_EXECUTED — CREDENTIALS_UNAVAILABLE` | SRT, VTT, ASS, SSA | SSRF allowlist, query ordenada, 5 MB cap, `BoundedByteTtlCache`, circuit breaker 401/403/429 validados. |
| **OpenSubtitles v3** | **PASS** (mock HTTP: `hardening-sprint31.test.ts`, `network-reliability.test.ts`, `subtitle-discovery.test.ts`) | `NOT_EXECUTED — NETWORK_RESTRICTED` (0 candidatos em `177 ms`) | SRT, VTT, ASS, SSA | `entry.m === 'h'`, dead URL `404/410/469`, allowlist CDN `subs1..9.strem.io`, `BoundedByteTtlCache` validados. |
| **SubtitleSync** | **PASS** (mock HTTP: `hardening-sprint31.test.ts`, `network-reliability.test.ts`) | `NOT_EXECUTED — CREDENTIALS_UNAVAILABLE` | SRT, VTT, ASS, SSA | Allowlist derivada do host HTTPS do `manifestUrl`, filtro de payloads diagnósticos e `BoundedByteTtlCache` validados. |
| **SubDL BYOK** | **PASS** (mock HTTP + server HTTP real `127.0.0.1` em `subdl-provider.test.ts`) | `NOT_EXECUTED — CREDENTIALS_UNAVAILABLE` | SRT, VTT, ASS, SSA (direto e `.zip`) | Opt-in, AES-256-GCM + restart, `x-api-key` só em header, ZIP em memória, redaction e isolamento validados. |

---

## 4. Smoke Tests Reais vs. Simulados (Separados)

### 4.1. Smoke Tests Reais (HTTP Real)
- **Servidor local `127.0.0.1` (`LocalDiscoveryProvider` + `CompanionRoutes` + `SubtitleFileService`):** **PASS** — `POST /companion/subtitles` (`.ass` 201, `.ssa` 201) → `GET /subtitles/movie/tt0133093.json` (200, 1 track bilíngue) → `GET /generated/<opaque>.vtt` (200, 1.469 bytes), latência total `43.37 ms`.
- **Launcher nativo `start-companion.sh` (`release-readiness.test.ts`):** **PASS** — boot real, `/companion/health`, `/manifest.json` e shutdown `SIGTERM` com exit code `0` em `457 ms`.
- **OpenSubtitles v3 (`opensubtitles-v3.strem.io`):** `NOT_EXECUTED — NETWORK_RESTRICTED` (egress bloqueado no sandbox da VM; retorno vazio em `177 ms`).
- **OpenSubtitles v1, SubDL BYOK, SubtitleSync:** `NOT_EXECUTED — CREDENTIALS_UNAVAILABLE`.

### 4.2. Smoke Tests Simulados (Mocks Controlados)
- Todos os 4 providers externos aprovados em `hardening-sprint31.test.ts` (7/7), `network-reliability.test.ts` (20/20), `subdl-provider.test.ts` (7/7), `subtitle-discovery.test.ts` (5/5) e `opensubtitles-source.test.ts` (3/3). **Não** são contabilizados como prova de integração com APIs reais.

---

## 5. Resultados da Validação SSRF

Validado em cenários locais controlados (`hardening-sprint31.test.ts` + `subdl-provider.test.ts`):
- **Hosts autorizados:** `downloads.opensubtitles.com`, `www.opensubtitles.com`, `subs5.strem.io`, `subtitlesync.stream`, `api.subdl.com`, `dl.subdl.com` — **PASS**.
- **Vetores bloqueados (`UnsafeUrlError`):** HTTP, hosts arbitrários, subdomínios não autorizados (`evil.opensubtitles.com`, `evil.strem.io`, `evil.subtitlesync.stream`), sufixo falsificado, IPv4 loopback (`127.0.0.1`), metadata IP (`169.254.169.254`), userinfo (`user:pass@`), portas não padrão (`:8443`) — **PASS**.
- **Redirecionamentos e headers:** redirect permitido dentro da allowlist preserva `?sig=...&expires=...` e remove `authorization`/`api-key`/`x-api-key`/`cookie` na troca de host; redirect para host proibido ou cadeia acima de `maxRedirects` é bloqueado — **PASS**.
- **Isolamento:** erro `UNSAFE_URL` em um provider não interrompe os demais no `SubtitleDiscoveryOrchestrator` — **PASS**.

---

## 6. Resultados da Validação de Credenciais

Validado em `subdl-provider.test.ts`, `persistence-security.test.ts` (10/11 + 1 skipped Windows-only), `security-audit.test.ts` (3/3) e `release-readiness.test.ts` (5/5):
- Armazenamento criptografado AES-256-GCM (`subtitleme-enc-v1`) + OS Key Vault fail-closed (`VaultUnavailableError` quando ausente).
- Recuperação após reinício de servidor sem vazamento de segredos em disco ou respostas HTTP.
- Falhas de descriptografia/adulteração lançam `CryptoIntegrityError`.
- Redaction de segredos em erros e diagnósticos (`[REDACTED]`), sem credenciais em logs.

---

## 7. Medições de Memória (`BoundedByteTtlCache`)

Executado em runtime real (`Node.js v22.23.5`) ao longo de **3 ciclos repetidos** com payloads de `250 KB`, teto de `10 MiB` (`10.485.760 B`), limite individual de `2 MiB` (`2.097.152 B`) e TTL de `15 min`:

| Estágio (Ciclo 1 → 3) | Cache Entries | Cache Bytes | Processo `rss` | Processo `heapUsed` | Processo `external` |
| --- | --- | --- | --- | --- | --- |
| Inicial | 0 | 0 B | `101.67 MB` | `28.72 MB` | `3.71 MB` |
| Após warm-up (20 × 250 KB) | 20 / 20 / 20 | `5.120.000 B` | `101.92` / `104.67` / `108.54 MB` | `29.03` / `31.93` / `34.85 MB` | `3.71 MB` |
| Após estresse/evicção (+40 × 250 KB) | **40 / 40 / 40** | **`10.240.000 B`** (≤ 10 MiB) | `101.92` / `105.29` / `108.54 MB` | `29.36` / `32.27` / `35.18 MB` | `3.71 MB` |
| Entrada `2.5 MiB` (> 2 MiB) | **Rejeitada (`false`)** nos 3 ciclos | Inalterado | — | — | — |
| Após expiração TTL (`purgeExpired`) | **0 / 0 / 0** | **`0 B`** | `104.67` / `108.42` / `111.17 MB` | `31.88` / `34.79` / `37.70 MB` | `3.71 MB` |
| Após `clear()` | **0** | **`0 B`** | `111.17 MB` | `37.70 MB` | `3.71 MB` |

**Nota metodológica:** A contabilização interna do cache zerou com exatidão (`0 B`) em todos os 3 ciclos e respeitou o teto de `10 MiB` e `2 MiB/entrada`. O crescimento incremental de `heapUsed` (`28.72 → 37.70 MB`) sem GC forçado reflete alocação normal de gerações do V8 em execução curta (< 2s); **não** afirmamos ausência absoluta de vazamento sem um soak test prolongado com coleta de lixo explícita.

---

## 8. Benchmarks de Performance (Runtime Local & Mocked)

*Condições:* Linux x64, 2 vCPUs Xeon @ 2.30GHz, Node.js `v22.23.5`, bundle de produção `apps/stremio-addon/dist/index.mjs`, taxa de erro `0%` em todos os cenários.

| Operação | Tipo | Iterações | Média (ms) | Mediana (ms) | p95 (ms) | Throughput (ops/s) |
| --- | --- | --- | --- | --- | --- | --- |
| `LocalDiscoveryProvider.discover` | **Local real** | 100 | `0.012` | `0.005` | `0.045` | `86,523.0` |
| `explainReleaseSimilarity` | **Local real** | 500 | `0.036` | `0.025` | `0.077` | `27,845.5` |
| `extractSubtitlesFromZip` (40 KB SRT) | **Local real** | 40 | `0.540` | `0.464` | `0.894` | `1,852.4` |
| Parse + Validação SRT (500 cues) | **Local real** | 40 | `3.173` | `2.411` | `8.156` | `315.2` |
| Parse + Validação VTT (500 cues) | **Local real** | 40 | `2.490` | `2.362` | `3.223` | `401.6` |
| Parse + Validação ASS (500 cues) | **Local real** | 40 | `3.923` | `3.476` | `6.718` | `254.9` |
| Parse + Validação SSA (500 cues) | **Local real** | 40 | `3.214` | `2.895` | `5.141` | `311.1` |
| Auto-Sync + Pair Quality + Merge + Delivery (500+500 cues ASS/SSA) | **Local real** | 15 | `16.724` | `12.481` | `47.810` | `59.8` |
| OpenSubtitles v1 Search (overhead sem RTT) | **Mock** | 50 | `0.501` | `0.181` | `0.857` | `1,997.3` |
| SubtitleSync Search (overhead sem RTT) | **Mock** | 50 | `0.212` | `0.135` | `0.456` | `4,714.2` |
| SubDL Search (overhead sem RTT) | **Mock** | 50 | `0.583` | `0.339` | `2.185` | `1,716.3` |

---

## 9. Resultados dos Testes de Resiliência

Todos os cenários controlados validados com **100% PASS** em `network-reliability.test.ts` (20/20), `subdl-provider.test.ts` (7/7), `hardening-sprint31.test.ts` (7/7), `safe-zip-extractor.test.ts` (3/3) e `persistence-security.test.ts`:
- Timeout (`HttpTimeoutError`), cancelamento isolado por consumidor (`HttpCancelledError`), conexão interrompida (`UPSTREAM_ERROR`), HTTP `401/403/404/410/429/469/5xx`, JSON malformado, conteúdo vazio, arquivo acima de 5 MB (`PayloadTooLargeError`), redirect inválido (`UnsafeUrlError`), provider indisponível (isolamento via `Promise.allSettled`), cache expirado e falha de persistência/cofre (`VaultUnavailableError`/`CryptoIntegrityError`).

---

## 10. Resultado da Regressão Completa

| Comando | Resultado Sprint 31.2 | Referência Sprint 31.1 |
| --- | --- | --- |
| `pnpm typecheck` | **PASS (0 erros)** | PASS (0 erros) |
| `pnpm lint` | **PASS (0 erros, 0 avisos)** | PASS (0 erros, 0 avisos) |
| `pnpm test` | **45/45 arquivos PASS (`235 passed`, `1 skipped`, `0 failed`, 25.24s)** | 45/45 arquivos PASS (`235 passed`, `1 skipped`, `0 failed`) |

Suítes específicas verificadas dentro da execução completa:
- `network-reliability.test.ts`: **20/20** (`255ms`)
- `hardening-sprint31.test.ts`: **7/7** (`107ms`)
- `subdl-provider.test.ts`: **7/7** (`158ms`)
- `opensubtitles-source.test.ts`: **3/3** (`55ms`)
- `subtitle-discovery.test.ts`: **5/5** (`165ms`)
- `safe-zip-extractor.test.ts`: **3/3** (`103ms`)
- `ass-parser.test.ts`: **10/10** (`75ms`)
- `srt-parser.test.ts`: **10/10** (`25ms`)
- `vtt-parser.test.ts`: **11/11** (`96ms`)
- `encoding.test.ts`: **3/3** (`8ms`)
- `release-matching-and-pair-quality.test.ts`: **8/8** (`41ms`)
- `release-readiness.test.ts`: **5/5** (`544ms`)

---

## 11. Matriz Atualizada de Prontidão para Release (Sprint 31.2)

| Área | Status Sprint 31.2 | Tipo de Evidência |
| --- | --- | --- |
| Local discovery & upload (SRT/VTT/ASS/SSA) | **PASS** | Teste local HTTP real (`127.0.0.1`) + Benchmark local + Testes automatizados |
| OpenSubtitles v1 | **PASS_WITH_LIMITATIONS** | Testes automatizados (mocks) + Benchmark mock; **API real `NOT_EXECUTED — CREDENTIALS_UNAVAILABLE`** |
| OpenSubtitles v3 | **PASS_WITH_LIMITATIONS** | Testes automatizados (mocks); **API real `NOT_EXECUTED — NETWORK_RESTRICTED`** |
| SubtitleSync provider | **PASS_WITH_LIMITATIONS** | Testes automatizados (mocks) + Benchmark mock; **API real `NOT_EXECUTED — CREDENTIALS_UNAVAILABLE`** |
| SubDL BYOK | **PASS_WITH_LIMITATIONS** | Testes automatizados (mocks + HTTP local criptografado) + Benchmark mock; **API real `NOT_EXECUTED — CREDENTIALS_UNAVAILABLE`** |
| HTTP reliability & SSRF protection | **PASS** | Testes automatizados (`network-reliability`, `hardening-sprint31`, `subdl-provider`) + Validação estática |
| Encoding (UTF-8 / BOM / UTF-16 / Win-1252) | **PASS** | Testes automatizados (`encoding`, `network-reliability`, `ass-parser`) |
| ZIP extraction (in-memory) | **PASS** | Testes automatizados (`safe-zip-extractor`, `subdl-provider`) + Benchmark local (`0.54 ms`) |
| SRT / VTT / ASS / SSA parsing | **PASS** | Testes automatizados + Benchmark local (`2.49–3.92 ms` p/ 500 cues) |
| Release matching & Pair quality | **PASS** | Testes automatizados (`release-matching-and-pair-quality`) + Benchmark local (`0.036 ms`) |
| Auto-sync & Subtitle merger | **PASS** | Testes automatizados + Benchmark local (`16.72 ms` p/ 500+500 cues ASS/SSA) |
| Memory-bounded caches & Delivery cache | **PASS_WITH_LIMITATIONS** | Testes automatizados + Medição runtime (3 ciclos); sem soak test prolongado com `--expose-gc` |
| Session isolation & Credential security | **PASS** | Testes automatizados (`security-audit`, `cache-security`, `persistence-security`, `release-readiness`) |
| Release readiness & Linux launcher | **PASS** | Execução real `start-companion.sh` (`5/5 PASS`); Windows launcher validado apenas estaticamente |

---

## 12. Riscos e Limitações Remanescentes

1. **Integrações live não exercitadas neste ambiente:** OpenSubtitles v1, OpenSubtitles v3, SubtitleSync e SubDL BYOK ainda exigem smoke test manual em máquina com credenciais reais e acesso irrestrito à internet antes da publicação.
2. **Soak test de longa duração:** medições de memória validaram 3 ciclos completos de evicção e TTL em runtime; um soak test mais longo com carga real do Stremio Desktop é recomendado como verificação pré-release.
3. **Launcher Windows (`.ps1`):** validado estaticamente (Linux VM não executa PowerShell nativo Windows).

---

## 13. Evidências Não Executadas e Justificativas

- **OpenSubtitles v1 live:** `NOT_EXECUTED — CREDENTIALS_UNAVAILABLE` (`OPENSUBTITLES_API_KEY` ausente).
- **SubDL BYOK live:** `NOT_EXECUTED — CREDENTIALS_UNAVAILABLE` (`SUBDL_API_KEY` ausente).
- **SubtitleSync live:** `NOT_EXECUTED — CREDENTIALS_UNAVAILABLE` (`SUBTITLE_SYNC_URL` ausente).
- **OpenSubtitles v3 live:** `NOT_EXECUTED — NETWORK_RESTRICTED` (sandbox da VM bloqueia egress para `opensubtitles-v3.strem.io`).

---

## 14. Estado Final do Git

Working tree preservado integralmente na branch `main` (`d1947c5`), com adição exclusiva deste relatório em `docs/research/sprint-31/SPRINT_31_2_OPERATIONAL_VALIDATION_REPORT.md` (o bundle `apps/stremio-addon/dist/index.mjs` é ignorado por `.gitignore` e o script de benchmark ficou em `scratch/` fora do repositório).

---

## 15. Declaração de Operações Não Realizadas

Confirmado explicitamente que **NÃO** foram executados: alterações de código/testes/configuração/relatórios anteriores, `git commit`, `git push`, `git merge`, `git rebase`, `git tag`, release, deploy, publicação do addon, upload para Chrome Web Store ou início de outra sprint.

---

## 16. Parecer Técnico Final

**Classificação da Sprint 31.2:** `VALIDATION_PARTIAL`  
**Parecer de Prontidão:** Tecnicamente **pronto para smoke test final em ambiente desktop real** — zero falhas em 235 testes automatizados, proteção SSRF e tetos de memória validados em runtime, latências locais sub-milissegundo/baixa dezenas de ms (`16.7 ms` para sync+merge completo de 500+500 cues ASS/SSA). A decisão final de release permanece com o proprietário do projeto após executar o smoke test rápido com suas chaves reais de SubDL/OpenSubtitles no Stremio Desktop.
