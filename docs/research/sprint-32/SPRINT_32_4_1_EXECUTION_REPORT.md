# SubtitleMe — Sprint 32.4.1: Cloud Infrastructure Execution & Evidence Collection Report

**Data:** 06/12/2026  
**Branch / Commit Base:** `main` @ `3008320b2ab07c0a7b5b2c46a5e20c48413157df`  
**Remoto GitHub (`origin`):** `https://github.com/Marquinhus0/SubtitleMe.git` (em `3008320b2ab07c0a7b5b2c46a5e20c48413157df`)  
**Status da Execução Cloud Linux / Docker / PG 17:** **NOT_EXECUTED (`BLOCKED` — requer autorização explícita de commit/push para GitHub Actions ou execução em host Linux/Docker)**  
**Status de Prontidão & Auditoria do Pipeline CI / Infra:** **PASS (endurecido, bugs de CI corrigidos e verificado localmente)**  
**Aprovação Final da Sprint 32.4:** **PENDENTE / NÃO APROVADA INTEGRALMENTE** *(critérios 1 a 9 aguardam execução real em PostgreSQL 17, Docker Compose e Caddy)*

---

## 1. Ambiente Utilizado e Versões Verificadas

| Item | Valor Observado |
|---|---|
| Sistema Operacional do Host | `Microsoft Windows NT 10.0.26300.0` |
| Node.js (Host) / Alvo Container | `v24.19.0` (Host) / `node:22-slim` ([Dockerfile](file:///e:/SubtitleMe/SubtitleMe/Dockerfile#L3)) |
| Gerenciador de Pacotes | `pnpm@12.21.0` |
| Dependências Cloud no Lockfile | `pg@8.23.1`, `stremio-addon-sdk@^1.6.10` ([pnpm-lock.yaml](file:///e:/SubtitleMe/SubtitleMe/pnpm-lock.yaml)) |
| Imagens Alvo Compose / CI | `postgres:17-alpine`, `caddy:2-alpine` ([docker-compose.yml](file:///e:/SubtitleMe/SubtitleMe/docker-compose.yml), [cloud-validation.yml](file:///e:/SubtitleMe/SubtitleMe/.github/workflows/cloud-validation.yml)) |
| Ferramentas Ausentes no Host | `docker`, `psql` / `postgres`, `caddy`, `gh` CLI (`gh CLI not installed`), `WSL2` (`wsl.exe --status`: subsistema não instalado) |

---

## 2. Auditoria Realizada e Correções Aplicadas (Seções 1 e 2)

A auditoria preventiva de [SPRINT_32_4_FINAL_REPORT.md](file:///e:/SubtitleMe/SubtitleMe/docs/research/sprint-32/SPRINT_32_4_FINAL_REPORT.md), [cloud-validation.yml](file:///e:/SubtitleMe/SubtitleMe/.github/workflows/cloud-validation.yml), [validate-cloud-docker.sh](file:///e:/SubtitleMe/SubtitleMe/scripts/validate-cloud-docker.sh), [postgres-real.integration.test.ts](file:///e:/SubtitleMe/SubtitleMe/apps/stremio-addon/tests/postgres-real.integration.test.ts), [Dockerfile](file:///e:/SubtitleMe/SubtitleMe/Dockerfile), [docker-compose.yml](file:///e:/SubtitleMe/SubtitleMe/docker-compose.yml) e [Caddyfile](file:///e:/SubtitleMe/SubtitleMe/deploy/caddy/Caddyfile) identificou e corrigiu **cinco problemas reais que teriam causado falha ou lacuna na execução Linux CI**:

1. **Quebra iminente por CRLF no launcher Linux ([start-companion.sh](file:///e:/SubtitleMe/SubtitleMe/apps/stremio-addon/bin/start-companion.sh))**:
   - O script `apps/stremio-addon/bin/start-companion.sh` estava salvo com fins de linha `CRLF` (`\r\n`). Em `ubuntu-latest`, o teste `release-readiness.test.ts` (ignorado apenas em `win32`) executa `bash apps/stremio-addon/bin/start-companion.sh`, o que falharia imediatamente em `set -euo pipefail\r`.
   - **Correção:** `apps/stremio-addon/bin/start-companion.sh`, `scripts/validate-cloud-docker.sh` e `.github/workflows/cloud-validation.yml` foram normalizados para **`LF`** e o workflow aplica `chmod +x` antes dos testes.
2. **Expansão indevida de `$2a$14$...` no `.env` do Docker Compose ([cloud-validation.yml](file:///e:/SubtitleMe/SubtitleMe/.github/workflows/cloud-validation.yml#L74-L85))**:
   - `CADDY_ADMIN_PASSWORD_HASH=$HASH` sem aspas simples em `.env` expõe tokens `$2a`/`$14` do hash bcrypt à interpolação de variáveis do parser Compose.
   - **Correção:** Geração de senha efêmera aleatória por execução (`openssl rand -hex 12`) e gravação entre aspas simples `CADDY_ADMIN_PASSWORD_HASH='$HASH'` no `.env` descartável do job CI.
3. **Matching TLS SNI (`localhost`) e condição de corrida do Caddy em [validate-cloud-docker.sh](file:///e:/SubtitleMe/SubtitleMe/scripts/validate-cloud-docker.sh#L21-L68)**:
   - Chamadas anteriores para `https://127.0.0.1/... -H "Host: localhost"` não enviam SNI `localhost` na negociação TLS nem aguardavam o Caddy gerar seu certificado CA local.
   - **Correção:** Uso sistemático de `curl -sk --resolve "${HOST_HEADER}:443:127.0.0.1" "https://${HOST_HEADER}..."` e polling explícito em `https://${HOST_HEADER}/health` antes das checagens HTTP/HTTPS.
4. **Cobertura completa ponta a ponta no Compose (Basic Auth, Persistência Pós-Restart, Container Hardening & Shutdown) ([validate-cloud-docker.sh](file:///e:/SubtitleMe/SubtitleMe/scripts/validate-cloud-docker.sh#L70-L214))**:
   - Incluída verificação real dentro do container `addon` (`id -un == node`, filesystem `read_only: true`), verificação de `schema_migrations` versão `1`, redirecionamento HTTP (`301`/`308`), rota pública multi-segmento `/u/:token/subtitles/movie/tt0133093.json`, fluxo autenticado `/configure` -> gravação de chave SubDL descartável (`DUMMY_CI_SUBDL_KEY_NO_REAL_SECRET`) -> emissão de token `/companion/install-url` -> `GET /u/<token>/manifest.json` (`200`) -> **`docker compose restart postgres addon`** -> revalidação `200` + inspeção SQL confirmando envelope criptografado e `token_hash` -> `docker compose stop -t 15 addon` -> obrigatoriedade do marcador `[REDACTED_PROFILE_TOKEN]` nos access logs JSON do Caddy e zero vazamentos nos logs.
5. **Ordenação explícita e cobertura de headers canônicos Go no [Caddyfile](file:///e:/SubtitleMe/SubtitleMe/deploy/caddy/Caddyfile#L20-L73)**:
   - Envolvimento dos blocos `handle` em `route { ... }` garantindo precedência estrita `@blocked` -> `@admin` -> `@stremio_public` -> fallback `404`, adição de deleção das chaves canônicas Go MIME (`X-Subtitleme-Token`, `X-Subtitleme-Border-Auth`) além de camel-case nos access logs JSON, scrub de parâmetros sensíveis de query e coleta de resumo sanitizado em `if: always()` sem upload de artefatos.

*Observação de permissões e segredos no workflow:* `.github/workflows/cloud-validation.yml` mantém apenas `on: workflow_dispatch`, `permissions: contents: read`, usa exclusivamente credenciais efêmeras descartáveis em tempo de execução, não faz `actions/upload-artifact` e realiza `docker compose down -v --remove-orphans` + limpeza dos segredos em `if: always()`.

---

## 3. Evidências Executadas Localmente Após as Alterações

Comando executado após todas as edições desta etapa:

```powershell
corepack.cmd pnpm -r --if-present typecheck; if ($?) { corepack.cmd pnpm --filter @subtitleme/stremio-addon build }; if ($?) { .\node_modules\.bin\eslint.cmd apps packages tests scripts }; if ($?) { .\node_modules\.bin\vitest.cmd run }
```

| Etapa | Resultado Observado | Status |
|---|---|---|
| Monorepo `typecheck` (9 pacotes) | `Done` em todos (`tsc --noEmit` + `vue-tsc --noEmit`), exit `0` | **PASS** |
| Build `@subtitleme/stremio-addon` | `dist/index.mjs` (`526.07 kB`, gzip `125.97 kB`, `110ms`) | **PASS** |
| Lint (`eslint apps packages tests scripts`) | `0` erros, `0` warnings, exit `0` | **PASS** |
| Suíte Vitest completa no host Windows | **50 passed \| 1 skipped (51 arquivos)**; **264 passed \| 3 skipped (267 testes)** em `9.18s` | **PASS (parcial: 3 skipped)** |

*Motivo exato dos 3 testes skipped na suíte Vitest no Windows:*
- [postgres-real.integration.test.ts](file:///e:/SubtitleMe/SubtitleMe/apps/stremio-addon/tests/postgres-real.integration.test.ts): `2 tests | 2 skipped` (`SUBTITLEME_TEST_DATABASE_URL` ausente).
- [release-readiness.test.ts](file:///e:/SubtitleMe/SubtitleMe/apps/stremio-addon/tests/release-readiness.test.ts#L176): `1 skipped` (`start-companion.sh` usa `it.skipIf(process.platform === 'win32')`).

---

## 4. Motivo da Não Execução do Workflow GitHub Actions (Seção 3)

A execução real em nuvem no GitHub Actions está classificada como **`NOT_EXECUTED` (`BLOCKED`)** pelas seguintes dependências objetivas:

1. **Ausência de publicação no repositório remoto (`origin`)**: `origin/main` aponta para `3008320b2ab07c0a7b5b2c46a5e20c48413157df`. Todo o código cloud das Sprints 32.1–32.4.1 — inclusive `.github/workflows/cloud-validation.yml` e `scripts/validate-cloud-docker.sh` — existe apenas no workspace local.
2. **Restrição explícita de governança (Seções 3 e 5)**: Commits e pushes para o GitHub **são proibidos sem autorização expressa do proprietário**, de modo que o workflow ainda não existe em `origin` para receber `workflow_dispatch`.
3. **Ausência de tooling remoto/local**: `gh` CLI e runtimes Docker/PostgreSQL 17/Caddy/WSL2 não estão instalados neste host Windows.

- **Commit testado no remoto:** *nenhum executado em GitHub Actions até autorização de commit/push*.
- **Link / ID da execução GitHub Actions:** *N/A (`NOT_EXECUTED`)*.

---

## 5. Matriz dos Critérios de Validação (Seção 4)

| # | Critério Exigido (Seção 4) | Classificação | Evidência / Pendência Objetiva |
|---|---|---|---|
| 1 | **PostgreSQL 17 real** | **NOT_EXECUTED** | Pendente execução do Job 1 (`postgres:17-alpine`) em Linux CI (`postgres-real.integration.test.ts` teve `2 skipped` localmente) |
| 2 | **Migrations reais** | **NOT_EXECUTED** | Pendente execução contra PostgreSQL 17 real (DDL/checksums cobertos estaticamente e por executor em memória) |
| 3 | **Persistência após restart** | **NOT_EXECUTED** *(em Docker + PG 17)* | Roteiro implementado em [validate-cloud-docker.sh](file:///e:/SubtitleMe/SubtitleMe/scripts/validate-cloud-docker.sh#L158-L177) (`restart postgres addon`) + [postgres-real.integration.test.ts](file:///e:/SubtitleMe/SubtitleMe/apps/stremio-addon/tests/postgres-real.integration.test.ts#L227-L265); aguarda execução Linux/Docker |
| 4 | **Docker Compose funcional** | **NOT_EXECUTED** | Aguarda Job 2 (`docker-compose-and-caddy-https`) em runner Linux |
| 5 | **Caddy validado** | **NOT_EXECUTED** | `caddy validate` aguarda execução no container `caddy:2-alpine`; [Caddyfile](file:///e:/SubtitleMe/SubtitleMe/deploy/caddy/Caddyfile) endurecido e checado estaticamente |
| 6 | **HTTPS funcional em `localhost`** | **NOT_EXECUTED** | Aguarda execução de `validate-cloud-docker.sh` passo `[7/10]` em Linux CI |
| 7 | **Rotação KEK com dados persistidos** | **NOT_EXECUTED** *(em PostgreSQL 17 real)* | **PASS** no teste de processo/HTTP em memória ([sprint32-4-authorization-and-audit.test.ts](file:///e:/SubtitleMe/SubtitleMe/apps/stremio-addon/tests/sprint32-4-authorization-and-audit.test.ts#L367-L524)); execução em PostgreSQL 17 real aguarda Job 1 |
| 8 | **Logs sem tokens** | **NOT_EXECUTED** *(logs reais Caddy/Compose)* | **PASS** em `redactSensitiveData` e testes Node; verificação nos access logs reais do Caddy aguarda Job 2 passo `[10/10]` |
| 9 | **Isolamento 2 usuários × 2 perfis em PostgreSQL** | **NOT_EXECUTED** *(contra PG 17 real)* | **PASS** em aplicação/HTTP/in-memory DB (`cloud-profile-isolation.test.ts`, `sprint32-3-hardening-validation.test.ts`, `sprint32-4-authorization-and-audit.test.ts`); execução contra PG 17 real aguarda Job 1 |
| 10 | **Companion local preservado** | **PASS** | Executado nativamente neste host Windows sem Postgres/Docker (`companion.test.ts` 4/4, `persistence.test.ts` 5/5, `persistence-security.test.ts` 11/11 com Windows Credential Manager, `windows-entrypoint-launcher.test.ts` 5/5, `local-file-source.test.ts` 4/4, `package-stremio-addon.test.ts` 6/6; `release-readiness.test.ts` com 1 skipped por `win32`) |

---

## 6. Riscos Restantes e Próximo Passo para Desbloqueio

- **Riscos restantes até execução real do CI:** confirmar comportamento de `caddy validate` sobre `format filter` + `route` no `caddy:2-alpine`, validar `Dockerfile` (`npm install --omit=dev`) em `node:22-slim`, validar locks `FOR UPDATE` e tipos SQL em `postgres:17-alpine` real, e confirmar `start-companion.sh` em Linux após remoção do CRLF.
- **Para executar a validação real imediatamente após sua autorização:**
  1. Autorizar o commit e push controlado dos arquivos das Sprints 32.1–32.4.1 para uma branch de revisão ou `main` em `origin` (`Marquinhus0/SubtitleMe`), **ou** clonar/copiar o workspace para um host Linux com Docker.
  2. No GitHub (`Actions -> Cloud Persistence & Docker Stack Validation`), acionar **Run workflow (`workflow_dispatch`)** na branch enviada e coletar os resultados dos 2 jobs (`PostgreSQL 17 Real Integration & Test Suite` e `Docker Compose, PostgreSQL 17 & Caddy Local HTTPS`).

**Trabalho interrompido conforme instrução. Nenhum commit, push, deploy ou alteração da Chrome Web Store foi realizado; `stash@{0}` e arquivos preexistentes permanecem preservados.**
