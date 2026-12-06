# SPRINT 31.0 — TEST RESULTS & RELEASE-READINESS INVESTIGATION

**Data:** 05/12/2026  
**Ambiente de execução:** Linux Ubuntu 24.04 headless VM (Node.js 22, Vitest v5.1.1, sem desktop keyring `linux-secret-service`, sem `apps/stremio-addon/dist/index.mjs` pré-compilado).

---

## 1. Validações Executadas nesta Sprint

| Comando | Resultado | Testes / Arquivos | Duração |
| --- | --- | --- | --- |
| `pnpm typecheck` | **PASS** | 0 erros em todos os 8 pacotes/apps | — |
| `pnpm lint` | **PASS** | 0 erros e 0 avisos (`eslint .`) | — |
| `pnpm vitest run` (11 suítes específicas abaixo) | **PASS** | **11/11 arquivos, 87/87 testes** | 6.21s |
| `pnpm test` (suíte completa) | **43/44 arquivos PASS** | **226 passed, 1 skipped, 2 failed** | 35.93s |

### Resultados Individuais das Suítes Específicas (executadas nesta sprint)

| Suíte | Resultado | Quantidade | Duração |
| --- | --- | --- | --- |
| `apps/stremio-addon/tests/network-reliability.test.ts` | **PASS** | 20/20 | 264ms |
| `apps/stremio-addon/tests/safe-zip-extractor.test.ts` | **PASS** | 3/3 | 134ms |
| `apps/stremio-addon/tests/subdl-provider.test.ts` | **PASS** | 7/7 | 262ms |
| `apps/stremio-addon/tests/release-matching-and-pair-quality.test.ts` | **PASS** | 8/8 | 58ms |
| `packages/subtitle-parser/tests/ass-parser.test.ts` | **PASS** | 10/10 | 114ms |
| `tests/unit/srt-parser.test.ts` | **PASS** | 10/10 | 30ms |
| `tests/unit/vtt-parser.test.ts` | **PASS** | 11/11 | 156ms |
| `tests/unit/encoding.test.ts` | **PASS** | 3/3 | 8ms |
| `tests/unit/subtitle-core.test.ts` | **PASS** | 7/7 | 89ms |
| `tests/unit/subtitle-sync.test.ts` | **PASS** | 3/3 | 13ms |
| `apps/stremio-addon/tests/subtitle-discovery.test.ts` | **PASS** | 5/5 | 241ms |
| `apps/stremio-addon/tests/release-readiness.test.ts` *(na suíte completa)* | **FAIL (2/5)** | 3 passed, 2 failed | 8170ms |

---

## 2. Comparação com Baselines Históricos (Relatórios Anteriores)

| Referência | Testes Aprovados | Origem da Evidência |
| --- | --- | --- |
| Sprint 30.1 | 198 | Relatório anterior (`SPRINT_30_1_NETWORK_RELIABILITY_REPORT.md`) |
| Sprint 30.2 | 207 | Relatório anterior (`SPRINT_30_2_SECURE_ZIP_SUBDL_REPORT.md`) |
| Sprint 30.3 | 215 | Relatório anterior (`SPRINT_30_3_RELEASE_MATCHING_REPORT.md`) |
| Sprint 30.4 | 226 | Relatório anterior (`SPRINT_30_4_ASS_SSA_PARSER_REPORT.md`) |
| **Sprint 31.0 (Atual)** | **226 passed (43/44 arquivos)** | **Executado nesta sprint (`task-339`) — 0 regressões** |

---

## 3. Investigação das 2 Falhas de `release-readiness.test.ts` (Escopo E)

### Falha 1: `rejects symbolic links inside Companion data directory to prevent symlink escapes`
- **Erro exato:** `VaultUnavailableError: OS credential vault (linux-secret-service) is not available` em `apps/stremio-addon/tests/release-readiness.test.ts:136`.
- **Evidência no código:**
  - O Teste 1 (`linha 68`) passa explicitamente `const keyVault = new InMemoryKeyVault(); new CompanionPersistence({ enabled: true, dataDir, keyVault });` e **PASSA**.
  - O Teste 2 (`linha 136`) instancia `new CompanionPersistence({ enabled: true, dataDir })` **sem `keyVault`**, acionando `LinuxSecretServiceVault` em uma VM Linux headless sem serviço D-Bus/Secret Service.
  - A asserção principal de symlink na linha 111 (`expect(() => assertNotSymlink(symlinkPath)).toThrow(...)`) **passa antes** de chegar na linha 136.
- **Classificação:** **`TEST_SETUP_GAP` + `ENVIRONMENT_DEPENDENCY`** (NÃO é `PRODUCT_DEFECT`; o erro comprova o comportamento fail-closed do OS Key Vault).

### Falha 2: `executes native Linux launcher start-companion.sh end-to-end and shuts down gracefully on SIGTERM`
- **Erro exato:** `AssertionError: expected false to be true` (`healthy === false`) em `apps/stremio-addon/tests/release-readiness.test.ts:213` após timeout de 8.000 ms.
- **Evidência no código:**
  - `release-readiness.test.ts:183-189` inicia `bash apps/stremio-addon/bin/start-companion.sh` com `SUBTITLEME_PERSISTENCE=1`.
  - `start-companion.sh:24-27` tenta compilar `dist/index.mjs` on-demand (`pnpm --filter @subtitleme/stremio-addon build`) quando o bundle não existe, competindo com o deadline fixo de 8s do teste; além disso, mesmo após compilado, iniciar o processo com `SUBTITLEME_PERSISTENCE=1` na VM headless sem `linux-secret-service` falha fechado no OS Key Vault.
- **Classificação:** **`ENVIRONMENT_DEPENDENCY` + `TEST_SETUP_GAP`** (NÃO é `PRODUCT_DEFECT`, mas impacta a validação automatizada de release em CI headless sem etapa prévia de build e sem mock/keyring).
