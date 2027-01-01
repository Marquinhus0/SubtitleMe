# SPRINT 32.0 — COMPANION DEPENDENCY & CLOUD PORTABILITY AUDIT

**Data:** 06/12/2026  
**Modo de Execução:** `STRICT READ-ONLY AUDIT`  
**Escopo:** Auditoria detalhada do Local Companion (`apps/stremio-addon/bin/*`, `src/companion/*`, `src/discovery/local-discovery-provider.ts`, `src/sources/local-file-subtitle-source.ts`, `src/configure/*`) e viabilidade de operação do Addon Stremio 100% Cloud sem Companion.

---

## 1. Inspeção dos Componentes do Companion **[FATO CONFIRMADO]**

### 1.1 Launchers e Entrypoint
- **`apps/stremio-addon/bin/start-companion.sh`** (Linux/POSIX): verifica Node.js `>= 22`, compila `dist/index.mjs` via `pnpm` caso esteja no monorepo e executa `exec node dist/index.mjs` em primeiro plano com `PORT=${PORT:-7000}`.
- **`apps/stremio-addon/bin/start-companion.cmd`** (Windows CMD) e **`start-companion.ps1`** (Windows PowerShell): validam Node.js `>= 22`, respeitam `ExecutionPolicy=Restricted` via `.cmd` e iniciam `node dist/index.mjs` em primeiro plano.
- **Conclusão sobre launchers [FATO CONFIRMADO]:** São scripts exclusivos para execução local na máquina do usuário final; em container Docker Linux, o entrypoint correto é diretamente `node dist/index.mjs` (sem `pnpm` nem detecção de monorepo em runtime).

### 1.2 Companion Server e Protocolo HTTP
- **`src/companion/companion-server.ts` (`startCompanionServer`):** Sobe um servidor HTTP isolado exclusivamente com `handleCompanionRoutes` em `127.0.0.1` (não é usado pelo `src/index.ts`, que chama `startStremioAddonServer()` — existe para uso programático/testes).
- **`src/server/server.ts` (`startStremioAddonServer`):** Acopla no mesmo processo HTTP:
  1. O servidor do protocolo Stremio (`stremio-addon-sdk` + `/generated/:token.*` + `/health`).
  2. O Companion (`/configure`, `/companion/*`, `CompanionSubtitleStore`, `CompanionPersistence`, `CompanionAuth`).
- **`src/server/routes.ts` (`handleCustomRoutes`):** Note que `companion?: CompanionRoutesDeps` já é **opcional** na interface `CustomRoutesContext` (`routes.ts:10`)! Se `context.companion` não for fornecido, `/companion/*` e `/configure` simplesmente não são tratados ali (passam adiante).

### 1.3 Upload Local, Descoberta Local e Persistência Local
- **Upload local (`POST /companion/subtitles`):** Recebe JSON `{ contentId, language, filename, content }` (até 5 MB de legenda / 7 MB JSON), valida via `validateCompanionUpload` (`companion-validation.ts`) contra binários/HTML/path-traversal, valida estrutura via `detectSubtitleFormat` + `parseSubtitle` (`.srt`, `.vtt`, `.ass`, `.ssa`) e armazena em `CompanionSubtitleStore` (teto de 100 faixas).
- **Descoberta local (`LocalDiscoveryProvider`, `src/discovery/local-discovery-provider.ts`):** Consulta `CompanionSubtitleStore.findByContentAndLanguage(...)` e verifica `doesContentIdentityMatch(...)`. Se a store estiver vazia (ex.: nenhum arquivo local enviado), retorna `[]` instantaneamente em memória sem erro.
- **Integração com o Addon (`src/server/server.ts:93-123`):** `LocalDiscoveryProvider` é o primeiro provider na lista do `SubtitleDiscoveryOrchestrator`, seguido pelos 4 providers externos (`SubtitleSyncAddonProvider`, `OpenSubtitlesDiscoveryProvider`, `StremioOpenSubtitlesV3Provider`, `SubdlDiscoveryProvider`). Se não houver faixas locais, o orquestrador resolve normalmente via provedores externos!
- **Bug de persistência local observado (`companion-persistence.ts:39`):** `INTERNAL_FILE_RE = /^[a-f0-9-]{36}\.(srt|vtt)$/` ainda não inclui `ass|ssa`, fazendo uploads `.ass`/`.ssa` persistidos serem ignorados na recuperação após restart e não removidos por `safeDeleteFile()`.

---

## 2. Matriz de Classificação para Arquitetura Cloud-First

Classificações adotadas conforme especificado:
- `CLOUD_NATIVE`: funciona remotamente em container Linux sem acesso à máquina do usuário.
- `LOCAL_ONLY`: exige recursos da máquina local do usuário (SO, keyring local, filesystem local ou loopback).
- `OPTIONAL_COMPANION`: funciona com o Companion opcional, mas não exige sua presença para o Addon operar na nuvem.
- `NEEDS_REDESIGN`: funcionalidade atual acoplada a premissas locais (`127.0.0.1`, estado singleton, OS Key Vault) que precisa de adaptação arquitetural para ambiente Cloud.

| Funcionalidade / Módulo | Localização Atual | Classificação | Análise Técnica e Justificativa |
| --- | --- | --- | --- |
| **Manifesto e Roteamento SDK Stremio** | `src/addon/manifest.ts`, `stremio-addon-sdk` | `CLOUD_NATIVE` | Padrão HTTP stateless (com `/:config` ou futuro `/:profileToken`) com CORS `*` exigido pelo Stremio. |
| **Handler de Legendas (`createSubtitlesHandler`)** | `src/addon/subtitles-handler.ts` | `NEEDS_REDESIGN` | Pipeline de merge/sync é cloud-native, mas lê `RuntimeSettingsStore` global (`liveSettings`) sobrescrevendo `args.config` (`linha 95-96`). Precisa isolamento por perfil/usuário. |
| **Discovery Orchestrator & Matcher & Pair Quality** | `src/discovery/discovery-orchestrator.ts`, `subtitle-matcher.ts`, `release-similarity.ts`, `pair-quality.ts` | `CLOUD_NATIVE` | Lógica pura de ranqueamento, co-release e qualidade, zero dependência de SO/filesystem. |
| **OpenSubtitles v3 Provider** | `src/discovery/stremio-opensubtitles-v3-provider.ts` | `CLOUD_NATIVE` | HTTPS puro com `fetchWithStrictAllowlist`, cache limitado, dead-URL cache e circuit breaker. |
| **OpenSubtitles REST v1 Provider (BYOK)** | `src/discovery/opensubtitles-discovery-provider.ts` | `NEEDS_REDESIGN` *(credenciais)* / `CLOUD_NATIVE` *(motor)* | O cliente HTTP e caching funcionam na nuvem, mas hoje a instância é singleton com 1 `apiKey` e 1 `ProviderCircuitBreaker` global em RAM. |
| **SubDL BYOK Provider + Safe ZIP Extractor** | `src/discovery/subdl-discovery-provider.ts`, `src/network/safe-zip-extractor.ts` | `NEEDS_REDESIGN` *(credenciais)* / `CLOUD_NATIVE` *(motor)* | ZIP extraído 100% em memória (`Uint8Array`) sem disco; precisa isolamento de `apiKey` e circuit breaker por usuário/perfil + UI em `/configure`. |
| **Subtitle Sync Provider** | `src/discovery/subtitle-sync-provider.ts` | `NEEDS_REDESIGN` *(credenciais/URL)* | Motor HTTPS é cloud-native; instância singleton guarda 1 `manifestUrl` global. Nota: URL `http://127.0.0.1` não funcionaria a partir da nuvem. |
| **Parser (SRT/VTT/ASS/SSA) + Auto-Sync + Merger** | `packages/subtitle-parser`, `packages/subtitle-core`, `src/delivery/auto-sync.ts` | `CLOUD_NATIVE` | TypeScript puro, determinístico, sem DOM, sem filesystem e com teto de 5 MB. |
| **Delivery Service & Opaque Token Cache** | `src/delivery/subtitle-file-service.ts`, `generated-subtitle-cache.ts` | `NEEDS_REDESIGN` *(multi-instância / baseUrl)* | Funciona em VPS única se `PUBLIC_BASE_URL` for injetado; `sessionScope` está fixo em `'default'` e cache em RAM impede múltiplas réplicas sem store compartilhado. |
| **HTTP Server & Custom Routes (`server.ts`, `routes.ts`)** | `src/server/server.ts`, `src/server/routes.ts` | `NEEDS_REDESIGN` | `assertLoopbackHost` bloqueia `0.0.0.0`, `/configure` bloqueia `Host` público e `/health` retorna `localOnly: true`. |
| **Studio Web UI (`/configure`)** | `src/configure/configure-page.ts`, `configure-model.ts` | `NEEDS_REDESIGN` | HTML/JS acoplado a token global sem login, banners dizendo "100% Local", `https://` não convertido em `stremio://` na SSR inicial (`linhas 408,413`) e sem campos SubDL. |
| **Auth do Companion (`CompanionAuth`)** | `src/companion/companion-auth.ts` | `LOCAL_ONLY` *(no modelo atual)* / `NEEDS_REDESIGN` *(para Cloud)* | Proteção DNS rebinding (`Host: 127.0.0.1/localhost`) + token único em RAM são específicos para daemon loopback; na nuvem exige sessão de usuário real. |
| **Upload & Preview de Legenda Local (`/companion/subtitles`, `/preview`)** | `src/companion/companion-routes.ts`, `companion-store.ts`, `companion-validation.ts` | `OPTIONAL_COMPANION` | Para ler arquivos da máquina sem subir ao servidor nuvem, roda no Companion local. Também pode existir opcionalmente como upload temporário autenticado na nuvem se desejado. |
| **Descoberta Local (`LocalDiscoveryProvider`)** | `src/discovery/local-discovery-provider.ts` | `OPTIONAL_COMPANION` | Só é necessária quando o usuário tem arquivos `.srt`/`.vtt`/`.ass`/`.ssa` locais associados a um `contentId`. Ausência dela não afeta provedores externos. |
| **Persistência Criptografada Local + OS Key Vault** | `src/companion/companion-persistence.ts`, `src/security/os-key-vault.ts`, `key-manager.ts` | `LOCAL_ONLY` | Usa Win32 `advapi32.dll`, Linux `secret-tool` (D-Bus) e macOS `/usr/bin/security` + `~/.subtitleme/stremio-companion`. Na nuvem é substituída por DB/Storage + KMS/Secret Manager. |
| **Launchers Desktop (`start-companion.*`)** | `apps/stremio-addon/bin/start-companion.*` | `LOCAL_ONLY` | Scripts para terminal do usuário (Windows/Linux); não usados no servidor cloud. |
| **Graceful Shutdown (`attachGracefulShutdown`)** | `src/companion/companion-lifecycle.ts` | `CLOUD_NATIVE` *(com ajuste menor)* | Já trata `SIGINT`/`SIGTERM`; recomenda-se adicionar `closeIdleConnections()` e `checkPortAvailable` configurável por host. |

---

## 3. O Addon Pode Funcionar Completamente Sem o Companion?

**Resposta: SIM — [FATO CONFIRMADO] e [INFERÊNCIA ARQUITETURAL].**

1. **[FATO CONFIRMADO]** No código atual (`apps/stremio-addon/src/server/server.ts:116-123`), `LocalDiscoveryProvider` é apenas um dos cinco providers registrados no `SubtitleDiscoveryOrchestrator`. Quando nenhuma legenda local foi enviada ao `CompanionSubtitleStore`, `LocalDiscoveryProvider.discover()` retorna `[]`, e os provedores externos (`SubtitleSyncAddonProvider`, `OpenSubtitlesDiscoveryProvider`, `StremioOpenSubtitlesV3Provider`, `SubdlDiscoveryProvider`) atendem integralmente às requisições do Stremio.
2. **[FATO CONFIRMADO]** O `SubtitleFileService`, o `auto-sync.ts`, o `pair-quality.ts`, o `@subtitleme/subtitle-parser` e o `@subtitleme/subtitle-core` operam inteiramente sobre objetos `RawSubtitleAsset` em memória — sendo indiferentes à origem (`'local'` ou `'external'`).
3. **[FATO CONFIRMADO]** Em `src/server/routes.ts:10,41,67`, a dependência `companion?: CompanionRoutesDeps` já é opcional. Se o servidor Cloud subir sem endpoints de upload local `/companion/subtitles*`, o Stremio continua recebendo `/manifest.json`, `/subtitles/...` e `/generated/:token.*` normalmente.
4. **[INFERÊNCIA ARQUITETURAL]** No uso cotidiano em nuvem (VPS), o usuário abre o Stremio Desktop, Stremio Web ou futuramente Stremio TV/Android apontando para `https://addon.subtitleme.com/.../manifest.json` e obtém legendas bilíngues sincronizadas de OpenSubtitles v3 / OpenSubtitles v1 / SubDL / Subtitle Sync **sem precisar ligar ou iniciar nenhum processo local no computador pessoal**.

---

## 4. Comunicação Atual entre Servidor Remoto e Localhost

**[FATO CONFIRMADO]:**
- Hoje **não existe nenhuma comunicação entre servidor remoto e `127.0.0.1`**, pois todo o servidor executa localmente.
- Os únicos pontos onde `127.0.0.1` / `localhost` aparecem em provedores externos são:
  - `subtitle-sync-provider.ts:68-69`: `normalizeAddonBaseUrl` aceita `http://127.0.0.1` ou `http://localhost` se o usuário digitar um manifest local no campo Subtitle Sync; porém, ao fazer o download da legenda, `fetchWithStrictAllowlist` (`url-security.ts:41`) **bloqueia qualquer URL que não seja `https:` ou que seja IP literal** (`INSECURE_PROTOCOL` / `IP_LITERAL_FORBIDDEN`).
  - `configure-page.ts:1011`: permite detectar `http://127.0.0.1.../manifest.json` na UI do campo Subtitle Sync.

### Princípio Arquitetural para Companion Opcional (Sprint 32.4)
- **[RECOMENDAÇÃO TÉCNICA]** **Nunca** permitir que o servidor Cloud tente conectar em `127.0.0.1` ou em portas da máquina do usuário, e **nunca** recomendar exposição de portas locais (port forwarding / ngrok / túnel público permanente) à internet.
- Em vez disso, o Companion local opcional deve permanecer **estritamente em `127.0.0.1` na máquina do usuário**, podendo coexistir de duas formas limpas (a detalhar na arquitetura alvo):
  1. **Modelo Dual Addon no Stremio (zero acoplamento):** o Addon Cloud atende todas as legendas de provedores externos em qualquer dispositivo; quando o usuário quiser usar um `.srt`/`.ass` do próprio disco, executa o Companion local (`127.0.0.1:7000`) instalado como segundo addon local no Stremio Desktop.
  2. **Modelo Upload Temporário Autenticado para a Nuvem (opcional):** se o usuário quiser enviar um arquivo `.srt`/`.ass` local via browser no Studio Web (`https://addon.subtitleme.com/configure`) sem rodar nenhum daemon local, o próprio navegador faz upload HTTPS autenticado para a sessão do usuário na VPS (armazenamento temporário com TTL/cota). *[DECISÃO PENDENTE do proprietário para Sprint 32.4].*
