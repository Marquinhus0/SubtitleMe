# SubtitleMe — Sprint 32.4: Caddy & HTTPS Validation Report

**Data:** 06/12/2026  
**Branch / Commit Base:** `main` @ `3008320b2ab07c0a7b5b2c46a5e20c48413157df`  
**Host de Execução:** Windows 11 (`Microsoft Windows NT 10.0.26300.0`)  
**Status Geral (Caddy Live / `caddy validate` / TLS Real):** **NOT_EXECUTED** *(binário `caddy` e Docker Engine ausentes neste host)*  
**Status de Auditoria Estática do Caddyfile & Comportamento HTTP/Headers no Node.js:** **PASS**

---

## 1. Escopo Executado vs. Pendente

| Camada Validada | Escopo / Comando | Status | Observação |
|---|---|---|---|
| `caddy validate --config /etc/caddy/Caddyfile` | Container `caddy:2-alpine` | **NOT_EXECUTED** | Sem Docker/Caddy instalados no Windows |
| Handshake HTTPS real (`curl https://...` via Caddy Local CA) | Job `docker-compose-and-caddy-https` / [scripts/validate-cloud-docker.sh](file:///e:/SubtitleMe/SubtitleMe/scripts/validate-cloud-docker.sh#L58-L81) | **NOT_EXECUTED** | Pendente execução Linux/Docker |
| Access logs JSON vivos do container Caddy | `docker compose logs caddy` após requisição `/u/st_SmokeValidationTokenRedaction...` | **NOT_EXECUTED** | Pendente execução Linux/Docker |
| Contrato HTTP cloud na origem Node.js (border auth, rotas públicas vs admin, headers, bloqueio Companion, `/ready` fail-closed, política HTTPS `PUBLIC_BASE_URL`) | Vitest ([cloud-infrastructure.test.ts](file:///e:/SubtitleMe/SubtitleMe/apps/stremio-addon/tests/cloud-infrastructure.test.ts), [sprint32-3-hardening-validation.test.ts](file:///e:/SubtitleMe/SubtitleMe/apps/stremio-addon/tests/sprint32-3-hardening-validation.test.ts), [sprint32-4-authorization-and-audit.test.ts](file:///e:/SubtitleMe/SubtitleMe/apps/stremio-addon/tests/sprint32-4-authorization-and-audit.test.ts)) | **PASS** | Validado com servidor HTTP real do `apps/stremio-addon` |

---

## 2. Auditoria de Roteamento, HTTPS e Segurança em [deploy/caddy/Caddyfile](file:///e:/SubtitleMe/SubtitleMe/deploy/caddy/Caddyfile)

Inspeção linha a linha de [Caddyfile](file:///e:/SubtitleMe/SubtitleMe/deploy/caddy/Caddyfile#L1-L69):

1. **Admin API desativada**: `{ admin off }` ([L1-L3](file:///e:/SubtitleMe/SubtitleMe/deploy/caddy/Caddyfile#L1-L3)).
2. **TLS Automático Local/Produção**: Site block `{$ADDON_DOMAIN:addon.example.com}` ([L5](file:///e:/SubtitleMe/SubtitleMe/deploy/caddy/Caddyfile#L5)) habilita HTTPS automático com ACME em domínio público ou CA local interna (Smallstep) quando `ADDON_DOMAIN=localhost` no teste em CI ([cloud-validation.yml](file:///e:/SubtitleMe/SubtitleMe/.github/workflows/cloud-validation.yml#L71)). Além disso, `validatePublicBaseUrl` em [server-runtime.ts](file:///e:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/config/server-runtime.ts#L70-L114) recusa `http://` em modo `cloud` com `NODE_ENV=production`.
3. **Headers de Segurança e Política de `Referer`**:
   - Caddy injeta globalmente: `Strict-Transport-Security "max-age=31536000; includeSubDomains"`, `X-Content-Type-Options "nosniff"`, `Referrer-Policy "no-referrer"` e remove `-Server` ([L9-L14](file:///e:/SubtitleMe/SubtitleMe/deploy/caddy/Caddyfile#L9-L14)).
   - Para proteger contra vazamento do token na URL `/u/:profileToken/*` por `Referer`, Caddy remove `request_header -Referer` de entrada ([L18](file:///e:/SubtitleMe/SubtitleMe/deploy/caddy/Caddyfile#L18)), o Node.js envia `Referrer-Policy: no-referrer` e `X-Content-Type-Options: nosniff` diretamente nas respostas ([routes.ts](file:///e:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/server/routes.ts#L258-L290)), e a UI HTML inclui `<meta name="referrer" content="no-referrer" />`.
   - Para rotas `@admin`, Caddy adiciona ainda `X-Frame-Options "DENY"` e `Cache-Control "no-store"` ([L48-L51](file:///e:/SubtitleMe/SubtitleMe/deploy/caddy/Caddyfile#L48-L51)).
4. **Remoção Anti-Spoofing de Headers Internos**:
   - Caddy remove `request_header -X-SubtitleMe-Border-Auth` na entrada ([L17](file:///e:/SubtitleMe/SubtitleMe/deploy/caddy/Caddyfile#L17)).
   - Apenas após `basic_auth` bem-sucedido em `@admin`, injeta `header_up X-SubtitleMe-Border-Auth {file./run/secrets/cloud_admin_border_secret}` ([L43-L55](file:///e:/SubtitleMe/SubtitleMe/deploy/caddy/Caddyfile#L43-L55)).
   - Em `@stremio_public`, reforça `header_up -X-SubtitleMe-Border-Auth` ([L62](file:///e:/SubtitleMe/SubtitleMe/deploy/caddy/Caddyfile#L62)).
5. **Separação Estrita de Rotas**:
   - **`@blocked` (`404 Not found`)**: `/ready`, `/companion/health`, `/companion/storage`, `/companion/storage/*`, `/companion/subtitles`, `/companion/subtitles/*`, `/companion/preview` ([L36-L39](file:///e:/SubtitleMe/SubtitleMe/deploy/caddy/Caddyfile#L36-L39)). Mesmo em acesso direto à origem Node em `mode: 'cloud'`, endpoints locais Companion já são desativados.
   - **`@admin` (`basic_auth` obrigatório)**: `/`, `/configure`, `/companion/settings`, `/companion/opensubtitles`, `/companion/opensubtitles/test`, `/companion/install-url`, `/companion/session/revoke`, `/companion/profiles`, `/companion/profiles/*` ([L42-L56](file:///e:/SubtitleMe/SubtitleMe/deploy/caddy/Caddyfile#L42-L56)).
   - **`@stremio_public` (sem Basic Auth)**: `/manifest.json`, `/*/manifest.json`, `/u/*/manifest.json`, `/subtitles/*`, `/*/subtitles/*`, `/u/*/subtitles/*`, `/generated/*`, `/health` ([L59-L64](file:///e:/SubtitleMe/SubtitleMe/deploy/caddy/Caddyfile#L59-L64)).
   - Fallback final responde `404 Not found` ([L66-L68](file:///e:/SubtitleMe/SubtitleMe/deploy/caddy/Caddyfile#L66-L68)).
6. **Redação nos Access Logs do Caddy**:
   - Bloco `log { format filter { fields { ... } wrap json } }` ([L21-L33](file:///e:/SubtitleMe/SubtitleMe/deploy/caddy/Caddyfile#L21-L33)) aplica regex `request>uri regexp (/u/)[^/?#]+ ${1}[REDACTED_PROFILE_TOKEN]` e deleta `Referer`, `Authorization`, `Cookie`, `X-SubtitleMe-Token` e `X-SubtitleMe-Border-Auth`.

---

## 3. Pontos de Atenção para a Execução Live do `caddy validate`

- **Sintaxe de expressão regular e diretiva `format filter` no Caddy `2-alpine`**: O Caddyfile usa `request>uri regexp (/u/)[^/?#]+ ${1}[REDACTED_PROFILE_TOKEN]`. Apenas a execução real de `docker compose exec -T caddy caddy validate --config /etc/caddy/Caddyfile` e os passos `[7/9]` e `[9/9]` de [validate-cloud-docker.sh](file:///e:/SubtitleMe/SubtitleMe/scripts/validate-cloud-docker.sh#L58-L100) confirmarão em runtime que o binário Caddy `2-alpine` aceita a diretiva e redige `/u/st_...` no stdout/access log sem remover URI, método HTTP ou status code.
