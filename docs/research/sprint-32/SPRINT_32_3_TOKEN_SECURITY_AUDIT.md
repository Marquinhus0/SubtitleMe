# SubtitleMe — Sprint 32.3: Token Security, Logging & Referrer Audit

**Data:** 06/12/2026  
**Veredito:** **`PASS`** *(corrigidas lacunas de redação centralizada, `Referrer-Policy` nas respostas diretas do Node.js, HTML `noreferrer`, header CORS `X-SubtitleMe-Profile-Id` e filtro de logs do Caddy para tokens `/u/:profileToken`).*

---

## 1. Superfícies Auditadas & Achados

| Superfície | Achado Pré-Hardening (Sprint 32.2) | Correção Implementada na Sprint 32.3 | Evidência |
|---|---|---|---|
| **Logs Node / Startup / Erros** | `index.ts` e rotas podiam imprimir mensagens de erro brutas sem higienização unificada para tokens parciais/completos `st_...` | Criado [log-redaction.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/security/log-redaction.ts) (`redactSensitiveData`) aplicado a `pg-pool.ts`, `onSubtitleRequest`, `Fatal startup error`, `/ready` reason e respostas de erro em `/companion/*` | [log-redaction.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/security/log-redaction.ts), [index.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/index.ts), [companion-routes.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/companion/companion-routes.ts) |
| **Caddy Access Logs & Headers** | `Caddyfile` definia `Referrer-Policy`, porém não filtrava explicitamente `request>uri` de `/u/<token>` nem removia `Referer` na entrada | Adicionado `request_header -Referer` e bloco nativo `log { format filter { fields { request>uri regexp (/u/)[^/?#]+ ${1}[REDACTED_PROFILE_TOKEN] ... } wrap json } }` removendo também `Referer`, `Authorization`, `Cookie`, `X-SubtitleMe-Token` e `X-SubtitleMe-Border-Auth` | [Caddyfile](file:///E:/SubtitleMe/SubtitleMe/deploy/caddy/Caddyfile) |
| **`Referrer-Policy` no Node.js** | Respostas diretas do Node (`/configure`, `/u/:token/*`, `/generated/*`, `/companion/*`) dependiam do Caddy | Todas as respostas HTML e JSON em [routes.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/server/routes.ts) e `sendJson()` em [companion-routes.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/companion/companion-routes.ts) agora enviam `Referrer-Policy: no-referrer` diretamente | Testado via HTTP real em `sprint32-3-hardening-validation.test.ts` |
| **Links e `<meta>` em `/configure`** | `<head>` sem meta referrer; links `target="_blank"` usavam `rel="noopener"` sem `noreferrer` | Adicionado `<meta name="referrer" content="no-referrer" />` e `rel="noopener noreferrer"` nos links externos (`subtitlesync.stream` e `web.stremio.com`) | [configure-page.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/configure/configure-page.ts) |
| **CORS Preflight Admin (`X-SubtitleMe-Profile-Id`)** | `Access-Control-Allow-Headers` em `/companion/*` não incluía explicitamente `X-SubtitleMe-Profile-Id` | Adicionado `X-SubtitleMe-Profile-Id` em `applyCompanionCorsHeaders` (sem nunca usar wildcard `*` em rotas admin) | [companion-routes.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/companion/companion-routes.ts) |
| **Respostas 401/404 em `/u/:token/*`** | Validado se token inválido/parcial é ecoado | Retorna mensagem fixa `{ error: 'Invalid or revoked profile token.' }` sem refletir nenhum fragmento do token | [routes.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/server/routes.ts) |

---

## 2. Nota de Compatibilidade dos Endpoints Públicos

O formato público exigido pelo protocolo Stremio (`/u/:profileToken/manifest.json` e `/u/:profileToken/subtitles/:type/:id/:extra?.json`, além de `/generated/:token.*`) foi mantido 100% compatível sem alterações disruptivas de contrato. Como tokens `/u/:profileToken` carregam capacidade de acesso no path por limitação do protocolo Stremio (sem suporte a headers customizados no player), a mitigação em profundidade combina:
- `Referrer-Policy: no-referrer` no Caddy e no Node + `<meta name="referrer" content="no-referrer" />`.
- Remoção do header `Referer` antes do proxy e antes da camada de aplicação.
- Redação RE2 em logs do Caddy e regex `redactSensitiveData` em logs/erros/telemetria Node.
- Armazenamento exclusivo do hash `SHA-256` em `profile_tokens.token_hash` e possibilidade imediata de rotação/revogação em `/configure`.

---

## 3. Verificação em Testes Automatizados

- `sprint32-3-hardening-validation.test.ts` confirmou:
  - Redação de tokens `st_...` completos e parciais, caminhos `/u/...`, `api_key=...`, `Authorization: Bearer ...` e URIs PostgreSQL (`postgresql://[REDACTED]@...`).
  - Presença de `Referrer-Policy: no-referrer` em `/health`, `/ready`, `/configure` (403 e 200), `/u/:token/manifest.json` (200 e 401).
  - Presença de `<meta name="referrer" content="no-referrer" />` e `rel="noopener noreferrer"` no HTML renderizado do Studio `/configure`.
  - Zero tokens em callbacks `onSubtitleRequest` e respostas 401.
- **Observação sobre Caddy**: A sintaxe `format filter` foi verificada contra a documentação oficial Caddy v2 (`caddyserver.com`), porém `caddy validate` contra o container `caddy:2-alpine` permanece `NOT_EXECUTED` neste host Windows por ausência de Docker.
