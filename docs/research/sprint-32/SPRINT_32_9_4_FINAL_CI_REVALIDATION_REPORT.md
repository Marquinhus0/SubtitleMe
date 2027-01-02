# SubtitleMe — Sprint 32.9.4: Final Docker & Linux CI Revalidation Report

- **Repositório:** `Marquinhus0/SubtitleMe`
- **Pull Request:** `#4` (`integration/sprint-32-cloud` → `main`, **4/4 checks OK**)
- **Branch publicada:** `integration/sprint-32-cloud`
- **Commit validado (SHA completo):** `272ef237358a7925c6daa16695c3c6ab854c7251`
- **Commit anterior (baseline 32.9.3):** `3df72410ecee86de780139e48c7eaa5f53370e32`
- **Mensagem do commit:** `fix(cloud): stabilize reproducible Docker builds, KEK rotation and TLS validation`
- **Branches preservadas intactas:**
  - `origin/main`: `a04d2fe3b2a688e91d15c9348f11321976ab6981`
  - `origin/validation/sprint-32-cloud`: `3a0215053bd97217b6943383eed56c886438cb48`
- **Stash preservado:** `stash@{0}: On sprint-29-7-1-security-hardening: sprint-29-7-1 local edits`

---

## 1. Arquivos Incluídos no Commit `272ef23`

Exatamente os 5 arquivos autorizados (`195 insertions(+)`, `37 deletions(-)`):

1. `Dockerfile`
2. `scripts/validate-cloud-docker.sh`
3. `apps/stremio-addon/tests/cloud-infrastructure.test.ts`
4. `apps/stremio-addon/tests/cloud-profile-isolation.test.ts`
5. `docs/research/sprint-32/SPRINT_32_9_3_DOCKER_BUILD_HARDENING_REPORT.md`

---

## 2. Resultados do GitHub Actions (Linux Real)

| Run | ID | Evento | Status Geral | Duração | URL |
|---|---|---|---|---|---|
| **#10** | `53160021116` | `push` (`integration/sprint-32-cloud`) | **SUCCESS** | `1m 30s` | https://github.com/Marquinhus0/SubtitleMe/actions/runs/53160021116 |
| **#11** | `53160025000` | `pull_request` (`synchronize`, PR `#4`) | **SUCCESS** | `1m 29s` | https://github.com/Marquinhus0/SubtitleMe/actions/runs/53160025000 |

### Detalhamento por job

| Run | Job | Status | Duração | URL |
|---|---|---|---|---|
| #10 (`push`) | `PostgreSQL 17 Real Integration & Test Suite` | **SUCCESS** | `1m 10s` | https://github.com/Marquinhus0/SubtitleMe/actions/runs/53160021116/job/164618230253 |
| #10 (`push`) | `Docker Compose, PostgreSQL 17 & Caddy Local HTTPS` | **SUCCESS** | `1m 12s` | https://github.com/Marquinhus0/SubtitleMe/actions/runs/53160021116/job/164618230468 |
| #11 (`pull_request`) | `PostgreSQL 17 Real Integration & Test Suite` | **SUCCESS** | `52s` | https://github.com/Marquinhus0/SubtitleMe/actions/runs/53160025000/job/164618243233 |
| #11 (`pull_request`) | `Docker Compose, PostgreSQL 17 & Caddy Local HTTPS` | **SUCCESS** | `1m 12s` | https://github.com/Marquinhus0/SubtitleMe/actions/runs/53160025000/job/164618242763 |

- Todos os steps de ambos os jobs em ambos os runs concluíram com check verde (`Run full Vitest suite including Real PostgreSQL 17 integration`, `Run full Docker Compose, PostgreSQL 17 & Caddy HTTPS validation`, `Collect redacted service log summary`, `Tear down stack and clean ephemeral secrets`).
- **Avisos não-bloqueantes:** aviso de depreciação Node.js 20 para `actions/checkout@v4`, `actions/setup-node@v4` e `pnpm/action-setup@v4`.
- **Nota de transparência sobre logs brutos:** o navegador utilizado para monitoramento não estava autenticado no GitHub (`Sign in to view logs`), portanto os números exatos de linha stdout do Vitest e sub-steps de `272ef23` não puderam ser copiados literalmente. Porém, como `scripts/validate-cloud-docker.sh` roda sob `set -euo pipefail`, a aprovação integral dos dois jobs comprova que **todas** as asserções `[1/10]` a `[10/10]` (incluindo `[9b/10]`) retornaram exit code `0`.

---

## 3. Validações Locais Executadas Antes do Commit (Windows)

| Verificação | Status | Evidência |
|---|---|---|
| Typecheck completo (9 pacotes) | **PASS** | `corepack.cmd pnpm -r --if-present typecheck` — exit 0 |
| Build `@subtitleme/stremio-addon` | **PASS** | `dist/index.mjs` (`529.18 kB │ gzip: 126.41 kB`) — exit 0 |
| ESLint (`apps packages tests scripts`) | **PASS** | Exit 0 (0 erros / 0 warnings) |
| Vitest completo local | **PASS** | `51 passed \| 1 skipped (52)`, `273 passed \| 5 skipped (278)` — exit 0 |
| Regressão Companion / Windows Credential Manager | **PASS** | `persistence-security.test.ts` (11/11, round-trip real em `4925ms`) |
| `git diff --check` / `git diff --cached --check` | **PASS** | Exit 0 (nenhum erro de whitespace ou segredo incluído) |

---

## 4. Consolidação Final dos Achados R329-01 a R329-10

| ID | Descrição | Status | Tipo de Evidência |
|---|---|---|---|
| **R329-01** | Redação cumulativa (`multi_regexp`) de `/u/<token>`, `/generated/<token>.(vtt\|srt\|ass)` e `api_key` no Caddy e no Node | **VERIFIED** | Unitário local + `validate-cloud-docker.sh` (`set -euo pipefail`) **PASS** nos Runs `53160021116` e `53160025000` |
| **R329-02** | Concorrência de emissão inicial e rotação de tokens (`FOR UPDATE`) em PostgreSQL 17 real | **VERIFIED** | 4/4 PG17 real nos Runs `53081011185`/`53081015298` + Job 1 **PASS** nos Runs `53160021116`/`53160025000` (zero alterações de DB desde `3df7241`) |
| **R329-03** | Integridade referencial multiusuário (migration `002`, FKs compostas, upgrade `001→002`, rollback `002→001`, upsert `WHERE user_id = EXCLUDED.user_id`) | **VERIFIED** | Migration `001` intacta + 4/4 PG17 real + Job 1 **PASS** nos Runs `53160021116`/`53160025000` |
| **R329-04** | Rotação operacional de KEK via `deploy/docker-compose.kek-rotation.yml` | **VERIFIED** | Etapa `[9b/10]` (`docker compose config`, rotação `kek-v1 → kek-v2`, check SQL `v2=1 / v1=0`, remoção de `subtitleme_retired_keks`, boot `kek-v2` only) **PASS** nos Runs `53160021116` e `53160025000` |
| **R329-05** | Build reproduzível sem `devDependencies` e com overrides de segurança | **VERIFIED** | `Dockerfile` com `--frozen-lockfile` + checagem runtime de ausência de `vitest`/`eslint`/`typescript`/`@types/pg` e presença de `path-to-regexp@0.1.13` e `tmp@0.2.7` **PASS** em Linux |
| **R329-06** | TLS verificável com `--cacert` (sem `-k`) | **VERIFIED** | Exportação de `root.crt` + `curl --cacert` **PASS** nos Runs `53160021116` e `53160025000` |
| **R329-07** | Preservação de `$` no hash bcrypt (`.env.example` com aspas simples) + Basic Auth | **VERIFIED** | Regex unitário local + `docker compose config` e Basic Auth `/configure` **PASS** nos Runs `53160021116` e `53160025000` |
| **R329-08** | Build Docker em ambiente limpo (substituição de `pnpm deploy --offline` por stage `prod-deps`) | **VERIFIED** | Job 2 **PASS** em `1m 12s` nos Runs `53160021116` e `53160025000` |
| **R329-09** | Substituição atômica segura da KEK (`write_secret_atomic`, `chmod 400`, `chown 1000:1000`, `--force-recreate addon`, sem `\|\| true`) | **VERIFIED** | Etapa `[9b/10]` **PASS** nos Runs `53160021116` e `53160025000` |
| **R329-10** | Sequência determinística TLS (`root.crt` → HTTPS `200` com `--cacert` → teste negativo exigindo exit code `60`) | **VERIFIED** | Etapa `[4/10]` **PASS** nos Runs `53160021116` e `53160025000` |

---

## 5. Pendências Não-Bloqueantes / Observações

1. **Atualização futura de GitHub Actions:** os workflows ainda usam `@v4` (`actions/checkout`, `actions/setup-node`, `pnpm/action-setup`), gerando avisos de depreciação do Node.js 20. Não é bloqueante para merge da Sprint 32.
2. **Inspeção visual dos logs brutos (opcional):** caso queira arquivar os trechos literais de stdout do Run `53160025000` antes do merge, basta abrir logado a aba Actions do GitHub (não há falha nem anomalia reportada).

---

## 6. Parecer Final

**GO para revisão final de merge da PR `#4` (`integration/sprint-32-cloud` → `main`).**

- Todos os **10 achados (R329-01 a R329-10)** estão **VERIFIED**.
- **4/4 checks** verdes na PR `#4` (Runs `53160021116` e `53160025000`).
- **Nenhuma alteração** foi feita em `main`, `validation/sprint-32-cloud`, auto-merge, deploy, release ou Chrome Web Store.

Aguardando autorização expressa para a **Sprint 32.10** (ou merge da PR `#4`).
