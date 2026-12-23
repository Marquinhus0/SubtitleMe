# SPRINT 32.0 — CONTAINERIZATION, INFRASTRUCTURE & DEPLOYMENT OPTIONS

**Data:** 06/12/2026  
**Modo de Execução:** `STRICT READ-ONLY AUDIT`  
**Escopo:** Viabilidade de containerização Docker, proposta arquitetural de Docker Compose + Caddy + PostgreSQL, acesso HTTPS/DNS para Stremio e comparação fundamentada entre VPS Docker Compose, Plataforma Gerenciada e Serverless. *(Nenhum Dockerfile ou Compose foi criado nesta sprint).*

---

## 1. Viabilidade de Containerização (`apps/stremio-addon`)

### 1.1 Diagnóstico Técnico do Runtime **[FATO CONFIRMADO]**
| Aspecto | Estado Atual no Código | Impacto para Container Linux |
| --- | --- | --- |
| **Dependências Nativas** | Zero addons nativos C/C++ em `apps/stremio-addon` e nos workspace packages (`shared-types`, `subtitle-core`, `subtitle-parser`); única dep externa em runtime é `stremio-addon-sdk@^1.6.10` (JavaScript puro). | Imagem `node:22-alpine` ou `node:22-bookworm-slim` não requer `python3`, `make` nem `g++` em produção. |
| **Versão Node.js** | `package.json`: `"node": ">=22.0.0"` (`vite.config.ts` usa `target: 'node22'`). Validado em Node `v22.23.5` (Linux) e `v24.19.0` (Windows). | Usar base oficial `node:22-slim` (ou `node:22-alpine`). |
| **Build e Artefatos** | `tsc --noEmit && vite build` produz `apps/stremio-addon/dist/index.mjs` (`~397 kB`), eliminando dependências `workspace:*` em runtime (conforme `scripts/package-stremio-addon.mjs`). | Multi-stage build Docker: estágio builder (`pnpm` + workspace) → estágio runner contendo apenas `dist/index.mjs`, `package.json` standalone e `node_modules/stremio-addon-sdk` (`--omit=dev --ignore-scripts`). |
| **Filesystem e Permissões** | Sem persistência (`SUBTITLEME_PERSISTENCE=0`): zero escrita em disco. Com persistência: `~/.subtitleme/stremio-companion` (`0o700`/`0o600`, `O_NOFOLLOW`, atomic `.tmp.*`). | Rodar como usuário não-root (`USER node`, UID 1000); `read_only: true` viável se volume `/app/data` ou `tmpfs /tmp` forem montados para eventuais arquivos temporários. |
| **Portas e Binding** | `assertLoopbackHost` força `127.0.0.1` (`server.ts:85`, `index.ts:324`), default `PORT=7000`. | **[NEEDS_REDESIGN]** Em container atrás de Caddy em rede bridge Docker, Node precisa ouvir `0.0.0.0:<PORT>` (com rede Docker interna isolada e sem publicar a porta do Node no host!). |
| **Variáveis de Ambiente** | Hoje lê `PORT`, `SUBTITLEME_PERSISTENCE`, `SUBTITLEME_DATA_DIR`, `OPENSUBTITLES_*`, `SUBTITLE_SYNC_URL`. | **[NEEDS_REDESIGN]** Adicionar `SERVER_MODE=cloud|companion`, `BIND_HOST`, `PUBLIC_BASE_URL`, `DATABASE_URL_FILE`/`DATABASE_URL`, `KEK_FILE` (ou KMS), e `TRUST_PROXY`. |
| **Shutdown** | `attachGracefulShutdown` trata `SIGINT` e `SIGTERM`, limpa cache e fecha servidor HTTP. | **[RECOMENDAÇÃO]** Adicionar `server.closeIdleConnections()` + timeout de drenagem (ex.: 10s) e alinhar `stop_grace_period: 15s` no Compose. |
| **Health Checks** | `GET /health` retorna `200` estático `{ ok: true, localOnly: true }`. | Separar liveness (`/health`) de readiness (`/ready`, validando conexão PostgreSQL e disponibilidade do Key Vault/KEK). |

---

## 2. Arquitetura Docker Compose Proposta (Referência para Sprint 32.1)

**[RECOMENDAÇÃO TÉCNICA]** — Arquitetura enxuta para **VPS Linux única**, expondo apenas as portas `80/443` via **Caddy** na borda:

1. **Serviço `caddy` (Reverse Proxy + TLS Automático):**
   - Imagem oficial `caddy:2-alpine`.
   - Portas públicas: `80:80` e `443:443` (TCP + UDP/443 para HTTP/3 opcional).
   - Volumes persistentes: `caddy_data:/data` (certificados ACME Let's Encrypt — **crítico** persistir para não estourar rate limit do Let's Encrypt!) e `caddy_config:/config`.
   - Rede: `edge` (pública) + `internal` (ponte para `addon`).
   - Encaminha `X-Forwarded-For`, `X-Forwarded-Proto`, `X-Forwarded-Host` e aplica headers de segurança, proteção de acesso na Fase 1 (ex.: Basic Auth / Forward Auth em `/configure` e `/api/*` — **nunca** em `/manifest.json`, `/subtitles/*` ou `/generated/*`!) e rate limiting de borda.
2. **Serviço `addon` (Node.js 22 Stremio Addon):**
   - Imagem construída em multi-stage com `USER node`, `read_only: true`, `cap_drop: ["ALL"]`, `security_opt: ["no-new-privileges:true"]`.
   - Expõe **somente** `expose: ["7000"]` na rede `internal` (sem `ports:` publicado no host `0.0.0.0`!).
   - Secrets: KEK montada via Docker secret `/run/secrets/subtitleme_kek` (ou KMS IAM), `POSTGRES_PASSWORD_FILE=/run/secrets/postgres_password`.
   - Healthcheck: `node -e "fetch('http://127.0.0.1:7000/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"` (sem precisar instalar `curl` na imagem!).
   - Limites de recursos: `mem_limit: 512m` (`mem_reservation: 128m`), `cpus: "1.0"` — coerente com os ~60 MiB de caches limitados (`BoundedByteTtlCache` + `GeneratedSubtitleCache`) medidos na Sprint 31.2.
   - Restart policy: `restart: unless-stopped`.
   - Logging: driver `json-file` com `max-size: "10m"`, `max-file: "5"`.
3. **Serviço `postgres` (Condicional / Justificativa):**
   - Imagem oficial `postgres:17-alpine` (ou `16-alpine`), apenas na rede `internal` (`expose: ["5432"]`, nunca exposto à internet).
   - Volume persistente `pg_data:/var/lib/postgresql/data`.
   - Healthcheck: `pg_isready -U subtitleme -d subtitleme`.
   - Limites de recursos: `mem_limit: 512m`, `cpus: "1.0"`, `restart: unless-stopped`.
   - **Nota de decisão:** PostgreSQL **é justificado** se o proprietário quiser estruturar perfis, usuários futuros e credenciais cifradas com integridade transacional desde o início (Sprint 32.2). Caso o proprietário opte por uma Fase 1 ultra-minimalista sem banco relacional, um volume `/app/data` com JSON cifrado + KEK de container funciona para 1 usuário, porém exigirá migração posterior quando entrar multiusuário.

---

## 3. Domínio, DNS, TLS, CORS e Requisitos de Acesso do Stremio

### 3.1 Topologia HTTPS (Exemplo: `https://addon.subtitleme.com`) **[RECOMENDAÇÃO TÉCNICA]**
- **DNS:** Registro `A` (e `AAAA` se IPv6 ativo na VPS) apontando `addon.subtitleme.com` para o IP público da VPS. *(Se usar proxy Cloudflare à frente do Caddy, atenção ao modo SSL Full Strict para não criar loop TLS nem quebrar CORS/timeouts).*
- **TLS:** Caddy provisiona e renova certificados TLS automaticamente via ACME (Let's Encrypt / ZeroSSL) com HTTP→HTTPS redirect automático. *(Nota: redirecionamentos HTTP 301 não quebram quando o usuário instala via `https://addon.subtitleme.com/.../manifest.json` ou `stremio://addon.subtitleme.com/.../manifest.json`).*
- **`PUBLIC_BASE_URL`:** O servidor Node.js deve construir **todas** as URLs de entrega (`/generated/:token.(vtt|srt|ass)`) e links de instalação usando explicitamente `PUBLIC_BASE_URL=https://addon.subtitleme.com` (nunca confiando cegamente em `Host` arbitrário para evitar host header poisoning!).

### 3.2 Regras de Exposição e CORS no Stremio
| Grupo de Rotas | Acesso Público? | Política CORS | Observação Crítica |
| --- | --- | --- | --- |
| `GET /manifest.json`, `GET /u/:token/manifest.json`, `GET /:config/manifest.json` | **Sim** (ou por `:token` opaco) | `Access-Control-Allow-Origin: *` (`GET, HEAD, OPTIONS`) | Exigido por Stremio Desktop (WebView2), Stremio Web (`web.stremio.com`), Android TV e iOS. |
| `GET /u/:token/subtitles/:type/:id/:extra?.json` (e legado `/:config/subtitles/...`) | **Sim** (via `:token` opaco) | `Access-Control-Allow-Origin: *` (`GET, HEAD, OPTIONS`) | Stremio não envia cookies nem headers `Authorization` customizados aqui; o isolamento vem do `profileToken` opaco no path (nunca incluir API keys na URL!). |
| `GET\|HEAD /generated/:token.(vtt\|srt\|ass)` | **Sim** (handle opaco 192-bit, TTL 15 min) | `Access-Control-Allow-Origin: *`, `Cache-Control: private, no-store` | Requisitado pelo player de vídeo do Stremio; headers `Access-Control-Allow-Private-Network` não são mais necessários em HTTPS público, embora inofensivos se mantidos apenas em modo local. |
| `GET /configure` e `/` | **Autenticado** (Fase 1: acesso restrito ao dono; Fase 2: login de usuário) | Mesma origem apenas (sem CORS `*`) | **Nunca** publicar o `/configure` atual sem login, pois hoje o HTML entrega o token administrativo global para qualquer visitante! |
| `/api/v1/*` (futuras APIs de Studio Cloud) | **Autenticado** (sessão HTTP-only / Bearer + CSRF) | Mesma origem apenas (sem CORS `*`) | Substitui o antigo `/companion/*` no modo Cloud. |
| `/companion/*` | **Desabilitado** no servidor Cloud | — | Mantido exclusivo no binário/execução local `127.0.0.1` opcional. |
| `/health` e `/ready` | `/health` mínimo ou interno; `/ready` restrito à rede interna/IP confiável | Sem CORS `*` | Nunca retornar estado de segredos, versões sensíveis ou stack traces. |

---

## 4. Comparação de Alternativas de Hospedagem

| Critério | 1. VPS Linux + Docker Compose + Caddy | 2. Plataforma Gerenciada (Fly.io / Railway / Render) | 3. Serverless (Vercel / AWS Lambda / CF Workers) |
| --- | --- | --- | --- |
| **Compatibilidade Node.js `>=22`** | Total (controle total da imagem oficial Node 22). | Total (suporta Dockerfile / Node 22). | Parcial: Workers não é Node completo (`node:zlib`/`crypto`/long timers limitados); Lambda/Vercel têm cold starts e limites de memória/tempo. |
| **Processo Persistente** | **Sim** (100% contínuo; caches de 15 min e `SingleflightGroup` permanecem quentes). | **Sim** (cuidado apenas com auto-sleep em planos gratuitos/baratos que apagam o `GeneratedSubtitleCache`!). | **Não.** Processo efêmero por invocação; destrói `GeneratedSubtitleCache`, `BoundedByteTtlCache`, `DeadUrlCache` e `ProviderCircuitBreaker` a cada cold/recycle! |
| **Persistência (DB / Volumes)** | Total (PostgreSQL + volumes locais na mesma rede privada com latência < 1 ms). | Boa (addon pago de PostgreSQL gerenciado; volumes atrelados a região única). | Requer obrigatoriamente PostgreSQL serverless + Redis externo (Upstash/etc.) desde o Dia 1 porque não há memória persistente entre `/subtitles` e `/generated/:token`! |
| **Controle de Rede & Segurança** | **Máximo** (firewall UFW, Caddy TLS, rede Docker interna sem expor Node/Postgres, egress controlado). | Médio (TLS automático, mas menos controle de egress/firewall por container em planos básicos). | Limitado (IPs de saída dinâmicos compartilhados — ruim para rate limit de OpenSubtitles/SubDL que fazem cota por IP!). |
| **Secret Management** | Docker Secrets `/run/secrets` + `systemd-creds` ou KMS externo opcional. | Secrets injetados via UI como env vars (risco de exposição em painel/env); integração KMS exige setup extra. | Env vars / KMS nativo da nuvem. |
| **Limites de Execução** | Sem timeouts artificiais rígidos (controlado pela própria app: 8s upstream). | Sem limite curto, mas proxy da plataforma pode impor timeout de 30–60s. | Timeouts curtos (10s–30s) podem interromper buscas paralelas em 4 providers + download ZIP + auto-sync; tamanho de resposta e CPU limitados. |
| **Custos Operacionais (Uso Pessoal)** | **Baixo e previsível** (~US$ 4–6/mês em VPS 1–2 vCPU, 1–2 GB RAM fixa, tudo incluso). | Médio (~US$ 5–15+/mês somando app + Postgres gerenciado sem sleep). | Baixo no free tier para 1 pessoa, mas **explode ou exige Redis + DB pagos** (~US$ 10–30+/mês) para resolver estado entre `/subtitles` e `/generated`. |
| **Complexidade de Manutenção** | Média (atualizações do SO Linux, backups `pg_dump`, rotação de disco/logs). | **Baixa** (deploy via `git push`, TLS e runtime gerenciados). | Média/Alta pela necessidade de reescrever cache em memória para Redis distribuído. |
| **Escalabilidade** | Vertical fácil até milhares de requests/hora; horizontal exige migrar cache para Redis + Postgres separado. | Horizontal rápida se o cache em RAM for movido para Redis. | Alta para tráfego explosivo, desde que 100% stateless + Redis. |
| **Adequação ao Uso Pessoal** | **Excelente** (custo mínimo, sem sleep, cache quente, controle total). | Muito boa (se desativar auto-sleep). | **Ruim** no estado atual do código (quebra `/generated/:token` sem Redis!). |
| **Evolução para Multiusuário** | **Excelente** (mesmo stack já suporta Postgres + Caddy; na escala futura basta extrair Redis e Postgres gerenciado). | Boa (mesmo container Docker migra facilmente!). | Exige reescrita imediata de entrega e rate-limit distribuído. |

---

## 5. Recomendação Fundamentada de Infraestrutura

**[RECOMENDAÇÃO TÉCNICA]:**
- **Vencedor para Fase 1 e base sólida para Fase 2: Opção 1 — VPS Linux com Docker Compose + Node.js 22 + Caddy (HTTPS) + PostgreSQL.**
- **Justificativa técnica objetiva:**
  1. O `apps/stremio-addon` atual depende de memória contínua durante uma sessão de reprodução (`GET /subtitles/...` → `GET /generated/:token.vtt` minutos depois, além de `BoundedByteTtlCache`, `DeadUrlCache` e `ProviderCircuitBreaker`). Em **Serverless**, isso **quebra imediatamente** a menos que todo o cache seja externalizado para Redis antes mesmo do primeiro deploy. Em **VPS Docker Compose**, o servidor contínuo funciona com custo fixo previsível (~US\$ 4–6/mês) e latência local < 1 ms entre Caddy, Node e PostgreSQL.
  2. Como os containers são padronizados com Dockerfile e Compose, **não há lock-in**: se o projeto escalar no futuro para milhares de usuários públicos, a mesma imagem Docker do Node.js migra diretamente para uma Plataforma Gerenciada (Opção 2) ou cluster multi-nó bastando externalizar `GeneratedSubtitleCache` para Redis e apontar `DATABASE_URL` para um PostgreSQL gerenciado.
- **Limitações explícitas da VPS única:**
  - Responsabilidade por updates de segurança do sistema operacional Linux (ex.: `unattended-upgrades`), firewall (`UFW`/`nftables` liberando apenas `22`, `80`, `443`), monitoramento de disco/memória e testes periódicos de restauração de backup.
  - Ponto único de falha físico até que haja necessidade comercial de alta disponibilidade multi-nó.
