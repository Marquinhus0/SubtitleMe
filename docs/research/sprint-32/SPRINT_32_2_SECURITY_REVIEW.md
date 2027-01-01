# SubtitleMe — Sprint 32.2: Security Review

## 1. Controles de Segurança Verificados

| Domínio | Controle Implementado | Evidência em Código / Testes |
|---|---|---|
| **Envelope Encryption** | `AES-256-GCM`, DEK única 256 bits por operação, IV único 96 bits, Auth Tag 128 bits | [envelope-cipher.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/security/envelope-cipher.ts), [cloud-persistence-security.test.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/tests/cloud-persistence-security.test.ts) |
| **AAD Binding Anti-Transplante** | AAD exata `${userId}:${profileId}:${provider}` no payload e `dek:v1:${keyId}:...` na DEK | Testado transplante cruzado entre perfis, usuários e provedores com rejeição `CryptoIntegrityError` |
| **KEK Externa & Fail-Closed** | Leitura via `/run/secrets/subtitleme_kek` (`O_NOFOLLOW`, 64 KB cap); rejeita ausência, comprimento inválido ou chave zerada; zeroização de buffers | [cloud-kek-provider.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/security/cloud-kek-provider.ts) |
| **Tokens de Perfil Opaques** | Entropia de 192 bits (`st_...`), persistência exclusiva de `SHA-256` (`token_hash`), exibição única na criação/rotação, rotação/revogação imediatas | [profile-tokens.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/cloud/profile-tokens.ts), [cloud-profile-isolation.test.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/tests/cloud-profile-isolation.test.ts) |
| **Mascaramento / Proteção SubDL BYOK** | Input `type="password"`, zero retorno de chave após salvo em HTML/API/URL/logs, limpeza explícita (`subdlApiKey: ""`) zera envelope e desabilita provedor | [configure-page.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/configure/configure-page.ts), [companion-routes.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/companion/companion-routes.ts) |
| **Isolamento Multi-Perfil** | Configurações, credenciais, circuit breakers, caches de provedor e `GeneratedSubtitleCache` (`sessionScope = profileId`) isolados; `/subtitles/...` sem token não usa chaves de perfis | [cloud-profile-service.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/cloud/cloud-profile-service.ts), [subtitles-handler.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/addon/subtitles-handler.ts) |
| **Isolamento de Sessão Admin** | `CompanionAuth.issueScopedSession()` indexada por SHA-256; `revokeRequestSession()` invalida apenas a sessão chamadora | [companion-auth.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/companion/companion-auth.ts) |
| **Proteção de Rede & Proxy** | PostgreSQL apenas na rede interna Docker sem porta exposta; `/u/*/manifest.json` e `/u/*/subtitles/*` públicos no Caddy com CORS `*` e sem Basic Auth; `/companion/profiles*` protegidos atrás de `basic_auth` + `X-SubtitleMe-Border-Auth` + CSRF | [docker-compose.yml](file:///E:/SubtitleMe/SubtitleMe/docker-compose.yml), [Caddyfile](file:///E:/SubtitleMe/SubtitleMe/deploy/caddy/Caddyfile) |
| **Logs & Sanitização DB** | `PgDatabasePool` redige URIs `postgresql://...@` e senhas com `[REDACTED]`; erro 401 em `/u/:token/*` jamais ecoa `profileToken` | [pg-pool.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/cloud/pg-pool.ts), [routes.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/server/routes.ts) |

---

## 2. Decisões e Limitações Conhecidas desta Sprint

1. **Provisionamento Privado Controlado (Fase 1)**: Não há cadastro público, fluxo de senha de usuário final ou login multiusuário nesta sprint (`ensureOwnerBootstrap()` provisiona o proprietário configurado). O modelo já suporta `users (1) -> profiles (N)` no schema PostgreSQL para sprints futuros.
2. **Cache Público v3**: Apenas `StremioOpenSubtitlesV3Provider` compartilha cache de busca/download sem chaves de usuário, enquanto cada perfil mantém controle independente de habilitação (`v3Enabled`) via `ProfileScopedV3Provider`.
3. **Validação em PostgreSQL / Docker Real**: `docker`, `psql` e `postgres` não estão instalados neste host Windows; portanto, a suíte automatizada validou consultas SQL, transações e constraints por meio de executor transacional em memória ([in-memory-pg.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/tests/helpers/in-memory-pg.ts)) e testes de configuração de pool com mock de `pg.Pool`. A execução contra daemon real `postgres:17-alpine` e `docker compose up` está marcada como `NOT_EXECUTED` até a etapa de validação em servidor Linux/Docker.
