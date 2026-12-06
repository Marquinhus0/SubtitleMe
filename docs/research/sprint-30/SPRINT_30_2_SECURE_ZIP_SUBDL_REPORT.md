# SPRINT 30.2 — RELATÓRIO DE IMPLEMENTAÇÃO: SECURE ZIP EXTRACTION & SUBDL PROVIDER

**Projeto:** SubtitleMe (`Marquinhus0/SubtitleMe`)  
**Componente:** Stremio Addon (`apps/stremio-addon`)  
**Tipo:** Implementation + Tests + Documentation  
**Data de verificação da documentação oficial SubDL:** 05/12/2026  
**URLs oficiais consultadas:**
- Termos: `https://subdl.com/terms`
- Desenvolvedores: `https://subdl.com/developers`
- API v1: `https://subdl.com/api-doc`

---

## 1. Resumo da Implementação

A Sprint 30.2 implementou:
1. **Extrator ZIP 100% em memória** (`safe-zip-extractor.ts`), sem dependências npm externas (`node:zlib` nativo) e sem qualquer escrita em disco, com defesas contra ZIP bombs, razão de compressão excessiva, excesso de entradas, path traversal, caminhos absolutos/Windows/UNC, entradas duplicadas, CRC-32 inválido e metadados inconsistentes.
2. **Proteção SSRF e allowlist estrita de hosts HTTPS** (`url-security.ts`) com validação manual de todos os redirects e remoção automática de cabeçalhos sensíveis em trocas de host.
3. **Provedor SubDL opt-in / BYOK** (`SubdlDiscoveryProvider`), integrado ao `SubtitleDiscoveryOrchestrator`, à persistência criptografada `providers.enc.json` (AES-256-GCM + OS Key Vault) e à infraestrutura de resiliência da Sprint 30.1 (`SingleflightGroup`, `BoundedTtlCache`, `DeadUrlCache`, `ProviderCircuitBreaker`, `readResponseBytesWithLimit`, `decodeSubtitleBytes`).

---

## 2. Arquivos Criados

- `apps/stremio-addon/src/network/safe-zip-extractor.ts`
- `apps/stremio-addon/src/network/url-security.ts`
- `apps/stremio-addon/src/discovery/subdl-discovery-provider.ts`
- `apps/stremio-addon/tests/safe-zip-extractor.test.ts`
- `apps/stremio-addon/tests/subdl-provider.test.ts`
- `docs/research/sprint-30/SPRINT_30_2_SECURE_ZIP_SUBDL_REPORT.md`

---

## 3. Arquivos Modificados

- `apps/stremio-addon/src/discovery/discovery-types.ts` (campos opcionais `hearingImpaired?: boolean` e `fps?: number` em `metadata`)
- `apps/stremio-addon/src/config/addon-config.ts` (mapeamento `subdlCode` oficial nos 37 idiomas suportados)
- `apps/stremio-addon/src/server/server.ts` (registro opt-in do `SubdlDiscoveryProvider` e persistência criptografada de `subdlEnabled`/`subdlApiKey` em `providers.enc.json`)
- `apps/stremio-addon/src/companion/companion-routes.ts` (configuração/substituição/remoção BYOK em `GET/POST /companion/opensubtitles` sem nunca expor a chave)
- `apps/stremio-addon/src/addon/subtitles-handler.ts` (badge `'SubDL'` em `shortProviderBadge`)
- `apps/stremio-addon/src/index.ts` (exportação pública dos novos módulos)

---

## 4. Arquitetura do Extrator ZIP

- Módulo independente `apps/stremio-addon/src/network/safe-zip-extractor.ts`, utilizando exclusivamente `inflateRawSync` de `node:zlib` e cálculo IEEE 802.3 CRC-32 (`computeCrc32`).
- Zero imports de `node:fs`: nunca grava ou acessa caminhos no sistema de arquivos.
- Fluxo de validação em 3 fases:
  1. **Pré-parse**: valida tamanho compactado (`<= 5 MB`), magic bytes (`PK\x03\x04`/`PK\x05\x06`), EOCD, ausência de multi-disk, limites do Central Directory e contagem de entradas (`<= 100`).
  2. **Pré-descompressão por entrada**: rejeita entradas criptografadas, ZIP64 `0xffffffff`, symlinks/arquivos especiais Unix, path traversal (`..`/`.`), caminhos absolutos (`/`/`\`), drives Windows (`C:`), UNC (`\\`), caracteres de controle, duplicatas normalizadas, métodos de compressão fora de `{0, 8}` e razão/tamanho declarado acima do orçamento restante.
  3. **Durante e pós-descompressão**: `inflateRawSync(rawData, { maxOutputLength: remainingBudget })`, checagem de `decompressed.byteLength === declaredUncompressedSize`, teto agregado de `5 MB`, razão real (`<= 100:1` acima de `64 KB`) e verificação de integridade CRC-32.

---

## 5. Limites e Proteções Implementadas

| Restrição | Constante / Valor |
|---|---|
| Download compactado máximo | `MAX_ZIP_COMPRESSED_BYTES = 5 MB` |
| Saída descompactada agregada máxima | `MAX_ZIP_UNCOMPRESSED_BYTES = 5 MB` |
| Entradas ZIP máximas | `MAX_ZIP_ENTRIES = 100` |
| Razão máxima de compressão (> 64 KB) | `MAX_ZIP_COMPRESSION_RATIO = 100` |
| Extensões aceitas | `ALLOWED_ZIP_SUBTITLE_EXTENSIONS = ['.srt', '.vtt', '.ass', '.ssa']` |

Nenhum parâmetro remoto pode elevar esses tetos (`Math.min(option, HARD_CEILING)`).

---

## 6. Contrato Oficial SubDL Utilizado

- **Versão escolhida:** **SubDL API v1** (`GET https://api.subdl.com/api/v1/subtitles`) + host de download `https://dl.subdl.com`.
- **Justificativa:** Verificado em `https://subdl.com/api-doc` (05/12/2026) que a API v1 é o contrato oficial completo de busca e download de legendas com suporte a `imdb_id`, `tmdb_id`, `film_name`, `year`, `type`, `season_number`, `episode_number`, `languages`, `subs_per_page`, `client=stremio` e **`unpack=1`** (que retorna `unpack_files` com links diretos `/subtitle/{n_id}/{file_n_id}` para arquivos individuais). A API v2 (`https://subdl.com/developers`) foca em busca de catálogo/metadados (`/api/v2/movies/search`) e traduções Pro.

---

## 7. Estratégia de Autenticação

- **Busca (`https://api.subdl.com/api/v1/subtitles`)**: envia `api_key` na query conforme exigência oficial da API v1, restrito exclusivamente ao host `api.subdl.com`. A URL completa nunca é registrada em logs, erros ou chaves de cache.
- **Download (`https://dl.subdl.com/...`)**: utiliza exclusivamente o header oficial **`x-api-key`**; qualquer query string é removida da URL de download (`parsed.search = ''`).
- `redactSecrets()` mascara qualquer ocorrência da chave (em texto claro ou URL-encoded) antes de gravar `diagnostics.lastErrorMessage`.

---

## 8. Estratégia BYOK

- Opt-in (`enabled: false` por padrão); permanece desabilitado quando `apiKey` está vazia ou removida.
- Persistido criptografado em `providers.enc.json` usando o mecanismo existente (`AES-256-GCM` + OS Key Vault).
- Nenhum compartilhamento entre usuários/perfis; nenhuma senha de conta SubDL é solicitada ou armazenada.
- `configure()` permite adicionar, substituir e remover a chave, resetando o `ProviderCircuitBreaker` e limpando caches imediatamente.

---

## 9. Estratégia de Download

1. Valida URL contra `SUBDL_DOWNLOAD_ALLOWED_HOSTS` (`dl.subdl.com`) e bloqueia `.rar`, `.7z`, `.exe` etc.
2. Quando `unpack=1` retorna `unpack_files` compatíveis com o conteúdo/episódio, baixa o arquivo individual diretamente (evitando extração ZIP).
3. Caso contrário, baixa o `.zip` via `fetchWithStrictAllowlist` + `readResponseBytesWithLimit` (`5 MB`), extrai em memória com `extractSubtitlesFromZip()`, seleciona de forma estrita e decodifica com `decodeSubtitleBytes()`.

---

## 10. Allowlist e Proteção SSRF

- Hosts permitidos exatos: `api.subdl.com` (busca) e `dl.subdl.com` (download).
- `validateAllowedHttpsUrl()` exige HTTPS, porta padrão 443, ausência de userinfo, rejeição de IPs literais (IPv4/IPv6) e match exato de hostname (subdomínios rejeitados).
- `fetchWithStrictAllowlist()` usa `redirect: 'manual'`, revalida cada hop (máx. 3) e remove `x-api-key`/`authorization`/`api_key` se houver troca de host.

---

## 11. Rate Limit e Cooldown

- Nenhuma cota gratuita (ex.: 2.000 buscas / 50 downloads) é fixada no código.
- Respostas HTTP `429` respeitam `Retry-After` via `ProviderCircuitBreaker` (fallback conservador de 60s); respostas JSON com `status: false` mencionando `quota`/`limit` também acionam cooldown.
- `401`/`403` e erros JSON de chave inválida acionam `AUTH_ERROR` + cooldown de autenticação até reconfiguração.
- Isolamento total: falhas no SubDL nunca afetam OpenSubtitles v1/v3, Subtitle Sync ou `LocalDiscoveryProvider`.

---

## 12. Matching e Seleção

- Prioridade de identificadores: `1) IMDb ID`, `2) TMDB ID`, `3) film_name + year` (extraído do `filename` quando sem IDs).
- Preserva `hearingImpaired`, `fps`, `releaseName`, `season`, `episode` sem inventar `moviehash` (`moviehashMatch: false`).
- Em packs `.zip` multi-arquivo, exige match explícito de `(season, episode)` ou desambiguação por `computeReleaseSimilarity` — nunca escolhe silenciosamente um episódio/arquivo arbitrário.

---

## 13. Testes Executados

- `pnpm typecheck`: **PASS** (0 erros nos 8 pacotes/apps do monorepo).
- `pnpm lint`: **PASS** (0 erros, 0 warnings).
- `apps/stremio-addon/tests/safe-zip-extractor.test.ts`: **3/3 PASS** (cobrindo os 18 cenários de ZIP, ZIP bomb, ratio, >100 entradas, >5 MB, path traversal, caminhos absolutos/Windows, duplicatas, CRC, truncamento, metadados inconsistentes, diretórios, arquivo vazio e extensões não permitidas; confirmado `ZERO_FS_IMPORTS`).
- `apps/stremio-addon/tests/subdl-provider.test.ts`: **6/6 PASS** (URL allowlist, SSRF/redirects, busca IMDb/TMDB/`film_name+year`, `unpack_files`, ZIP pack de temporada, header `x-api-key`, 401/403/429/quota/timeout/conexão, redaction de segredos, isolamento do OpenSubtitles e persistência criptografada BYOK em `providers.enc.json` com restart do servidor).
- `apps/stremio-addon/tests/network-reliability.test.ts`: **20/20 PASS**.

## 14. Resultado da Regressão

- `pnpm test`: **41/42 arquivos PASS — 207 testes PASS, 1 skipped, 2 falhas preexistentes de ambiente** em `apps/stremio-addon/tests/release-readiness.test.ts` (`VaultUnavailableError: linux-secret-service` ausente na VM headless e `start-companion.sh` sem `dist/index.mjs` pré-compilado — idênticas ao baseline da Sprint 30.1). **Zero regressões.**

---

## 15. Limitações Conhecidas

- O parser atual do SubtitleMe (`@subtitleme/subtitle-parser`) suporta entrada `.srt` e `.vtt`; embora `safe-zip-extractor.ts` já extraia e valide `.ass`/`.ssa` com segurança, `SubdlDiscoveryProvider` seleciona `.srt`/`.vtt` até a implementação do parser ASS/SSA (planejado para Sprint 30.4).
- O ambiente Linux headless da VM mantém as 2 falhas preexistentes de ambiente em `release-readiness.test.ts` (ausência de `linux-secret-service` e `dist/index.mjs`).

---

## 16. Riscos Residuais

- Busca na API v1 da SubDL exige `api_key` na query string por limitação do contrato oficial v1 (mitigado por HTTPS obrigatório, allowlist exata `api.subdl.com`, `redirect: 'manual'` e `redactSecrets`).
- Mudanças futuras nos campos `unpack_files` da SubDL são mitigadas pelo fallback automático para o `.zip` via `sub.url`.

---

## 17. Pendências

- Nenhuma pendência bloqueante para a Sprint 30.2.
- Sprint 30.3 (evolução de `release-similarity.ts` e seleção de pares) permanece pendente de aprovação.
