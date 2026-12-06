# SPRINT 30.0 — ROADMAP DE INTEGRAÇÃO PROPOSTO (P0–P3)

**Projeto:** SubtitleMe (`Marquinhus0/SubtitleMe`)  
**Status:** Proposta de planejamento — **nenhuma etapa foi executada nesta sprint.**  
**Princípio orientador:** Evolução incremental e independente sobre a arquitetura atual do SubtitleMe (`SubtitleDiscoveryProvider` + `SubtitleDiscoveryOrchestrator` + `@subtitleme/subtitle-parser` + `@subtitleme/subtitle-core`), sem copiar código do RosettaSubs e sem quebrar contratos ou garantias de segurança existentes.

---

## VISÃO GERAL DAS FASES (P0–P3)

| Prioridade | Sprint Sugerida | Tema Principal | Complexidade | Risco |
|---|---|---|---|---|
| **P0** | Sprint 30.1 | Confiabilidade de rede, encoding real em downloads externos e correções pontuais de matching | Baixa–Média | Baixo |
| **P1** | Sprint 30.2 | Extrator ZIP seguro + Provedor SubDL opt-in (BYOK) | Média | Médio |
| **P2** | Sprint 30.3 | Evolução de release scoring, seleção conjunta de pares e sinais pós-parse | Média | Baixo–Médio |
| **P3** | Sprint 30.4 | Parser de entrada `.ass`/`.ssa` (e opcional `.sub` MicroDVD) + melhorias complementares | Média | Baixo |

---

## PRIORIDADE P0 — CORREÇÕES DE PRECISÃO, ENCODING E CONFIABILIDADE (SPRINT 30.1)

### P0.1 — Decodificação de bytes (`decodeSubtitleBytes`) + cap de leitura nos provedores externos
- **Benefício esperado:** Elimina corrupção de acentos (`Windows-1252`, `UTF-16LE/BE`) em legendas baixadas de OpenSubtitles v1, OpenSubtitles v3 e Subtitle Sync, reutilizando `decodeSubtitleBytes()` já existente em `@subtitleme/subtitle-parser`, e aplica limite de bytes antes de decodificar.
- **Arquivos afetados:**
  - `apps/stremio-addon/src/discovery/opensubtitles-discovery-provider.ts`
  - `apps/stremio-addon/src/discovery/stremio-opensubtitles-v3-provider.ts`
  - `apps/stremio-addon/src/discovery/subtitle-sync-provider.ts`
  - (Novo helper interno sugerido) `apps/stremio-addon/src/discovery/http-fetch-utils.ts`
- **Complexidade:** Baixa.
- **Risco:** Baixo.
- **Testes necessários:** Testes unitários com fixtures `Windows-1252`, `UTF-16LE` BOM, `UTF-8` BOM e payload excedendo `MAX_SOURCE_SUBTITLE_BYTES` em cada provedor externo.
- **Critérios de aceite:** Zero caracteres de substituição (`U+FFFD`) em legendas `pt-BR`/`es`/`fr` codificadas em `Windows-1252`; rejeição determinística de payloads `> 5 MB`; 100% dos testes existentes passando.
- **Dependências:** Nenhuma.
- **Rollback:** Trivial (reverter chamada ao helper para `res.text()`).

### P0.2 — Hardening de rede: Cloudflare query sorting, singleflight, cache de busca TTL curto, `deadUrlCache` e circuit breaker
- **Benefício esperado:** Reduz latência (elimina redirects `301` no Cloudflare da OpenSubtitles v1), evita chamadas duplicadas quando o Stremio dispara requests paralelos, evita insistir em URLs mortas (`404`/`410`/`469`) e protege a cota do usuário após `401`/`403`/`429`.
- **Arquivos afetados:**
  - `apps/stremio-addon/src/discovery/opensubtitles-discovery-provider.ts` (ordenação alfabética de query params, normalização de `imdb_id` numérico, validação hex 16 chars de `moviehash`, cooldown de `401`/`403`/`429`, retry controlado)
  - `apps/stremio-addon/src/discovery/stremio-opensubtitles-v3-provider.ts` (corrigir `isHash` para `entry.m === 'h'`, retry único em `5xx`/rede, singleflight)
  - `apps/stremio-addon/src/discovery/discovery-orchestrator.ts` (cache de descoberta em memória com TTL curto ex.: 5–10 min e limite de entradas + `deadUrlCache` em memória)
- **Complexidade:** Média.
- **Risco:** Baixo (desde que o cache respeite `configure()` / invalidação quando credenciais ou legendas locais mudam — nunca cachear `LocalDiscoveryProvider` com TTL longo!).
- **Testes necessários:** Testes com `fetchFn` mockado verificando: ordenação alfabética da query OSv1, deduplicação de 2 chamadas concorrentes (apenas 1 `fetch`), bloqueio durante cooldown `429`/`401` e reset ao reconfigurar `apiKey`, negative cache para `404`/`469`, e preservação de invalidação imediata do `LocalDiscoveryProvider`.
- **Critérios de aceite:** `LocalDiscoveryProvider` continua refletindo uploads/exclusões instantaneamente; chamadas concorrentes idênticas geram apenas 1 request upstream; `osv3` só marca `moviehashMatch: true` quando `entry.m === 'h'`.
- **Dependências:** Nenhuma (pode ser feito junto com P0.1).
- **Rollback:** Alto (flag de configuração ou remoção isolada do cache/cooldown).

---

## PRIORIDADE P1 — EXPANSÃO DE PROVEDORES: SUBDL OPT-IN + ZIP SEGURO (SPRINT 30.2)

*(Nota: Wyzie foi avaliado na Fase D1 e **não** é recomendado para P1 pelos motivos documentados em `SPRINT_30_0_PROVIDER_INTEGRATION_ANALYSIS.md`.)*

### P1.1 — Extrator `.zip` seguro em memória (pré-requisito obrigatório)
- **Benefício esperado:** Habilita consumo seguro de arquivos `.zip` (incluindo packs de temporada) sem dependências npm externas, usando `node:zlib`.
- **Arquivos afetados:**
  - (Novo módulo) `apps/stremio-addon/src/discovery/safe-zip-extractor.ts` (ou em `packages/subtitle-parser/src/zip-extractor.ts` se desejado também na extensão)
- **Complexidade:** Média.
- **Risco:** Médio (segurança de descompressão).
- **Testes necessários:** ZIP válido arquivo único; ZIP pack de temporada selecionando `S01E02` corretamente e retornando `null` quando episódio não existe; rejeição de ZIP bomb (`maxOutputLength` / razão de compressão); rejeição de ZIP com excesso de entradas; rejeição de path traversal (`../`) e `__MACOSX/`; ZIP corrompido sem crash.
- **Critérios de aceite:** Zero escrita em disco; `maxOutputLength <= 5 MB`; limite de entradas `<= 100`; rejeição de ZIP bombs testada explicitamente.
- **Dependências:** P0.1 (`decodeSubtitleBytes`).
- **Rollback:** Módulo isolado; remoção sem impacto no pipeline existente.

### P1.2 — `SubdlDiscoveryProvider` opt-in (BYOK)
- **Benefício esperado:** Aumenta significativamente a disponibilidade de legendas (especialmente `pt-BR`, `en`, `es`, `fr`) como alternativa oficial quando OpenSubtitles falha, esgota cota ou não possui o título.
- **Arquivos afetados:**
  - (Novo) `apps/stremio-addon/src/discovery/subdl-discovery-provider.ts`
  - `apps/stremio-addon/src/config/addon-config.ts` (adicionar `subdlCode` opcional em `StremioLanguageDescriptor` e opção `'subdl'` se aplicável em `SubtitleSourcePreference`)
  - `apps/stremio-addon/src/server/server.ts` (registrar provedor opt-in e persistir `subdlEnabled`/`subdlApiKey` em `providers.enc.json`)
  - `apps/stremio-addon/src/addon/subtitles-handler.ts` (badge `'SubDL'` em `shortProviderBadge`)
  - `apps/stremio-addon/src/companion/companion-routes.ts` e `configure-page.ts` (UI opt-in de chave SubDL + probe)
- **Complexidade:** Média.
- **Risco:** Médio (rate limits `300/dia` em `dl.subdl.com`, packs de temporada, armazenamento seguro da chave).
- **Testes necessários:** Busca de filme e episódio mockada; descarte de `.rar`; extração `.zip` com seleção estrita de episódio; validação de host `https://dl.subdl.com`; cooldown em `429` e `401`/`403`; persistência criptografada em `providers.enc.json` (garantindo zero vazamento de `apiKey` em HTTP/logs).
- **Critérios de aceite:** Desabilitado por padrão (`enabled: false`); 100% opt-in/BYOK; nunca expõe `apiKey` fora de `providers.enc.json`; respeita todos os testes de segurança existentes (`persistence-security.test.ts`, `security-audit.test.ts`).
- **Dependências:** P0.1, P0.2, P1.1.
- **Rollback:** Desabilitar flag/remover registro do provedor em `server.ts`.

---

## PRIORIDADE P2 — EVOLUÇÃO DE SCORING E SELEÇÃO DE PARES (SPRINT 30.3)

### P2.1 — Evolução de `release-similarity.ts`
- **Benefício esperado:** Reduz falsos positivos de release group (`-DL`, `-x264`), evita escolher legendas `CAM`/`SCR` quando Stremio não envia `filename`, e aproveita `releaseFormat` do OSv3.
- **Arquivos afetados:**
  - `apps/stremio-addon/src/discovery/release-similarity.ts`
  - `apps/stremio-addon/src/discovery/stremio-opensubtitles-v3-provider.ts` (passar `entry.releaseFormat`)
  - `apps/stremio-addon/src/discovery/discovery-types.ts` (adicionar `hearingImpaired?: boolean`, `releaseFormat?: string` em `metadata`)
- **Complexidade:** Baixa–Média.
- **Risco:** Baixo.
- **Testes necessários:** Suite dedicada para `computeReleaseSimilarity`: screener sem filename (`-25`), denylist de tokens genéricos (`WEB-DL` não dá bônus de grupo), dicionário de grupos (`YTS`, `FLUX`, `NTb`), normalização `4K`/`UHD` <-> `2160p`, preservação integral dos bônus de edição (`Extended`) e streaming (`AMZN`/`NF`).
- **Critérios de aceite:** Todos os casos de regressão existentes passam + novos cenários sintéticos documentados em `SPRINT_30_0_RELEASE_MATCHING_ANALYSIS.md` validados.
- **Dependências:** Nenhuma (independente de P1).
- **Rollback:** Trivial (reverter função pura `computeReleaseSimilarity`).

### P2.2 — Validação pós-parse e refinamento de seleção de pares bilíngues
- **Benefício esperado:** Evita entregar pares bilíngues com sincronia degradada (`syncPercent < 35%`) ou trilhas truncadas quando há alternativa válida; suporta fallback controlado `pt-BR <-> pt-PT` opcional e preferência suave por não-HI.
- **Arquivos afetados:**
  - `apps/stremio-addon/src/discovery/subtitle-matcher.ts`
  - `apps/stremio-addon/src/discovery/discovery-orchestrator.ts`
  - `apps/stremio-addon/src/addon/subtitles-handler.ts`
- **Complexidade:** Média.
- **Risco:** Baixo–Médio (cuidado para não rejeitar pares válidos em curtas-metragens com poucos cues).
- **Testes necessários:** Par com baixa sobreposição sendo substituído pelo próximo candidato saudável; preferência por `pt-BR` exato antes de fallback `pt-PT`; preferência suave por não-HI sem zerar resultados quando só existe HI; bônus de hash conjunto.
- **Critérios de aceite:** Melhora taxa de acerto em cenários multi-candidato sem regressão nos testes `subtitle-discovery.test.ts` e `dualsubs-replication.test.ts`.
- **Dependências:** P2.1.
- **Rollback:** Reverter ajustes de pontuação/filtro mantendo interface pública estável.

---

## PRIORIDADE P3 — FORMATOS ADICIONAIS E NORMALIZAÇÃO (SPRINT 30.4)

### P3.1 — Suporte de entrada a `.ass`/`.ssa` (e opcionalmente MicroDVD `.sub`) em `@subtitleme/subtitle-parser`
- **Benefício esperado:** Permite consumir legendas `.ass`/`.ssa` (muito comuns em animes e no SubDL) diretamente no pipeline do SubtitleMe, tanto no Stremio Addon quanto na Chrome Extension / Local Companion.
- **Arquivos afetados:**
  - `packages/shared-types/src/` (avaliar ampliação de `SubtitleFormat` ou manter normalização transparente para cues)
  - `packages/subtitle-parser/src/detect-format.ts`
  - `packages/subtitle-parser/src/index.ts`
  - (Novo) `packages/subtitle-parser/src/ass-parser.ts`
  - (Opcional) `packages/subtitle-parser/src/microdvd-parser.ts`
- **Complexidade:** Média.
- **Risco:** Baixo (se implementado como parser dedicado com diagnósticos estruturados, sem alterar `srt-parser.ts` nem `vtt-parser.ts`).
- **Testes necessários:** Fixtures `.ass`/`.ssa` com `Format:` customizado, tags `{...}`, desenhos vetoriais `{\p1}`, quebras `\N`, vírgulas no texto do diálogo, timestamps inválidos; fixtures MicroDVD com e sem header de FPS.
- **Critérios de aceite:** Conversão limpa para `SubtitleCue[]` compatível com `mergeSubtitleTracks` e `auto-sync.ts`; cobertura unitária equivalente à de `srt-parser.test.ts` e `vtt-parser.test.ts`.
- **Dependências:** Nenhuma (valor amplificado após P1.2).
- **Rollback:** Remover dispatch do novo formato em `packages/subtitle-parser/src/index.ts`.
