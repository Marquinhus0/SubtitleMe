# SPRINT 32.0 — CURRENT ARCHITECTURE AUDIT (`apps/stremio-addon` & Monorepo)

**Data:** 06/12/2026  
**Modo de Execução:** `STRICT READ-ONLY AUDIT`  
**Classificação:** `AUDIT_COMPLETE`  
**Escopo:** Auditoria completa da arquitetura atual do monorepo `SubtitleMe` e do servidor `apps/stremio-addon` visando evolução para arquitetura Cloud-first.

> **Convenção Epistêmica:** Todas as afirmações técnicas neste documento distinguem explicitamente:
> - **[FATO CONFIRMADO]** — observado diretamente em arquivo, símbolo ou saída de ferramenta nesta sessão.
> - **[INFERÊNCIA ARQUITETURAL]** — consequência técnica derivada dos fatos observados no código.
> - **[RECOMENDAÇÃO TÉCNICA]** — proposta de engenharia fundamentada.
> - **[DECISÃO PENDENTE]** — escolha de produto/infraestrutura sujeita à autorização do proprietário.

---

## 1. Baseline do Repositório e Estado Pré-Auditoria

### 1.1 Estado Git e Alterações Locais Preexistentes **[FATO CONFIRMADO]**
- **Raiz do workspace:** `e:\SubtitleMe\SubtitleMe`
- **Branch atual:** `main`
- **Commit HEAD:** `3008320b2ab07c0a7b5b2c46a5e20c48413157df` (`feat(stremio-addon,parser): complete Sprints 30.0-31.2 reliability, SubDL BYOK, release matching, ASS/SSA parser, and security/memory hardening`)
- **Stash existente:** `stash@{0}: On sprint-29-7-1-security-hardening: sprint-29-7-1 local edits` (preservando alterações locais da branch de submissão CWS v2.0.0 antes do checkout de `main`).
- **`git status --short` (arquivos não rastreados preexistentes, integralmente preservados):**
  - `?? artifacts/chrome-web-store-v2.0.0/`
  - `?? artifacts/chrome-web-store/`
  - `?? docs/CWS_SUBMISSION_EXECUTION_PLAN.md`
  - `?? docs/SPRINT_17_1_GIT_EXECUTION_REPORT.md`
  - `?? docs/SPRINT_20_1_*` até `docs/SPRINT_29_22_*` (relatórios CWS / Chrome Extension)
  - `?? docs/SPRINT_29_5B_LOCAL_CONSOLIDATION.md`

### 1.2 Estrutura do Monorepo e Dependências **[FATO CONFIRMADO]**
Definido em `pnpm-workspace.yaml` (`apps/*`, `packages/*`), com `package.json` raiz (`subtitleme@1.0.0`, `"type": "module"`, `"packageManager": "pnpm@12.21.0"`, `"engines": { "node": ">=22.0.0", "pnpm": ">=10.0.0" }`, TypeScript `~5.9.3`, Vitest `^5.1.1`, Vite `^8.3.8`, ESLint `^10.15.0`). Overrides de segurança em `pnpm-workspace.yaml`: `router>path-to-regexp: 0.1.13` e `external-editor>tmp: 0.2.7`.

| Pacote / App | Versão | Dependências Workspace | Dependências Externas Runtime | Papel |
| --- | --- | --- | --- | --- |
| `packages/shared-types` | `1.0.0` | — | Nenhuma | Tipos compartilhados (`SubtitleFormat`, `SubtitleCue`, `SubtitleTrack`, etc.) |
| `packages/subtitle-parser` | `1.0.0` | `@subtitleme/shared-types` | Nenhuma | Parsing SRT, VTT, ASS, SSA + `detectSubtitleFormat` + `decodeSubtitleBytes` |
| `packages/subtitle-core` | `1.0.0` | `@subtitleme/shared-types` | Nenhuma | `CueIndex`, `TrackManager`, `mergeSubtitleTracks`, `serializeSubtitleCues` |
| `packages/subtitle-sync` | `1.0.0` | `shared-types`, `subtitle-core` | Nenhuma | Sync engine (uso da extensão browser) |
| `packages/subtitle-renderer` | `1.0.0` | `@subtitleme/shared-types` | Nenhuma | Shadow DOM renderer (browser) |
| `packages/subtitle-storage` | `1.0.0` | `@subtitleme/shared-types` | Nenhuma | IndexedDB repository (browser) |
| `apps/stremio-addon` | `1.0.1` | `shared-types`, `subtitle-core`, `subtitle-parser` | `stremio-addon-sdk` (`^1.6.10`) | Servidor HTTP Node.js Stremio Addon + Local Companion |
| `apps/chrome-extension` | `1.0.0` | Todos os 6 packages | `vue`, `pinia` | Extensão Chrome MV3 (independente do servidor Stremio) |
| `apps/landing-page` | `1.0.0` | — | `vue` | Site estático e Política de Privacidade |

**Constatação crítica de dependências nativas [FATO CONFIRMADO]:** Nenhum pacote de runtime de `apps/stremio-addon` ou de seus workspace packages utiliza addons C/C++ nativos (`node-gyp`, N-API, SQLite nativo, etc.). Em runtime standalone, conforme `scripts/package-stremio-addon.mjs`, apenas `dist/index.mjs` e `stremio-addon-sdk` (com seus transitivos JS puros `router`, `cors`, `qs`, etc.) são necessários.

### 1.3 Scripts de Build, Execução e Testes **[FATO CONFIRMADO]**
- **Raiz (`package.json`):** `pnpm build` (`pnpm -r build`), `pnpm typecheck` (`pnpm -r typecheck`), `pnpm lint` (`eslint .`), `pnpm test` (`vitest run` — cobre `tests/unit/**/*.test.ts`, `tests/integration/**/*.test.ts`, `packages/**/*.test.ts`, `apps/stremio-addon/tests/**/*.test.ts` conforme `vitest.config.ts`).
- **Stremio Addon (`apps/stremio-addon/package.json`):**
  - `build`: `tsc --noEmit && vite build` (gera `apps/stremio-addon/dist/index.mjs`, bundle ESM SSR para `target: 'node22'` com aliases inline dos 3 pacotes `packages/*` e `stremio-addon-sdk` + built-ins Node marcados como `external` em `apps/stremio-addon/vite.config.ts`).
  - `start`: `node dist/index.mjs`.
  - `dev`: `vite build && node dist/index.mjs`.
  - `typecheck`: `tsc --noEmit`.
- **Empacotamento standalone (`scripts/package-stremio-addon.mjs`):** gera `subtitleme-stremio-v1.0.1.tar.gz` contendo `dist/index.mjs`, `package.json` sem referências `workspace:*`, `QUICKSTART.md`, `bin/start-companion.*` e `node_modules/stremio-addon-sdk`.
- **CI/CD:** Não existem workflows em `.github/workflows/` no repositório atual **[FATO CONFIRMADO]**.

### 1.4 Documentos e Relatórios Consultados **[FATO CONFIRMADO]**
Foram consultados: `docs/ARCHITECTURE.md`, `docs/STREMIO_ARCHITECTURE.md`, `docs/STREMIO_INTEGRATION.md`, `docs/STREMIO_PERSISTENCE.md`, `docs/STREMIO_PRIVACY.md`, `docs/STREMIO_SECURITY_AUDIT.md`, `docs/STREMIO_GA_READINESS.md`, `apps/stremio-addon/QUICKSTART.md`, além dos relatórios das Sprints 30.0–31.2 (`docs/research/sprint-30/SPRINT_30_0_FINAL_REPORT.md`, `docs/research/sprint-31/SPRINT_31_0_ARCHITECTURE_AUDIT.md`, `SPRINT_31_0_END_TO_END_FLOWS.md`, `SPRINT_31_0_SECURITY_AUDIT.md`, `SPRINT_31_0_FINAL_REPORT.md`, `SPRINT_31_1_HARDENING_REPORT.md`, `SPRINT_31_2_OPERATIONAL_VALIDATION_REPORT.md`).

---

## 2. Anatomia do Servidor `apps/stremio-addon` **[FATO CONFIRMADO]**

```mermaid
flowchart TD
    Entry["src/index.ts (isDirectExecution)"] --> PortCheck["checkPortAvailable(port, '127.0.0.1')"]
    PortCheck --> StartServer["startStremioAddonServer (src/server/server.ts)"]
    StartServer --> Http["http.createServer"]
    Http --> CustomRoutes["handleCustomRoutes (src/server/routes.ts)"]
    CustomRoutes -->|"/companion/*"| CompanionRoutes["companion-routes.ts (Host/Origin/Token/CSRF)"]
    CustomRoutes -->|"/configure ou /"| ConfigurePage["renderConfigurePage (Host check 127.0.0.1/localhost)"]
    CustomRoutes -->|"/health"| Health["JSON { ok, localOnly: true }"]
    CustomRoutes -->|"/generated/:token.(vtt|srt|ass)"| Delivery["SubtitleFileService -> GeneratedSubtitleCache"]
    Http -->|fallback| Cors["applyCorsHeaders (* + PNA)"] --> SdkRouter["stremio-addon-sdk getRouter"]
    SdkRouter -->|"/:config?/manifest.json"| Manifest["createAddonManifest()"]
    SdkRouter -->|"/:config?/subtitles/:type/:id/:extra?.json"| SubHandler["createSubtitlesHandler()"]
    SubHandler --> Orchestrator["SubtitleDiscoveryOrchestrator"]
    Orchestrator --> Local["LocalDiscoveryProvider (CompanionSubtitleStore)"]
    Orchestrator --> ExtSync["SubtitleSyncAddonProvider"]
    Orchestrator --> ExtOSV1["OpenSubtitlesDiscoveryProvider"]
    Orchestrator --> ExtOSV3["StremioOpenSubtitlesV3Provider"]
    Orchestrator --> ExtSubDL["SubdlDiscoveryProvider"]
```

### 2.1 Entry Points e Inicialização
1. **Entry point principal (`apps/stremio-addon/src/index.ts`):**
   - Detecta execução direta via `isDirectExecution(import.meta.url, process.argv[1])` (`src/companion/entrypoint.ts`), usando `realpathSync` e `fileURLToPath` para suportar caminhos Unicode/symlinks.
   - Lê exclusivamente variáveis de ambiente de execução local, valida `PORT` (inteiro `1..65535`, default `'7000'`), executa `checkPortAvailable(port, '127.0.0.1')` e chama `startStremioAddonServer(...)`.
   - Exporta também toda a API programática do pacote (`startStremioAddonServer`, `startCompanionServer`, providers, parsers de segurança, etc.).
2. **Entry point standalone alternativo (`apps/stremio-addon/src/companion/companion-server.ts`):**
   - `startCompanionServer()` sobe apenas as rotas `/companion/*` (sem SDK Stremio, `/configure` ou `/generated/*`), também restrito a `127.0.0.1`.
3. **Launchers (`apps/stremio-addon/bin/`):**
   - `start-companion.sh` (Linux/POSIX), `start-companion.cmd` (Windows CMD) e `start-companion.ps1` (PowerShell): validam Node.js `>= 22`, compilam `dist/index.mjs` se ausente em monorepo e executam `node dist/index.mjs` em primeiro plano.

### 2.2 Encerramento e Graceful Shutdown
- `attachGracefulShutdown()` (`src/companion/companion-lifecycle.ts:64-97`) registra handlers em `SIGINT` e `SIGTERM`.
- Ao receber sinal:
  1. Limpa `GeneratedSubtitleCache` em memória (`running.fileService.getCache().clear()`).
  2. Chama `running.close()`, que executa `persistence.dispose()` (zerando a chave mestra em memória `cachedKey.fill(0)`) e `server.close()`.
- **Lacuna operacional observada [FATO CONFIRMADO]:** `server.close()` fecha novos sockets, mas conexões HTTP keep-alive ociosas abertas por proxies/browsers podem retardar o encerramento em containers até o timeout de `SIGKILL`, pois `server.closeIdleConnections()` (disponível no Node 22+) ainda não é chamado. Além disso, `onShutdownComplete` não força `process.exit(0)` caso algum handle externo permaneça aberto, confiando na drenagem natural do event loop.

### 2.3 Inventário Completo de Rotas HTTP

#### A. Rotas do Protocolo Stremio (`stremio-addon-sdk` via `getRouter`, `src/server/server.ts:237-243`)
Recebem `applyCorsHeaders(res)` (`Access-Control-Allow-Origin: *`, `Access-Control-Allow-Methods: GET, HEAD, OPTIONS`, `Access-Control-Allow-Headers: *`, `Access-Control-Allow-Private-Network: true`):
- `GET /manifest.json` e `GET /:config/manifest.json`: retorna o manifesto `com.subtitleme.addon` (`v1.0.1`, `resources: ['subtitles']`, `types: ['movie', 'series']`, `behaviorHints.configurable: true`). Quando `:config` está presente, `stremio-addon-sdk/src/getRouter.js` remove `configurable` e `configurationRequired` do clone do manifesto.
- `GET /subtitles/:type/:id/:extra?.json` e `GET /:config/subtitles/:type/:id/:extra?.json`: aciona `createSubtitlesHandler()`.

#### B. Rotas Customizadas (`src/server/routes.ts`)
- `OPTIONS *`: responde `204` com headers CORS + PNA (nota: `/companion/*` é interceptado **antes** na linha 41 e aplica política CORS própria sem wildcard `*`).
- `GET /health`: responde `200` com `{ ok: true, service: 'subtitleme-stremio-addon', status: 'healthy', localOnly: true }` e headers CORS `*` + PNA. Não valida dependências externas, DB ou uso de memória.
- `GET /` e `GET /configure`: exige `context.companion.auth.validateHostHeader(req)` (rejeita qualquer `Host` fora de `127.0.0.1:<port>` ou `localhost:<port>` com HTTP `403`!). Injeta `sessionToken` em `<meta name="subtitleme-token" content="...">` e renderiza HTML do Studio (`renderConfigurePage`) com `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`.
- `GET|HEAD /generated/:token.(vtt|srt|ass)`: valida `token` (`^[a-f0-9]{32,64}$`), lê de `SubtitleFileService` (`GeneratedSubtitleCache`) e responde com `Content-Type` apropriado (`text/vtt`, `application/x-subrip`, `text/x-ssa`) e `Cache-Control: private, no-store`.

#### C. Rotas do Local Companion (`src/companion/companion-routes.ts`)
Todas aplicam `validateHostHeader` (mesmo `/companion/health` e `OPTIONS`), CORS restrito a `http://127.0.0.1:<port>` e `http://localhost:<port>` (nunca `*`), validação de `Origin`, `X-SubtitleMe-Token` (256-bit) e `X-SubtitleMe-CSRF: 1` em mutações:
- `GET /companion/health` (sem token, mas com check estrito de `Host`).
- `POST /companion/session/revoke`: revoga e rotaciona o token global da sessão.
- `GET|POST /companion/settings`: lê/salva `RuntimeSettingsStore` (`settings.enc.json` quando persistência ativa).
- `GET|POST /companion/opensubtitles`: lê status booleano (`enabled`, `hasApiKey`, `hasUrl`, `diagnostics` sem expor segredos) e atualiza em runtime `SubtitleSyncAddonProvider`, `OpenSubtitlesDiscoveryProvider`, `StremioOpenSubtitlesV3Provider` e `SubdlDiscoveryProvider`, chamando `onSaveProviders()` (`providers.enc.json`). *(Observação confirmada em código: `configure-page.ts` ainda não possui inputs de UI para `subdlEnabled`/`subdlApiKey`, embora a API backend já os suporte).*
- `POST /companion/opensubtitles/test`: executa `probeManifest()` (SubtitleSync) e `probeConnection()` (OS v1) e reporta estado do OS v3 *(SubDL não possui probe nessa rota ainda)*.
- `GET /companion/storage` e `POST /companion/storage/consent`: inspeciona cota/contadores e liga/desliga `CompanionPersistence`.
- `GET|POST|DELETE /companion/subtitles` e `DELETE /companion/subtitles/:id`: lista, envia, remove ou limpa legendas locais `.srt/.vtt/.ass/.ssa` em `CompanionSubtitleStore`.
- `POST /companion/preview`: gera preview bilíngue de até 25 cues a partir de legendas no `CompanionSubtitleStore`.
- `POST /companion/install-url`: valida config e retorna `httpManifestUrl` + `stremioDeepLink` (`stremio://...`).

### 2.4 Dependências de Filesystem, Variáveis de Ambiente e Sessão **[FATO CONFIRMADO]**

#### Filesystem
- Diretório padrão: `join(homedir(), '.subtitleme', 'stremio-companion')` ou `process.env.SUBTITLEME_DATA_DIR`.
- Arquivos quando `SUBTITLEME_PERSISTENCE=1`: `settings.enc.json`, `providers.enc.json`, `index.json`, `<uuid>.(srt|vtt|ass|ssa)`.
- Defesa: `0o700` dir, `0o600` files, `O_NOFOLLOW`, `assertPathInsideDir`, `writeFileAtomic` (`.tmp.*` + `renameSync`).
- Quando `SUBTITLEME_PERSISTENCE` não é `'1'`: **nenhum acesso a disco** ocorre em runtime.

#### Variáveis de Ambiente (`src/index.ts:307-344`)
- `PORT` (default `7000`)
- `SUBTITLEME_PERSISTENCE` (`'1'` habilita disco)
- `SUBTITLEME_DATA_DIR` (opcional)
- `OPENSUBTITLES_ENABLED` (`'1'` habilita OS v1 se houver chave)
- `OPENSUBTITLES_API_KEY` (opcional)
- `OPENSUBTITLES_BEARER_TOKEN` (opcional)
- `OPENSUBTITLES_V3_ENABLED` (default habilitado, `'0'` desabilita)
- `SUBTITLE_SYNC_URL` (opcional)
- **Ausentes hoje [FATO CONFIRMADO]:** Não há variáveis para `HOST`/`BIND_ADDR`, `PUBLIC_BASE_URL`, `SUBDL_ENABLED`/`SUBDL_API_KEY`, nem configuração de proxy reverso (`TRUST_PROXY`).

#### Sessão e Estado em Memória
Todo estado de runtime vive no processo Node.js único:
1. `CompanionAuth`: **1 único** `sessionToken` global por servidor (`DEFAULT_SESSION_TTL_MS = 12h`).
2. `RuntimeSettingsStore`: **1 único** `raw: Record<string, string>` global que sobrescreve `args.config` da URL (`{ ...baseConfig, ...liveSettings }` em `subtitles-handler.ts:96`).
3. Instâncias únicas dos 4 providers externos (com credenciais, `BoundedTtlCache`, `BoundedByteTtlCache`, `DeadUrlCache`, `ProviderCircuitBreaker` e `SingleflightGroup`).
4. `CompanionSubtitleStore`: mapa em memória (`byId`, `byContentAndLang`) limitado a `100` faixas.
5. `GeneratedSubtitleCache`: cache em memória (TTL 15 min, 200 entradas, 20 MB), com `sessionScope` fixo em `'default'` nas chamadas de `subtitles-handler.ts`!

### 2.5 Serviços Externos Consumidos **[FATO CONFIRMADO]**
Todos via `fetch` nativo do Node.js (`>= 22`), protegido por `fetchWithTimeout` (8.000 ms), `readDecodedSubtitleResponse` (teto 5 MB no stream) e `fetchWithStrictAllowlist` (SSRF strict allowlist):
1. **Stremio OpenSubtitles v3:** `https://opensubtitles-v3.strem.io` + nós `subs1.strem.io` .. `subs9.strem.io` (habilitado por padrão em `index.ts`).
2. **OpenSubtitles REST API v1:** `https://api.opensubtitles.com/api/v1` / `vip-api.opensubtitles.com` + hosts de download listados em `OPENSUBTITLES_DOWNLOAD_ALLOWED_HOSTS` (opt-in BYOK).
3. **SubDL API v1:** `https://api.subdl.com/api/v1` + `https://dl.subdl.com` (opt-in BYOK, extração ZIP em memória via `safe-zip-extractor.ts`).
4. **Subtitle Sync:** host HTTPS exato da `manifestUrl` informada pelo usuário (opt-in).

---

## 3. Respostas às 7 Perguntas da Auditoria do Servidor Stremio Addon

### 1. O Addon pode executar em um container Linux sem alterações arquiteturais profundas?
- **[FATO CONFIRMADO]:** Parcialmente sim para o núcleo de protocolo Stremio, mas **não sem ajustes de rede/configuração para exposição atrás de proxy reverso**:
  - Pontos já prontos: zero dependências nativas C/C++, Node.js `>= 22`, bundle único `dist/index.mjs`, graceful shutdown em `SIGINT`/`SIGTERM`, caches limitados em memória e funcionamento completo sem disco quando persistência está desativada.
  - Bloqueios exatos no código atual para rodar em container atrás de Caddy/proxy:
    1. `assertLoopbackHost()` (`companion-config.ts:19`, chamado por `server.ts:85`) **lança exceção** para qualquer host diferente de `'127.0.0.1'` (incluindo `0.0.0.0`), impedindo outro container (Caddy) de alcançar o servidor via rede bridge do Docker (a menos que se use `network_mode: host`, o que reduz isolamento).
    2. `index.ts:324` fixa `checkPortAvailable(port, '127.0.0.1')` e **não repassa `baseUrl`** para `startStremioAddonServer()`, fazendo `SubtitleFileService` gerar URLs `/generated/:token.*` com prefixo `http://127.0.0.1:<port>` em vez de `https://<domínio>`.
    3. `routes.ts:72` bloqueia `/configure` e `/` com HTTP `403` sempre que o header `Host` não for `127.0.0.1:<port>` ou `localhost:<port>`.
    4. `LinuxSecretServiceVault` (`os-key-vault.ts:288`) falha fechado (`VaultUnavailableError`) em container Linux headless se `SUBTITLEME_PERSISTENCE=1` for ativado.
- **[INFERÊNCIA ARQUITETURAL]:** As alterações para modo container/cloud são localizadas e limpas (separação de modo `cloud` vs `companion`, `BIND_HOST`, `PUBLIC_BASE_URL` e troca do `KeyVault`), sem exigir reescrita do parser, matcher, merger, auto-sync ou providers.

### 2. Quais rotas precisam ser públicas?
- **[RECOMENDAÇÃO TÉCNICA]** baseada nos contratos do protocolo Stremio observados em `stremio-addon-sdk/src/getRouter.js` e `src/server/routes.ts`:
  - **Obrigatórias para o player Stremio operar:**
    - `GET /manifest.json` e `GET /:config/manifest.json` *(ou no modelo multiusuário alvo: `GET /u/:profileToken/manifest.json`)*
    - `GET /subtitles/:type/:id/:extra?.json` e `GET /:config/subtitles/:type/:id/:extra?.json` *(ou `GET /u/:profileToken/subtitles/:type/:id/:extra?.json`)*
    - `GET|HEAD /generated/:token.(vtt|srt|ass)` (acessado pelo player de vídeo do Stremio via URL opaca de 192 bits gerada no handler)
    - `OPTIONS` correspondente com headers CORS `*` (e PNA se aplicável).
  - **Pública para infraestrutura / opcional para usuário:**
    - `GET /health` (idealmente restringir detalhes internos e manter `/ready` interno à rede Docker ou sem expor dados sensíveis).
    - `GET /configure` (pública somente se protegida por autenticação de dono na Fase 1, ou login de usuário na Fase 2; **não** deve expor token de sessão administrativo sem login em ambiente público!).

### 3. Quais rotas precisam de autenticação?
- **[FATO CONFIRMADO]:** Hoje, `/companion/settings`, `/companion/opensubtitles`, `/companion/opensubtitles/test`, `/companion/storage`, `/companion/storage/consent`, `/companion/subtitles*`, `/companion/preview`, `/companion/install-url` e `/companion/session/revoke` exigem `X-SubtitleMe-Token` (obtido no HTML de `/configure`), `Host` loopback, `Origin` loopback e `X-SubtitleMe-CSRF: 1` em mutações. Porém, `/configure` entrega o `sessionToken` para qualquer cliente que alcance o servidor com `Host: 127.0.0.1`/`localhost` — o que funciona **exclusivamente** porque o binding é `127.0.0.1` na máquina do próprio usuário.
- **[RECOMENDAÇÃO TÉCNICA]:** Em ambiente remoto (VPS):
  - `/configure` (ou futuro Studio Web) **e** todas as APIs de configuração de preferências, provedores/chaves BYOK, criação/revogação de perfil Stremio e upload opcional **devem exigir autenticação real** (ex.: sessão autenticada por usuário / Basic Auth ou SSO/Zero-Trust no Caddy na Fase 1 pessoal; sessão HTTP-only + conta de usuário na Fase 2 pública).
  - `/companion/*` administrativo **não deve** ser exposto publicamente na internet no modelo atual; deve ser substituído por endpoints Cloud autenticados (`/api/v1/...`) para configurações/chaves, mantendo `/companion/*` apenas no binário/processo opcional local.

### 4. Quais recursos dependem de acesso à máquina local?
- **[FATO CONFIRMADO]:**
  1. `WindowsCredentialVault` (`powershell.exe` + `advapi32.dll`), `LinuxSecretServiceVault` (`secret-tool` + D-Bus/GNOME Keyring) e `MacOsKeychainVault` (`/usr/bin/security`) em `src/security/os-key-vault.ts`.
  2. Leitura/escrita local em `~/.subtitleme/stremio-companion` (`CompanionPersistence`), incluindo migração de arquivos legados do usuário.
  3. Detecção e proteção loopback (`127.0.0.1` / `localhost` em `assertLoopbackHost`, `checkPortAvailable`, `CompanionAuth`).
  4. Launchers de desktop (`start-companion.cmd`, `start-companion.ps1`, `start-companion.sh`).
  5. Eventual integração com um addon `Subtitle Sync` rodando no `localhost` do usuário (`subtitle-sync-provider.ts:68` aceita URL `http://127.0.0.1` / `localhost`, embora `extractAllowedHttpsHost` rejeite HTTP no download estrito).
- **[FATO CONFIRMADO]:** Os provedores externos (`OpenSubtitles v3`, `OpenSubtitles v1`, `SubDL BYOK`, `SubtitleSync` HTTPS), `parseSubtitle`, `auto-sync`, `mergeSubtitleTracks`, `convertVttToAss`, `pair-quality` e `GeneratedSubtitleCache` **não dependem de nenhum recurso da máquina do usuário**.

### 5. O servidor suporta múltiplas instâncias?
- **[FATO CONFIRMADO]:** **Não.**
- Evidências diretas no código:
  1. `GeneratedSubtitleCache` (`generated-subtitle-cache.ts`): uma request `GET /subtitles/...` gera uma URL `/generated/<token>.vtt` armazenada **apenas na RAM daquela instância**. Se outra réplica receber `GET /generated/<token>.vtt`, responderá `404`.
  2. `RuntimeSettingsStore`, `CompanionSubtitleStore`, `CompanionAuth` (`sessionToken`), `BoundedTtlCache`, `BoundedByteTtlCache`, `DeadUrlCache` e `ProviderCircuitBreaker` são todos armazenados em `Map`s/campos em memória do processo único.
  3. `CompanionPersistence` mantém um índice `entriesById` e contador `usedBytes` em RAM + arquivo `index.json` sem lock distribuído — duas instâncias compartilhando o mesmo volume corromperiam ou sobrescreveriam `index.json`.
- **[INFERÊNCIA ARQUITETURAL]:** Para a Fase 1 (uso pessoal em VPS única), **1 instância persistente** é suficiente e adequada ao orçamento de memória (~60 MiB de caches). Para escala horizontal futura (Fase 2+), será necessário store compartilhado (Redis para tokens `/generated` ou URLs assinadas + PostgreSQL para estado persistente).

### 6. Existem estado ou sessões armazenados somente em memória?
- **[FATO CONFIRMADO]:** **Sim — quase todo o estado operacional ativo:**
  - `CompanionAuth.sessionToken` e `expiresAt` (memória apenas; perdido a cada restart).
  - `GeneratedSubtitleCache` (tokens `.vtt`/`.srt`/`.ass` gerados para o Stremio — até 200 entradas / 20 MB / TTL 15 min; zerado no shutdown).
  - `RuntimeSettingsStore.raw` (quando `SUBTITLEME_PERSISTENCE` está desligado — que é o padrão).
  - `CompanionSubtitleStore` (`byId`, `sampleLinesById`, `byContentAndLang`) quando persistência local está desligada.
  - Credenciais em runtime dos providers (`OpenSubtitlesDiscoveryProvider.apiKey`, `SubdlDiscoveryProvider.apiKey`, `SubtitleSyncAddonProvider.manifestUrl`) quando persistência está desligada.
  - Caches efêmeros dos providers (`searchCache`, `downloadCache`, `deadUrlCache`, `circuitBreaker`, `singleflight`).
  - Chave mestra em cache (`PersistenceKeyManager.cachedKey`, zerada no `dispose()`).

### 7. Quais pontos impediriam uma implantação em VPS hoje?
Lista objetiva verificada no código **[FATO CONFIRMADO]**:
1. **Binding fixo em `127.0.0.1`:** `assertLoopbackHost()` recusa `0.0.0.0`, bloqueando comunicação entre containers Docker (ex.: Caddy → Node).
2. **`Host` header restrito a loopback em `/configure`, `/` e `/companion/*`:** requisições para `https://addon.subtitleme.com/configure` retornariam `403`.
3. **`baseUrl` não configurável via env em `src/index.ts`:** URLs `/generated/:token.*` e links de instalação apontariam para `http://127.0.0.1:7000` em vez de `https://addon.subtitleme.com`.
4. **Incompatibilidade do `OS Key Vault` em container Linux headless:** `SUBTITLEME_PERSISTENCE=1` falha com `VaultUnavailableError` (sem `secret-tool`/D-Bus) — impedindo salvar configurações e chaves BYOK entre restarts do container.
5. **Modelo de autenticação inexistente para acesso remoto:** `/configure` entrega o token administrativo (`meta[name="subtitleme-token"]`) para qualquer visitante que chegue à rota se a proteção de `Host` for relaxada — risco crítico de exposição de chaves/configurações se publicado sem autenticação real.
6. **Estado singleton global (`liveSettings` + providers únicos):** qualquer alteração em `/configure` muda globalmente as preferências de todos os clientes Stremio conectados; não há separação por perfil/usuário.
7. **Lacunas pontuais de UI/persistência identificadas na auditoria:**
   - `configure-page.ts:408,413` usa `.replace(/^http:\/\//i, 'stremio://')` (não converte `https://` na renderização inicial SSR; somente o JS `generateInstallUrls` via `configure-model.ts` converte `https?://`).
   - `configure-page.ts` não exibe campos para SubDL BYOK (`subdlEnabled`/`subdlApiKey`), embora o backend já os suporte.
   - `companion-persistence.ts:39` (`INTERNAL_FILE_RE = /^[a-f0-9-]{36}\.(srt|vtt)$/`) rejeita na recuperação/exclusão arquivos `.ass`/`.ssa` persistidos.
