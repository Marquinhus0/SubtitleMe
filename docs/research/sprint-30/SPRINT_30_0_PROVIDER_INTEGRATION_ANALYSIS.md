# SPRINT 30.0 — ANÁLISE DE INTEGRAÇÃO DE PROVEDORES, FORMATOS E RISCOS DE SEGURANÇA

**Projeto:** SubtitleMe  
**Escopo:** Fases D1 (Wyzie), D2 (SubDL), D5 (Formatos/ZIP) e Fase E (Riscos, Segurança e Licenciamento)

---

## 1. D1 — ANÁLISE DO WYZIE PROVIDER

### Evidência verificada no código do RosettaSubs (`src/providers/wyzie.ts`)
- Base URL: `https://sub.wyzie.ru/search` (configurável via `WYZIE_API_URL`).
- **Realidade da autenticação (divergente do README)**:
  - `src/providers/wyzie.ts:157-163` verifica `process.env.WYZIE_API_KEY?.trim()`.
  - Sem `WYZIE_API_KEY` (ou após qualquer resposta `401`/`403`, que ativa `wyzieKeyMissingOrRejected = true`), o RosettaSubs **não chama o Wyzie** — cai imediatamente em `searchStremioOsV3()` (`https://opensubtitles-v3.strem.io`).
- **Parâmetros enviados**: `id` (IMDb `tt...`), `key` (API key), e para séries `season` + `episode`. Não envia `videoHash` nem `filename`.
- **Metadados retornados (`WyzieSubItem`)**: `id`, `url`, `format`, `encoding`, `isHearingImpaired`, `language`, `media`, `release`. Não retorna `moviehash_match`, `download_count` nem `feature_details` estruturados de temporada/episódio.

### Avaliação segundo critérios técnicos e de risco

| Critério | Avaliação |
|---|---|
| **Viabilidade técnica** | Alta do ponto de vista HTTP (JSON simples), porém condicionada a API key própria. |
| **Contrato de integração** | Adaptável a `SubtitleDiscoveryProvider`, mas sem garantia de versionamento formal de API. |
| **Identificação de conteúdo** | Apenas IMDb (`tt\d+`) + `season`/`episode`. Não suporta `videoHash` nem `tmdb`/`kitsu`. |
| **Disponibilidade de idiomas** | Depende das fontes agregadas por trás do proxy Wyzie (frequentemente sobrepostas ao próprio OpenSubtitles/SubDL). |
| **Qualidade e precisão** | Inferiores ao OpenSubtitles v1/v3: `hashMatch` é sempre `false` (`wyzie.ts:246`), sem `download_count`, sem validação explícita de episódio na resposta. |
| **Limites de uso e ToS** | Serviço mantido pela comunidade, sem SLA comercial, sem documentação formal de licenciamento para redistribuição/uso comercial e sujeito a mudanças unilaterais (como a recente introdução de `WYZIE_API_KEY`). |
| **Valor incremental para o SubtitleMe** | **Baixo**. O fallback principal do Wyzie no RosettaSubs (`opensubtitles-v3.strem.io`) **já está implementado** no SubtitleMe (`StremioOpenSubtitlesV3Provider`). |

### Recomendação D1
**NÃO priorizar (descartar ou adiar indefinidamente).** Adicionar Wyzie hoje introduz dependência de terceiro não-oficial sem SLA e com exigência de API key, entregando ganho marginal frente a `OpenSubtitles v3 + OpenSubtitles v1 + SubDL + Subtitle Sync`.

---

## 2. D2 — ANÁLISE DO SUBDL PROVIDER

### Evidência verificada no código do RosettaSubs (`src/providers/subdl.ts`, `src/providers/fetcher.ts`)
- **Search API**: `GET https://api.subdl.com/api/v1/subtitles`
  - Query params: `api_key`, `imdb_id` (`tt...`), `type` (`tv` | `movie`), `subs_per_page` (`30`), `languages` (códigos SubDL, ex.: `EN`, `BR_PT`, `PT`, `ES`, `ZH`, `ZH_BG`), e para séries `season_number`, `episode_number`.
- **Download**: `https://dl.subdl.com/<path>` (query string removida antes do GET em `fetcher.ts:181-182`).
- **Formatos entregues**: majoritariamente `.zip` (muitas vezes packs de temporada inteira contendo múltiplos episódios) e ocasionalmente `.rar` (que devem ser descartados) ou `.srt`.
- **Metadados retornados (`SubdlSubtitleItem`)**: `release_name`, `name`, `lang`/`language`, `url`, `hi` (hearing impaired), `season`, `episode`, `episode_from`, `episode_end`, `full_season`.

### Avaliação segundo critérios técnicos e de risco

| Critério | Avaliação |
|---|---|
| **Viabilidade técnica** | **Alta**, desde que acompanhada de um extrator `.zip` seguro (pré-requisito obrigatório). |
| **Contrato de integração** | Encaixa diretamente em `SubtitleDiscoveryProvider` (`SubdlDiscoveryProvider`), estritamente **opt-in / BYOK** (chave do usuário criptografada em `providers.enc.json`, seguindo o mesmo modelo do `OpenSubtitlesDiscoveryProvider`). |
| **Identificação de conteúdo** | IMDb (`tt\d+`) + `type` + `season_number`/`episode_number`. Requer validação pós-busca de `episode` / `SxxExx` porque SubDL pode retornar packs `full_season` ou episódios vizinhos. |
| **Disponibilidade de idiomas** | Excelente cobertura em `BR_PT`, `EN`, `ES`, `FR`, `AR`, `ZH` e outros — ótima complementaridade quando OpenSubtitles não tem ou está com cota esgotada. |
| **Qualidade e precisão** | Boa para releases de cena/WEB-DL (`release_name` rico), porém **não suporta `moviehash`**. Packs `.zip` exigem seleção estrita do arquivo do episódio correto. |
| **Limites de uso** | Requer `api_key` (plano gratuito ou pago). `dl.subdl.com` impõe limite de ~300 downloads/dia por IP (evidenciado em `providers/index.ts:247` e `fetcher.ts:210-226`). **Vantagem estrutural do SubtitleMe**: como o addon roda localmente em `127.0.0.1` na máquina do usuário, cada usuário consome sua própria cota/IP — ao contrário de servidores centralizados como o RosettaSubs! |
| **Dependências externas** | Apenas `node:zlib` (nativo do Node.js) para extração ZIP segura — **zero dependências npm externas obrigatórias**. |
| **Riscos de disponibilidade e manutenção** | API oficial documentada (`api.subdl.com/api/v1`), porém sujeita a rate limits (`429`) e indisponibilidade temporária; exige cooldown e fallback limpo. |

### Contrato proposto para futura implementação independente (P1)
- Nome do provedor: `subdl-api-v1` (`origin: 'external'`, `enabled: false` por padrão).
- Credenciais: `apiKey` fornecida pelo usuário via `/configure`, persistida exclusivamente em `providers.enc.json` (AES-256-GCM + OS Key Vault), **nunca** incluída em URLs de entrega, logs ou `candidateId`.
- Regras de segurança na URL de download: permitir somente `https://dl.subdl.com/...` (allowlist de host + HTTPS obrigatório).
- Regras de precisão para séries: rejeitar candidatos cuja `episode` ou `SxxExx` divirja do episódio pedido (exceto `full_season: true` ou intervalo `episode_from..episode_end` contendo o episódio, caso em que a seleção estrita do arquivo ocorre dentro do `.zip`).

### Recomendação D2
**RECOMENDADO (Prioridade P1)**, estritamente opt-in (BYOK), condicionado à implementação prévia de um extrator `.zip` endurecido (ver D5).

---

## 3. D5 — FORMATOS ADICIONAIS E EXTRAÇÃO DE ARQUIVOS (ASS/SSA, MicroDVD, ZIP)

### Estado atual do SubtitleMe
- **Entrada (`@subtitleme/subtitle-parser`)**: apenas `srt` e `vtt` (`SUPPORTED_SUBTITLE_FORMATS = ['srt', 'vtt']`).
- **Saída (`subtitle-file-service.ts`)**: `vtt`, `srt` (`convertVttToSrt`) e `ass` (`convertVttToAss`).
- **Encoding**: `decodeSubtitleBytes()` existe em `packages/subtitle-parser/src/encoding.ts`, mas não é utilizado nos downloads HTTP externos do Stremio addon.

### Utilidade de cada formato adicional

1. **ZIP (`.zip`) — Utilidade: ALTA (pré-requisito para SubDL)**
   - Necessário para consumir legendas do SubDL (e útil futuramente para importação local no Companion).
   - **Controles de segurança obrigatórios (inexistentes no RosettaSubs)**:
     - **Cap de download**: abortar download se `Content-Length` ou bytes lidos excederem `MAX_ZIP_BYTES` (ex.: `2 MB` para arquivos compactados de legenda).
     - **Proteção contra ZIP Bomb**: usar `zlib.inflateRawSync(rawData, { maxOutputLength: MAX_EXTRACTED_SUBTITLE_BYTES })` (ex.: `5 MB`, igual a `MAX_SOURCE_SUBTITLE_BYTES`) + verificar razão de compressão (ex.: rejeitar se `uncompressed / compressed > 100` quando `uncompressed > 512 KB`).
     - **Limite de entradas**: inspecionar no máximo `MAX_ZIP_ENTRIES` (ex.: `100` arquivos no Central Directory) para evitar DoS por milhares de entradas minúsculas.
     - **Path Traversal / Zip Slip**: nunca gravar arquivos em disco (extração 100% em memória) e sanitizar/validar `filename` rejeitando `..`, bytes nulos `\0` e entradas `__MACOSX/`.
     - **Seleção determinística de episódio**: em packs multi-arquivo, exigir match explícito de `SxxExx` / `SxExx` para séries; se não houver match inequívoco, retornar `null` (nunca arriscar legenda de outro episódio!).
     - **Compatibilidade com o pipeline**: após extração em memória, passar o `Uint8Array` por `decodeSubtitleBytes()` e então pelo parser normal.

2. **ASS/SSA (`.ass`, `.ssa`) na entrada — Utilidade: MÉDIA-ALTA**
   - Muito comum em animes e em packs do SubDL/Companion.
   - Conversão de entrada (independente): ler seção `[Events]`, mapear colunas via `Format:`, converter timestamps `H:MM:SS.cc` para milissegundos inteiros, limpar tags de override `{...}` (preservando `\N` -> `\n` e `\h` -> espaço), ignorar linhas de desenho vetorial (`{\p1}...`) e gerar `SubtitleCue[]` normalizados.
   - Compatibilidade total com `mergeSubtitleTracks` e `auto-sync.ts`.

3. **MicroDVD (`.sub`) na entrada — Utilidade: BAIXA**
   - Formato legado baseado em frames (`{startFrame}{endFrame}Text`).
   - **Risco de precisão**: como o arquivo frequentemente não traz o FPS real do vídeo (e o Stremio não informa FPS no `extra`), assumir `23.976` fixo como faz o RosettaSubs (`subtitleConverter.ts:409`) pode introduzir drift em vídeos `25fps` ou `29.97fps` (embora o `auto-sync.ts` do SubtitleMe consiga compensar parcialmente se a outra trilha for confiável).
   - Recomendado apenas como P3 opcional (com detecção da primeira linha `{1}{1}25.000` de FPS quando presente).

---

## 4. FASE E — MATRIZ DE RISCOS, SEGURANÇA E LICENCIAMENTO

| Categoria | Risco Identificado | Impacto | Mitigação Obrigatória no SubtitleMe |
|---|---|---|---|
| **Licenciamento / IP (RosettaSubs)** | Repositório `mwatney-mars/rosettasubs` declara `"license": "MIT"` em `package.json:24`, mas **não contém arquivo `LICENSE`**. | Risco jurídico se código fosse copiado. | **Zero cópia de código.** Implementar todos os conceitos de forma 100% autoral e independente no SubtitleMe. |
| **Termos de Uso (APIs de terceiros)** | Endpoints públicos (`sub.wyzie.ru`, `opensubtitles-v3.strem.io`, `api.subdl.com`) possuem restrições de uso comercial e cotas. | Bloqueio de IP/chave ou violação de ToS. | Manter modelo **opt-in / BYOK** para OpenSubtitles v1 e SubDL; não embutir chaves compartilhadas no repositório; descartar Wyzie; nunca usar scraping ou contorno de autenticação. |
| **SSRF / Open Proxy** | RosettaSubs aceita URL arbitrária em `/sub/:token` (token base64url não assinado). | Acesso a rede interna/metadata em servidores. | **Manter arquitetura atual do SubtitleMe**: o addon nunca expõe endpoint de proxy de URL arbitrária; downloads ocorrem server-side apenas de URLs HTTPS validadas por provedores registrados e com allowlist de host (ex.: `dl.subdl.com`, `api.opensubtitles.com`). |
| **Exposição de Credenciais** | RosettaSubs serializa `osKey` e `aiApiKey` em texto claro dentro de tokens de URL (`ProxyTokenPayload`, `DualTokenPayload`). | Vazamento de chaves em logs, histórico ou proxies. | **Manter padrão SubtitleMe**: credenciais residem apenas em memória ou em `providers.enc.json` (AES-256-GCM + OS Key Vault); URLs entregues ao Stremio usam apenas tokens opacos aleatórios de 192 bits. |
| **Privacidade / Metadados** | Consultas externas enviam `imdbId`, `season`, `episode`, `videoHash` e (opcionalmente) `filename` para provedores externos. | Exposição de histórico de reprodução a terceiros. | Manter provedores externos opt-in; não enviar `filename` em query strings quando o provedor não exige (ex.: SubDL e OpenSubtitles v1 não precisam de `filename` na query — o scoring de release é feito localmente!). |
| **Rate Limits e Indisponibilidade** | OpenSubtitles v1 (`429` diário/burst) e SubDL (`300/dia` por IP em `dl.subdl.com`). | Latência alta, falhas em cascata ou banimento temporário. | Implementar circuit breaker / cooldown em memória respeitando `Retry-After`, cache de busca TTL curto, singleflight e `deadUrlCache`. |
| **Memória / DoS (Conteúdo Baixado & ZIP)** | Downloads sem cap de stream ou ZIP bombs podem exaurir RAM do processo Node local. | Crash (OOM) do Companion/Addon. | Enforce de limite de bytes durante a leitura do response body (`<= 5 MB` texto, `<= 2 MB` ZIP), `maxOutputLength` no `zlib.inflateRawSync`, limite de entradas ZIP e razão máxima de compressão. |
| **Injeção de Markup em Legendas** | Legendas externas podem conter tags HTML/ASS malformadas ou abusivas. | Renderização quebrada ou artefatos visuais no Stremio. | `@subtitleme/subtitle-parser` já normaliza e sanitiza markup (`normalizeSubtitleText`), e `vttTextToAss` remove `{}` e tags desconhecidas. Manter essa sanitização em qualquer novo parser (`ass`, `sub`). |
