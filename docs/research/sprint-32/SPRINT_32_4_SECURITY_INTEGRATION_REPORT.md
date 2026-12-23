# SubtitleMe — Sprint 32.4: Security Integration, Authorization & Isolation Report

**Data:** 06/12/2026  
**Branch / Commit Base:** `main` @ `3008320b2ab07c0a7b5b2c46a5e20c48413157df`  
**Host de Execução:** Windows 11 (`Microsoft Windows NT 10.0.26300.0`), Node.js `v24.19.0`  
**Status na Camada Aplicação / HTTP / Windows Companion:** **PASS** *(264 passed | 3 skipped no Vitest)*  
**Status contra PostgreSQL 17 Real:** **NOT_EXECUTED** *(bloqueado localmente pela ausência de PostgreSQL 17/Docker)*

---

## 1. Auditoria Crítica de Autorização (`X-SubtitleMe-Profile-Id`) — Achados e Correções

Durante a auditoria exigida na Seção 5 desta sprint, identificamos **três lacunas reais de autorização** no tratamento de identificadores de perfil em modo `cloud`:

| # | Achado Identificado na Auditoria | Risco | Correção Implementada | Arquivo(s) |
|---|---|---|---|---|
| 1 | `routes.ts` emitia sessões escopadas em `/configure` e `/` com literal `{ userId: 'cloud-owner' }` em vez do UUID real persistido em `users` | Incompatibilidade futura multiusuário e impossibilidade de validar posse estrita `user_id` no banco | Passou a vincular `{ userId: ownerId }` usando `cloudProfileService.getCachedOwnerId()` após `initializeOwner()` | [routes.ts](file:///e:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/server/routes.ts) |
| 2 | `CloudProfileService.resolveOwnerActiveProfile()` fazia **fallback silencioso para `defaultProfile`** quando `requestedProfileId` (`X-SubtitleMe-Profile-Id`, query ou body) era desconhecido ou pertencia a outro usuário | Tampering do header retornava `200 OK` operando no perfil default em vez de falhar fechado (`403`), mascarando ataques e violações de escopo | Adicionado `resolveProfileForSession()` (e atualizado `resolveOwnerActiveProfile()`), validando status `active` do usuário no banco, respeitando `sessionPinnedProfileId` e retornando **403 fail-closed** quando `requestedProfileId` não pertence ao usuário autenticado | [cloud-profile-service.ts](file:///e:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/cloud/cloud-profile-service.ts#L228-L304) |
| 3 | `companion-routes.ts` não aplicava `authResult.sessionSubject` (`userId` e `profileId` opcional) nas rotas de perfil, configurações e providers, nem rejeitava conflitos entre `:id` da URL e `X-SubtitleMe-Profile-Id` | Sessão com escopo pinado ou usuário não-owner poderia tentar acessar perfis ou contornar escopo por URL/header/query | Criado `resolveAuthenticatedCloudProfile()`, exigida correspondência estrita `sessionUserId` + posse no DB em todas as rotas `/companion/profiles*`, `/companion/settings`, `/companion/opensubtitles*` e `/companion/install-url`, e rejeição `403` em conflito `:id` vs header | [companion-routes.ts](file:///e:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/companion/companion-routes.ts#L89-L110) |

---

## 2. Testes de Manipulação de Autorização, Logs e Isolamento Executados

Criada a nova suíte [sprint32-4-authorization-and-audit.test.ts](file:///e:/SubtitleMe/SubtitleMe/apps/stremio-addon/tests/sprint32-4-authorization-and-audit.test.ts#L1-L544) (`3 tests | 3 passed`):

| Caso Testado | Resultado Observado | Status |
|---|---|---|
| Spoofing de `X-SubtitleMe-Profile-Id` apontando para perfil de outro usuário (`User Alpha` -> `Beta`) em `GET/POST /companion/settings`, `POST /companion/opensubtitles/test`, `POST /companion/install-url` | Todas as chamadas rejeitadas com **`403`**, sem mutar nenhum dos dois perfis | **PASS** |
| Spoofing via query string `?profileId=<Beta>` e JSON body `{ profileId: <Beta> }` e via path `/companion/profiles/<Beta>/*` (`GET`, `POST rotate`, `DELETE`) | Rejeição **`403`** em todas as rotas | **PASS** |
| UUID inexistente em `X-SubtitleMe-Profile-Id` (`00000000-0000-4000-8000-000000000000`) | Rejeição **`403`** com **zero fallback silencioso** para perfil default | **PASS** |
| Conflito entre parâmetro de rota `/companion/profiles/<alpha2>/tokens` e `X-SubtitleMe-Profile-Id: <alpha1>` | Rejeição **`403`** | **PASS** |
| Sessão com escopo pinado (`{ userId: alpha, profileId: alpha1 }`) tentando ler `alpha2` ou criar perfil | Bloqueada com **`403`**; acesso ao próprio `alpha1` retorna **`200`** | **PASS** |
| Rota pública `/u/:profileToken/*` recebendo header `X-SubtitleMe-Profile-Id` e query `?profileId=` forjados para outro usuário | Header/query ignorados; o token determina exclusivamente o perfil (`SubtitleMe (Beta Default)`) | **PASS** |
| Revogação imediata de token de perfil (`revokeProfileTokenForUser`) e de sessão (`auth.revokeScopedSession`) | Ambos rejeitados imediatamente com **`401`**, sem afetar outros usuários | **PASS** |
| Preservação de diagnóstico operacional na redação (`redactSensitiveData`) | Mantém `HTTP GET`, `/subtitles/movie/tt0133093.json`, `SQLSTATE 57014 ECONNREFUSED` e host/db `postgres:5432/subtitleme`; remove `st_...`, senha PG e `api_key=...` | **PASS** |

---

## 3. Isolamento Multi-Usuário (2 Usuários × 2 Perfis)

| Suíte | Escopo Executado | Status (`in-memory-pg`) | Status (`PostgreSQL 17 Real`) |
|---|---|---|---|
| [cloud-profile-isolation.test.ts](file:///e:/SubtitleMe/SubtitleMe/apps/stremio-addon/tests/cloud-profile-isolation.test.ts) (`3/3`) | Separação de configurações, credenciais BYOK, caches VTT, circuit breakers de falha, revogação e rotação independentes, proteção do cache público v3 | **PASS** | **NOT_EXECUTED** *(via [postgres-real.integration.test.ts](file:///e:/SubtitleMe/SubtitleMe/apps/stremio-addon/tests/postgres-real.integration.test.ts))* |
| [sprint32-3-hardening-validation.test.ts](file:///e:/SubtitleMe/SubtitleMe/apps/stremio-addon/tests/sprint32-3-hardening-validation.test.ts) (`5/5`) | 2 usuários × 2 perfis com descriptografia cruzada bloqueada, rotação independente e inspeção do mapa interno de cache do `StremioOpenSubtitlesV3Provider` | **PASS** | **NOT_EXECUTED** |
| [cloud-persistence-security.test.ts](file:///e:/SubtitleMe/SubtitleMe/apps/stremio-addon/tests/cloud-persistence-security.test.ts) (`8/8`) | Envelope encryption, AAD mismatch, tokens opacos apenas por hash | **PASS** | **NOT_EXECUTED** |

---

## 4. Regressão Companion Local em Windows (`SERVER_MODE=companion`)

Executada integralmente na mesma passagem limpa do Vitest em `Microsoft Windows NT 10.0.26300.0` (zero PostgreSQL, Docker ou KEK necessários):

| Suíte Companion | Testes | Status | Escopo Validado |
|---|---|---|---|
| [companion.test.ts](file:///e:/SubtitleMe/SubtitleMe/apps/stremio-addon/tests/companion.test.ts) | `4 passed` | **PASS** | `assertLoopbackHost()`, bind exclusivo `127.0.0.1`, token, CSRF, validação de `Origin` e rotas `/companion/*` |
| [persistence.test.ts](file:///e:/SubtitleMe/SubtitleMe/apps/stremio-addon/tests/persistence.test.ts) | `5 passed` | **PASS** | Persistência local de legendas/configurações e recuperação |
| [persistence-security.test.ts](file:///e:/SubtitleMe/SubtitleMe/apps/stremio-addon/tests/persistence-security.test.ts) | `11 passed` | **PASS** | Criptografia local e round-trip real no **Windows Credential Manager** (`KeyVault`) |
| [windows-entrypoint-launcher.test.ts](file:///e:/SubtitleMe/SubtitleMe/apps/stremio-addon/tests/windows-entrypoint-launcher.test.ts) | `5 passed` | **PASS** | Detecção de entrypoint Windows, fail-fast de porta inválida e contrato launcher |
| [local-file-source.test.ts](file:///e:/SubtitleMe/SubtitleMe/apps/stremio-addon/tests/local-file-source.test.ts) | `4 passed` | **PASS** | `LocalDiscoveryProvider` e entrega local |
| [package-stremio-addon.test.ts](file:///e:/SubtitleMe/SubtitleMe/tests/unit/package-stremio-addon.test.ts) | `6 passed` | **PASS** | Contrato de export e runtime do pacote `@subtitleme/stremio-addon` |
| [release-readiness.test.ts](file:///e:/SubtitleMe/SubtitleMe/apps/stremio-addon/tests/release-readiness.test.ts) | `4 passed \| 1 skipped` | **PASS** *(parcial no Windows)* | Limpeza `.tmp.*`, revogação de sessão, launchers (`start-companion.ps1`); `start-companion.sh` pulado via `it.skipIf(process.platform === 'win32')` (e o teste de symlink retorna cedo se ocorrer `EPERM` no Windows sem privilégio) |
