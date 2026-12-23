# SPRINT 32.1 — CLOUD INFRASTRUCTURE FOUNDATION REPORT

**Data:** 06/12/2026  
**Classificação:** **`IMPLEMENTATION_COMPLETE`** *(com registro explícito `NOT_EXECUTED — DOCKER_UNAVAILABLE` para o build de imagem Docker neste host Windows e restrições planejadas até a Sprint 32.2/32.3)*  
**Status de Produção:** **NÃO PRONTO PARA PRODUÇÃO PÚBLICA** — infraestrutura localmente validada e segura, pronta para receber persistência/KMS/multiusuário (Sprint 32.2) e deployment/validação Docker real em VPS (Sprint 32.3).

---

## 1. Estado Inicial do Workspace

- **Branch:** `main`
- **Commit HEAD:** `3008320b2ab07c0a7b5b2c46a5e20c48413157df` (`feat(stremio-addon,parser): complete Sprints 30.0-31.2 reliability, SubDL BYOK, release matching, ASS/SSA parser, and security/memory hardening`)
- **Stash preexistente preservado:** `stash@{0}: On sprint-29-7-1-security-hardening: sprint-29-7-1 local edits`
- **Arquivos não rastreados preexistentes preservados:** `artifacts/chrome-web-store-v2.0.0/`, `artifacts/chrome-web-store/`, `docs/CWS_SUBMISSION_EXECUTION_PLAN.md`, `docs/SPRINT_17_1_*` até `docs/SPRINT_29_22_*`, `docs/research/sprint-32/SPRINT_32_0_*.md`.
- **Docker CLI no ambiente:** ausente (`docker` e `C:\Program Files\Docker\Docker\resources\bin\docker.exe` não encontrados).
- **Extensão Chrome (`apps/chrome-extension/`) e launchers (`apps/stremio-addon/bin/start-companion.*`):** preservados com `0` alterações.

---

## 2. Arquitetura Docker Criada

- **`.dockerignore`:** exclui `.git`, `node_modules`, `dist`, `artifacts`, `docs`, `tests`, `tools`, `.env*` (exceto `.env.example`), `deploy/secrets/*` (exceto `README.md`), e fontes da extensão Chrome e landing page, preservando todos os `package.json` de workspace para manter `pnpm install --frozen-lockfile` determinístico.
- **`Dockerfile` (multi-stage build em `node:22-slim`):**
  1. **Estágio `builder`:** habilita `corepack`, instala dependências com `pnpm install --frozen-lockfile --ignore-scripts`, compila `@subtitleme/stremio-addon` (`tsc --noEmit && vite build`), monta `/app/standalone` com `dist/index.mjs` + `package.json` standalone sem `workspace:*` + `npm install --omit=dev --no-audit --no-fund --ignore-scripts` (apenas `stremio-addon-sdk` e overrides de segurança).
  2. **Estágio `runner`:** `node:22-slim`, `NODE_ENV=production`, `SERVER_MODE=cloud`, `BIND_HOST=0.0.0.0`, `PORT=7000`, arquivos com `--chown=node:node`, execução sob usuário não-root `USER node`, `HEALTHCHECK` nativo via `fetch('http://127.0.0.1:7000/ready')` (sem instalar `curl`), e zero ferramentas de dev/build ou segredos na imagem.
- **`docker-compose.yml`:**
  - Serviços: `addon` e `caddy` (**sem PostgreSQL**, reservado para a Sprint 32.2).
  - Hardening do container `addon`: `read_only: true`, `tmpfs` `/tmp:rw,noexec,nosuid,size=16m`, `cap_drop: [ALL]`, `security_opt: [no-new-privileges:true]`, `stop_grace_period: 15s`, `restart: unless-stopped`, `mem_limit: 512m`, `mem_reservation: 128m`, `cpus: 1.0`, `logging` (`json-file`, `10m × 5`), apenas `expose: ["7000"]` na rede `internal` (zero portas Node publicadas no host `0.0.0.0`).
  - `caddy` (`caddy:2-alpine`) aguarda `addon` `service_healthy`, expõe `80`/`443`, persiste `caddy_data` e `caddy_config` e conecta `edge` + `internal`.

---

## 3. Configuração de Execução Cloud e Local (`SERVER_MODE`)

Implementado em `apps/stremio-addon/src/config/server-runtime.ts`, `src/server/server.ts` e `src/index.ts`:
- **`SERVER_MODE=companion` (padrão explícito):**
  - Mantém integralmente o comportamento local-first: bind exclusivo em `127.0.0.1`, `LocalDiscoveryProvider` ativo, `/configure` e `/companion/*` autenticados por Host/Origin loopback + `X-SubtitleMe-Token` + `X-SubtitleMe-CSRF`, persistência opt-in via OS Key Vault e `/health` com `localOnly: true`.
- **`SERVER_MODE=cloud`:**
  - Exige `PUBLIC_BASE_URL` válida (HTTPS obrigatória em produção), inicializa **sem** `LocalDiscoveryProvider`, bloqueia rotas locais do Companion, exige border auth para `/configure`/config, e suporta graceful shutdown fechando sockets keep-alive ociosos (`server.closeIdleConnections?.()`) no `close()` e `SIGTERM`/`SIGINT`.

---

## 4. Correção do Bind (`assertLoopbackHost()` vs `resolveBindHost()`)

- `assertLoopbackHost()` em `apps/stremio-addon/src/companion/companion-config.ts` foi mantida **intacta** (sempre recusa `0.0.0.0`, `::` e IPs de LAN para garantir que o modo Companion nunca enfraqueça).
- Criado `resolveBindHost(mode, requestedHost)` em `apps/stremio-addon/src/config/server-runtime.ts`:
  - Em `mode === 'companion'`: delega para `assertLoopbackHost(requestedHost)` (somente `127.0.0.1`).
  - Em `mode === 'cloud'`: usa `'0.0.0.0'` por padrão (ou `BIND_HOST` / `HOST` explícito não vazio).
- Atualizado `checkPortAvailable(port, host, mode)` em `companion-lifecycle.ts` para respeitar o `mode` mantendo `'companion'` como padrão.

---

## 5. Correção de `PUBLIC_BASE_URL` e URLs Geradas

- Criado `validatePublicBaseUrl(rawUrl, options)` em `server-runtime.ts`:
  - Rejeita ausência de URL, credenciais userinfo, query strings e fragmentos.
  - Exige protocolo `https:` por padrão e **incondicionalmente** quando `NODE_ENV=production`.
  - Permite `http://127.0.0.1` / `http://localhost` apenas fora de produção quando `allowInsecureLocalPublicUrl: true` (`ALLOW_INSECURE_LOCAL_PUBLIC_URL=1`).
- Em `server.ts`, quando `mode === 'cloud'`, `resolvedBaseUrl` e `SubtitleFileService` utilizam exclusivamente o `publicBaseUrl` validado (nunca `req.headers.host` nem `http://0.0.0.0:<port>`).
- Em `configure-page.ts`, corrigidas as linhas de deep link inicial (`https?://` → `stremio://`, alinhado com `configure-model.ts`).
- Validados em teste tanto URLs absolutas (`https://addon.example.com/generated/<token>.vtt`) quanto o contrato relativo (`SubtitleFileService({ baseUrl: '' })` → `/generated/<token>.vtt`).

---

## 6. Proteção das Rotas Administrativas e Separação de Rotas

Separação implementada em `apps/stremio-addon/src/server/routes.ts` e `apps/stremio-addon/src/companion/companion-routes.ts`:
1. **Rotas públicas do Stremio (sem Basic Auth / sem border secret, com CORS `*`):**
   - `/manifest.json`, `/:config/manifest.json`, `/subtitles/:type/:id/:extra?.json`, `/:config/subtitles/:type/:id/:extra?.json`, `/generated/:token.(vtt|srt|ass)`, `GET /health`.
2. **Readiness interno (`/ready`):**
   - Sem CORS `*`, bloqueado na borda pública do Caddy (`404`), usado pelo `HEALTHCHECK` interno do container.
3. **Rotas administrativas / configuração (`/`, `/configure`, `/companion/settings`, `/companion/opensubtitles`, `/companion/opensubtitles/test`, `/companion/install-url`, `/companion/session/revoke`):**
   - **Fail-closed em modo `cloud`:** se `CLOUD_ADMIN_BORDER_SECRET` (`>= 16` bytes) não estiver configurado, retornam `403` imediatamente **sem gerar nem expor `sessionToken`**.
   - Quando `CLOUD_ADMIN_BORDER_SECRET` está configurado: `authorizeCloudAdminBorderRequest()` exige `Host === publicHost`, `Origin` (se presente) `=== publicOrigin`, e `X-SubtitleMe-Border-Auth` válido via `timingSafeEqual`, além de `X-SubtitleMe-Token` e `X-SubtitleMe-CSRF: 1` nas APIs.
4. **Rotas locais do Companion (`/companion/health`, `/companion/subtitles*`, `/companion/preview`, `/companion/storage*`):**
   - Desabilitadas incondicionalmente (`404`) em `mode === 'cloud'`, mesmo quando a requisição contém `X-SubtitleMe-Border-Auth`.

---

## 7. Configuração Caddy (`deploy/caddy/Caddyfile`)

- Domínio parametrizado (`{$ADDON_DOMAIN:addon.example.com}`, sem DNS ou certificado real nesta sprint).
- Remove `X-SubtitleMe-Border-Auth` de todas as requisições de entrada externas (`request_header -X-SubtitleMe-Border-Auth`).
- Bloqueia `/ready` e todas as rotas locais do Companion na borda (`respond "Not found" 404`).
- Protege **exclusivamente** `@admin` (`/`, `/configure` e endpoints de configuração) com `basic_auth` (`{$CADDY_ADMIN_USER:admin}` + `{$CADDY_ADMIN_PASSWORD_HASH}`) e injeta `X-SubtitleMe-Border-Auth` lido de `{file./run/secrets/cloud_admin_border_secret}`.
- Encaminha `@stremio_public` diretamente para `addon:7000` sem desafios Basic Auth e sem `X-SubtitleMe-Border-Auth`.
- Aplica `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer` e `-Server`.

---

## 8. Tratamento de Segredos e Dependência Remanescente do Key Vault

- Criado `apps/stremio-addon/src/security/mounted-secrets.ts` (`readMountedSecretFile`, `resolveSecretFromFileOrEnv`), validando arquivo regular com `O_NOFOLLOW` e limite de `64 KB`.
- `src/index.ts` agora resolve `*_FILE` e `/run/secrets/*` para `cloud_admin_border_secret`, `opensubtitles_api_key`, `opensubtitles_bearer_token`, `subdl_api_key` e `subtitle_sync_url`, sem gravar segredos em imagem ou logs.
- **Dependência explícita de Key Vault no modo cloud (documentada e fail-closed):**
  - `CompanionPersistence` + `createOsKeyVault()` continuam intactos no modo `companion` (Windows Credential Manager, `secret-tool`, Keychain), nunca usando `InMemoryKeyVault` em produção.
  - Em `mode === 'cloud'`, `SUBTITLEME_PERSISTENCE=1` falha explicitamente na inicialização (`index.ts`) porque containers Linux headless não possuem D-Bus / `org.freedesktop.secrets`. Persistência estruturada cloud (PostgreSQL + Envelope Encryption) entra na **Sprint 32.2**.

---

## 9. Independência do Companion, Estado Global e Correção ASS/SSA

- Em `mode === 'cloud'`, `server.ts` não registra `LocalDiscoveryProvider`; a descoberta opera exclusivamente com os provedores externos (`SubtitleSyncAddonProvider`, `OpenSubtitlesDiscoveryProvider`, `StremioOpenSubtitlesV3Provider`, `SubdlDiscoveryProvider`).
- **Correção cirúrgica ASS/SSA (`companion-persistence.ts:39`):** atualizado `INTERNAL_FILE_RE` para `/^[a-f0-9-]{36}\.(srt|vtt|ass|ssa)$/`, permitindo recuperação após restart e remoção de faixas `.ass`/`.ssa` persistidas no Companion local.
- **Investigação de Estado e Concorrência (Fase 1 privada vs Sprint 32.2):**
  - *Podem permanecer compartilhados no processo nesta implantação privada (e na camada pública keyless em multiusuário):* `StremioOpenSubtitlesV3Provider` (keyless público) e seus caches limitados (`BoundedTtlCache`, `BoundedByteTtlCache`, `DeadUrlCache`), além da instância única de `GeneratedSubtitleCache` (com `Cache-Control: private, no-store`).
  - *Precisam de isolamento por perfil/usuário na Sprint 32.2:* `RuntimeSettingsStore` (`liveSettings` que hoje sobrescreve `args.config` globalmente em `subtitles-handler.ts:95-96`), `OpenSubtitlesDiscoveryProvider`, `SubdlDiscoveryProvider`, `SubtitleSyncAddonProvider` (credenciais BYOK + `ProviderCircuitBreaker`), `CompanionAuth.sessionToken` e `sessionScope` (hoje `'default'` em `SubtitleFileService`).

---

## 10. Testes Executados (Após Edição Final)

| Verificação | Comando / Escopo | Resultado |
| --- | --- | --- |
| **Build Stremio Addon** | `tsc --noEmit && vite build` (`apps/stremio-addon`) | **PASS** — `dist/index.mjs` (`411.44 kB`, gzip `102.09 kB`) |
| **Typecheck Monorepo** | `tsc --noEmit` (addon + 6 `packages/*`) e `vue-tsc --noEmit` (`chrome-extension`, `landing-page`) | **PASS** — `0` erros |
| **Lint Código-Fonte** | `eslint apps packages tests scripts` | **PASS** — `0` erros, `0` avisos |
| **Lint Raiz (`eslint .`)** | `eslint .` | **FAIL em artefatos pré-existentes** — `1045` erros exclusivamente nos arquivos compilados não rastreados em `artifacts/chrome-web-store-v2.0.0/rc-package/` (`eslint.config.mjs` preservado sem alteração) |
| **Suíte Completa Vitest** | `vitest run` (monorepo completo) | **PASS** — **46/46 arquivos**, **245 passed \| 1 skipped (246)** em `5.95s` *(o 1 teste ignorado é o launcher Linux `start-companion.sh` em `release-readiness.test.ts` via `it.skipIf(process.platform === 'win32')`)* |
| **Novos Testes Sprint 32.1** | `apps/stremio-addon/tests/cloud-infrastructure.test.ts` | **PASS (9/9)** — bind `0.0.0.0` cloud vs bloqueio `0.0.0.0` local, validação `PUBLIC_BASE_URL` HTTPS/relativo/spoof, proteção fail-closed `/configure` & `/companion/*`, acesso público Stremio sem Basic Auth, inicialização sem Companion, zero vazamento de `sessionToken`/secrets, `/health` & `/ready`, graceful shutdown com socket keep-alive, boot direto de `dist/index.mjs` e invariantes estáticas `Dockerfile`/`docker-compose.yml`/`Caddyfile` |
| **Regressão ASS/SSA** | `apps/stremio-addon/tests/persistence.test.ts` | **PASS (5/5)** — persistência, recuperação pós-restart e exclusão em disco para `.ass` e `.ssa` |

---

## 11. Resultado do Build Docker

- **`NOT_EXECUTED — DOCKER_UNAVAILABLE`**
- O comando `docker` / `docker compose` não está instalado neste host Windows (`CommandNotFoundException`). Nenhuma simulação foi feita; a validação real de `docker build` e `docker compose up` deverá ser executada em ambiente com Docker Engine / Linux na próxima etapa disponível.

---

## 12. Limitações Remanescentes

1. **Sem persistência durável em modo cloud:** reiniciar o container descarta settings/credenciais não montadas em `/run/secrets` e `GeneratedSubtitleCache` (planejado para PostgreSQL + Envelope Encryption na **Sprint 32.2**).
2. **Sem autenticação multiusuário definitiva:** acesso administrativo depende da proteção na borda Caddy (`basic_auth` + `X-SubtitleMe-Border-Auth`), sendo adequado apenas para a fase privada pessoal.
3. **Sem validação real de container/TLS em VPS:** `Dockerfile`, `docker-compose.yml` e `Caddyfile` foram validados estaticamente e por testes no processo Node.js local; execução real de containers e smoke tests HTTPS ficam pendentes para ambiente com Docker / **Sprint 32.3**.
4. **UI `/configure` ainda sem campos SubDL BYOK:** o backend e bootstrap via `/run/secrets/subdl_api_key` já suportam SubDL, porém os controles visuais em `configure-page.ts` permanecem pendentes (podendo ser incluídos na Sprint 32.2).

---

## 13. Arquivos Criados e Modificados

### Criados
- `.dockerignore`
- `Dockerfile`
- `docker-compose.yml`
- `.env.example`
- `deploy/caddy/Caddyfile`
- `deploy/secrets/README.md`
- `apps/stremio-addon/src/config/server-runtime.ts`
- `apps/stremio-addon/src/security/mounted-secrets.ts`
- `apps/stremio-addon/tests/cloud-infrastructure.test.ts`
- `docs/research/sprint-32/SPRINT_32_1_CLOUD_INFRASTRUCTURE_REPORT.md`

### Modificados
- `.gitignore` *(ignora `deploy/secrets/*` preservando `README.md`)*
- `apps/stremio-addon/src/companion/companion-auth.ts`
- `apps/stremio-addon/src/companion/companion-lifecycle.ts`
- `apps/stremio-addon/src/companion/companion-persistence.ts`
- `apps/stremio-addon/src/companion/companion-routes.ts`
- `apps/stremio-addon/src/configure/configure-page.ts`
- `apps/stremio-addon/src/index.ts`
- `apps/stremio-addon/src/server/routes.ts`
- `apps/stremio-addon/src/server/server.ts`
- `apps/stremio-addon/tests/persistence.test.ts`

---

## 14. Estado Final do Git

- **Branch:** `main` @ `3008320b2ab07c0a7b5b2c46a5e20c48413157df`
- **Operações Git de escrita executadas:** nenhuma (`0` commits, `0` pushes, `0` merges/rebases/tags).
- **Alterações locais anteriores:** `stash@{0}` e arquivos não rastreados em `artifacts/` e `docs/` integralmente preservados.

**Aguardando sua revisão e autorização expressa antes de iniciar a Sprint 32.2.**
