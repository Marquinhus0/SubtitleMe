# SPRINT 31.0 — PERFORMANCE & MEMORY AUDIT

**Data:** 05/12/2026  
**Tipo de Evidência:** **ANÁLISE ESTÁTICA** (não foram executados benchmarks de runtime nem testes de carga destrutivos nesta sprint).

---

## 1. Aplicação do Limite de 5 MB
- **Download HTTP (`http-client.ts`):** `readResponseBytesWithLimit` aplica `MAX_SOURCE_SUBTITLE_BYTES` (5 MB) **em streaming**, chunk a chunk, interrompendo e cancelando o stream antes de alocar além do teto. Utilizado por todos os 4 providers externos (`OpenSubtitles v1`, `OpenSubtitles v3`, `SubtitleSync`, `SubDL`) e por `OpenSubtitlesSourceProvider`.
- **Upload Local (`companion-validation.ts`):** `MAX_COMPANION_SUBTITLE_BYTES` (5 MB) verificado antes do parsing.
- **ZIP em memória (`safe-zip-extractor.ts`):** 5 MB compactado e 5 MB descompactado agregado.
- **ASS/SSA Parser (`ass-parser.ts`):** `MAX_ASS_INPUT_BYTES` (5 MiB) verificado antes da divisão de linhas.
- **Observação (`P3 — LOW`):** `parseSrt` e `parseVtt` não têm um teto interno próprio como `parseAss`, mas todos os pontos de entrada do Stremio Addon (`SubtitleFileService`, `companion-validation.ts` e `http-client.ts`) já aplicam o limite de 5 MB antes de invocá-los.

## 2. Descompressão ZIP Síncrona
- `safe-zip-extractor.ts` usa `zlib.inflateRawSync` em memória.
- **Análise estática (`P3 — LOW`, limitação conhecida):** Como o arquivo é limitado a 5 MB compactado / 5 MB descompactado (e legendas típicas têm 50–300 KB), o bloqueio do event loop em cenários comuns tende a ser de poucos milissegundos. No pior caso teórico (múltiplos downloads simultâneos de ZIPs de 5 MB), `inflateRawSync` pode bloquear o event loop de forma perceptível. Medições de latência p95/p99 ainda não foram realizadas.

## 3. Limites de Memória em Caches
| Cache | Limite de Entradas | Limite de Bytes | TTL | Avaliação |
| --- | --- | --- | --- | --- |
| `GeneratedSubtitleCache` | 200 (LRU) | **20 MB** | 15 min | **Excelente** — duplo limite rígido (contagem + bytes). |
| `BoundedTtlCache` (busca por provider) | 200 | Não explícito (apenas metadados leves) | 5 min | Adequado — entradas são arrays pequenos de metadados. |
| `DeadUrlCache` (por provider) | 500 | Não explícito (strings de URL) | 15 min | Adequado. |
| Download cache em cada provider (`cache` / `downloadCache`) | 100 por provider | **Sem teto explícito em bytes** | 15 min | **Achado `PERF-01` (`P2 — MEDIUM`):** limite apenas por contagem (`100`). No pior caso teórico (`100 × 5 MB = 500 MB` por provider), o consumo de heap pode crescer além do desejado se múltiplos arquivos grandes forem cacheados simultaneamente. |

## 4. Concorrência e Liberação de Recursos
- **Descoberta paralela:** `DiscoveryOrchestrator.discoverForLanguage()` executa `Promise.allSettled` sobre os providers configurados (no máximo 5: 1 local + 4 externos opt-in), em paralelo para idioma primário e secundário (teto de 10 buscas lógicas simultâneas, deduplicadas por `SingleflightGroup`).
- **Downloads multi-par:** `resolveMultipleBilingualPairs` deduplica downloads por `candidateId` via `loadCache` local à requisição e limita o número de pares a `<= 5`.
- **Liberação em erro/cancelamento:** `fetchWithTimeout` limpa o `setTimeout` no `finally` e desregistra listeners de `AbortSignal`; `readResponseBytesWithLimit` executa `reader.cancel()` e `reader.releaseLock()` em `finally`/overflow/abort; `SingleflightGroup` remove a chave da tabela `inFlight` no `finally`.
- **Parsing de arquivos grandes:** `parseAss`, `parseSrt` e `parseVtt` operam em complexidade linear `O(N)` sem regexes suscetíveis a catastrophic backtracking (validado em teste unitário com 5.000 eventos em ~76–157 ms, embora sem benchmark formal de produção).
- **Retenção de resultados:** Nenhum array de candidatos fica retido em escopo global além dos caches com TTL de 5–15 min.
