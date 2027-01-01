# SubtitleMe — Sprint 32.9.3: Docker Clean Build & Operational Hardening Report

- **Repositório:** `Marquinhus0/SubtitleMe`
- **Branch:** `integration/sprint-32-cloud`
- **Pull Request:** `#4`
- **Baseline commit (HEAD):** `3df72410ecee86de780139e48c7eaa5f53370e32`
- **Runs de referência (baseline):**
  - Push Run: `53081011185` (Job 1 **PASS** em `1m 13s`, Job 2 **FAIL** em `23s`)
  - Pull Request Run: `53081015298` (Job 1 **PASS** em `1m 11s`, Job 2 **FAIL** em `24s`)
  - Confirmado em ambos os runs: **52/52 arquivos**, **277 testes aprovados, 1 skipped**, **PostgreSQL 17 real: 4/4 testes aprovados** (**R329-02** e **R329-03** já homologados).
- **Escopo:** Trabalho exclusivamente local (zero commits, zero pushes, zero merge/auto-merge, zero deploy).

---

## 1. Causa Raiz e Correções Aplicadas

### R329-08 — Build Docker em ambiente limpo (`Dockerfile`)
- **Causa raiz comprovada:**
  Na linha 32 do `Dockerfile`, `pnpm --filter @subtitleme/stremio-addon deploy --prod --ignore-scripts --offline /app/standalone` falhou no builder Linux limpo com `ERR_PNPM_META_FETCH_FAIL` / `ERR_PNPM_NO_OFFLINE_META` para `content-disposition@0.5.4` (push) e `has-flag@3.0.0` (PR). Em um ambiente sem cache prévio, `pnpm install --frozen-lockfile --ignore-scripts` baixa os tarballs diretamente pelo hash `integrity` de `pnpm-lock.yaml` **sem** popular o cache de metadados JSON (packuments) exigido por `pnpm deploy --offline` para re-resolver um lockfile standalone.
- **Alternativas avaliadas:**
  1. Remover `--offline` do `pnpm deploy`: descartada por não comprovar isolamento determinístico nem impedir fetch adicional de metadados em tempo de deploy.
  2. Retornar a `npm install --omit=dev` sem lockfile: explicitamente proibida.
  3. **Adotada — Stage dedicado `prod-deps`:** executar `pnpm install --filter @subtitleme/stremio-addon... --prod --frozen-lockfile --ignore-scripts` em um stage limpo `node:22-slim AS prod-deps`, copiando para o `runner` apenas `/app/package.json`, `/app/pnpm-workspace.yaml`, `/app/node_modules`, `/app/apps/stremio-addon/package.json`, `/app/apps/stremio-addon/node_modules` e o bundle `/app/apps/stremio-addon/dist/index.mjs` com `--chown=node:node`.
- **Garantias preservadas:**
  - `pnpm-lock.yaml` estrito via `--frozen-lockfile` (zero drift de versão).
  - Overrides de segurança (`router>path-to-regexp: 0.1.13` e `external-editor>tmp: 0.2.7`) preservados.
  - Zero `devDependencies` (`vitest`, `eslint`, `typescript`, `@types/pg`) no `runner`.
  - `USER node`, `WORKDIR /app/apps/stremio-addon`, `read_only: true` e `HEALTHCHECK` em `/ready`.
- **Verificação adicionada em `scripts/validate-cloud-docker.sh`:**
  - Checa ausência de `vitest`, `eslint`, `typescript` e `@types/pg` em `/app/node_modules` e `/app/apps/stremio-addon/node_modules`.
  - Checa presença explícita de `path-to-regexp@0.1.13` e `tmp@0.2.7` em `/app/node_modules/.pnpm`.

### R329-09 — Permissões da KEK na rotação operacional (`scripts/validate-cloud-docker.sh`)
- **Causa raiz comprovada:**
  O workflow define `deploy/secrets/subtitleme_kek` com proprietário `1000:1000` e modo `0400`. O bloco `[9b/10]` do script tentava sobrescrever o arquivo diretamente via redirecionamento shell (`printf ... > deploy/secrets/subtitleme_kek`) e suprimia falhas de `chown` com `|| true`.
- **Correção aplicada:**
  - Implementado helper `write_secret_atomic`:
    1. Cria arquivo temporário com `umask 077 && mktemp "${target}.tmp.XXXXXX"` (nunca legível por outros).
    2. Escreve o conteúdo e aplica `chmod 400 "$tmp"`.
    3. Quando `id -u != 1000`, executa `sudo chown 1000:1000 "$tmp"` e `sudo mv -f "$tmp" "$target"` **sem** `|| true` (falha fechada em qualquer erro de permissão/propriedade).
  - Substituído `up -d addon` por `up -d --force-recreate addon` tanto na rotação para `kek-v2` quanto no retorno ao `docker-compose.yml` base (garantindo que o bind-mount de arquivo único sempre carregue o novo inode e desmonte `subtitleme_retired_keks`).
  - Removido fallback silencioso ao ler a KEK v1 e validado que `OLD_KEK_VALUE` não está vazio antes de criar o arquivo de chaves aposentadas.
  - Remoção limpa de `deploy/secrets/subtitleme_retired_keks` sem `|| true`.

### R329-10 — Estabilização da sequência TLS (`scripts/validate-cloud-docker.sh`)
- **Causa raiz comprovada:**
  O teste negativo `curl` (esperando exit code `60`) era executado imediatamente após exportar `root.crt`, **antes** de confirmar que o endpoint HTTPS do Caddy já estava servindo `200` com `--cacert`.
- **Correção aplicada — sequência determinística:**
  1. Aguardar container Caddy e existência de `/data/caddy/pki/authorities/local/root.crt`.
  2. Exportar apenas o certificado público `root.crt` para arquivo temporário (removido no `trap EXIT`).
  3. Confirmar HTTP `200` em `${HTTPS_ORIGIN}/health` usando `curl --cacert "$CADDY_ROOT_CA"`.
  4. Executar o teste negativo (`curl` sem `--cacert` e sem `-k`) contra `${HTTPS_ORIGIN}/health`.
  5. Exigir especificamente exit code `60` (falha de validação de certificado, não erro de rede/indisponibilidade).

---

## 2. Preservação de Funcionalidade Homologada

Nenhuma alteração foi feita em:
- Migrations `001` e `002` (`apps/stremio-addon/src/cloud/migrations.ts`)
- Bloqueio transacional de tokens (`FOR UPDATE`) e integridade referencial multiusuário (`pg-repositories.ts`, `repositories.ts`, `cloud-profile-service.ts`)
- Envelope Encryption, autorização zero-trust, Companion local ou rotas públicas do Stremio
- `deploy/caddy/Caddyfile` ou `deploy/docker-compose.kek-rotation.yml`

---

## 3. Diff Resumido

`git diff --stat` (**4 arquivos modificados**, `+89 / -37`, além deste relatório):
- `Dockerfile` (`+36 / -?`): stage dedicado `prod-deps` com `pnpm install --filter @subtitleme/stremio-addon... --prod --frozen-lockfile --ignore-scripts`.
- `scripts/validate-cloud-docker.sh`: sequência TLS estabilizada (R329-10), verificação de devDependencies + overrides no container (R329-08), e `write_secret_atomic` + `--force-recreate addon` sem `|| true` (R329-09).
- `apps/stremio-addon/tests/cloud-infrastructure.test.ts`: asserção estática atualizada para `--prod --frozen-lockfile --ignore-scripts`.
- `apps/stremio-addon/tests/cloud-profile-isolation.test.ts`: asserção estática atualizada para `pnpm install --filter @subtitleme/stremio-addon... --prod --frozen-lockfile --ignore-scripts`.

---

## 4. Resultados das Verificações

| Verificação | Status | Evidência / Motivo |
|---|---|---|
| Typecheck completo (9 pacotes) | **PASS** | `corepack.cmd pnpm -r --if-present typecheck` — exit 0 |
| Build `@subtitleme/stremio-addon` | **PASS** | `dist/index.mjs` (`529.18 kB │ gzip: 126.41 kB`) — exit 0 |
| ESLint (`apps packages tests scripts`) | **PASS** | Exit 0 (0 erros / 0 warnings) |
| Vitest completo local | **PASS** | `51 passed \| 1 skipped (52)`, `273 passed \| 5 skipped (278)` — exit 0 |
| Regressão Companion & Windows Credential Manager | **PASS** | `persistence-security.test.ts` (11/11, round-trip real em `5181ms`) |
| `git diff --check` | **PASS** | Exit 0 (sem erros de whitespace) |
| PostgreSQL 17 real (R329-02 / R329-03) | **NOT_EXECUTED** (neste turno) | Já **VERIFIED** (4/4 PASS) nos Runs `53081011185` e `53081015298` e nenhum código de DB/migration foi alterado |
| Docker build com cache limpo (R329-08) | **NOT_EXECUTED** | `docker` indisponível no host Windows |
| Docker Compose + Caddy validate (R329-01/05/07) | **NOT_EXECUTED** | `docker` / `caddy` indisponíveis no host Windows |
| HTTPS com CA verificável + exit 60 (R329-10) | **NOT_EXECUTED** | Requer stack Caddy em Linux CI |
| Rotação operacional de KEK (R329-09) | **NOT_EXECUTED** | Requer Docker Compose em Linux CI |

---

## 5. Riscos Residuais

1. **Validação real em Docker/Linux pendente:** O novo stage `prod-deps` no `Dockerfile`, o `write_secret_atomic` + `--force-recreate` e a nova ordem TLS ainda precisam executar no job `Docker Compose, PostgreSQL 17 & Caddy Local HTTPS` do GitHub Actions.
2. **Symlinks `workspace:*` no `runner`:** Embora o bundle `dist/index.mjs` já incorpore `@subtitleme/shared-types`, `@subtitleme/subtitle-core` e `@subtitleme/subtitle-parser` via Vite (não os importando em runtime), a execução real do container confirmará que `node dist/index.mjs` inicializa limpo sem os diretórios de origem.

---

## 6. Parecer GO / NO-GO

**NO-GO para merge imediato em `main`** e **GO para solicitar autorização de commit/push em `integration/sprint-32-cloud`**.

Todas as 3 falhas reais (**R329-08**, **R329-09** e **R329-10**) foram corrigidas localmente com impacto mínimo (4 arquivos) e **zero regressões** nos testes locais. O próximo passo recomendado é autorizar commit + push na branch `integration/sprint-32-cloud` para confirmar **PASS** nos dois jobs Linux da PR `#4`.
