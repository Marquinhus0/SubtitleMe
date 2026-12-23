# SubtitleMe — Sprint 32.4: KEK Operational Rotation Validation Report

**Data:** 06/12/2026  
**Branch / Commit Base:** `main` @ `3008320b2ab07c0a7b5b2c46a5e20c48413157df`  
**Status de Validação em Aplicação / Serviço / HTTP (Executor em Memória):** **PASS**  
**Status de Validação contra PostgreSQL 17 Real & Docker Secrets:** **NOT_EXECUTED** *(pendente execução Linux/CI)*

---

## 1. Cenário Validado em Execução Automatizada

Na Sprint 32.4, foi adicionado o teste end-to-end em [sprint32-4-authorization-and-audit.test.ts](file:///e:/SubtitleMe/SubtitleMe/apps/stremio-addon/tests/sprint32-4-authorization-and-audit.test.ts#L367-L524) (`Sprint 32.4 — End-to-End KEK Operational Rotation & Diagnostic Log Safety`) complementando [sprint32-3-hardening-validation.test.ts](file:///e:/SubtitleMe/SubtitleMe/apps/stremio-addon/tests/sprint32-3-hardening-validation.test.ts), e o mesmo roteiro foi incluído em [postgres-real.integration.test.ts](file:///e:/SubtitleMe/SubtitleMe/apps/stremio-addon/tests/postgres-real.integration.test.ts#L172-L265):

| Etapa do Ciclo Operacional (Seção 6) | Evidência Direta Observada no Teste | Status (`in-memory-pg`) | Status (`PostgreSQL 17 Real`) |
|---|---|---|---|
| 1. Criar credenciais com KEK inicial (`kek-v1`) | Grava SubDL BYOK (`DUMMY_SMOKE_SUBDL_KEY_V1_ONLY`) e OpenSubtitles v1 em 2 perfis com `kek-v1` | **PASS** | **NOT_EXECUTED** |
| 2–3. Reiniciar serviço e confirmar recuperação com `kek-v1` | Nova instância `CloudProfileService` (`svcRestartV1`) sem estado em memória descriptografa chave SubDL após restart | **PASS** | **NOT_EXECUTED** |
| 4–5. Configurar `kek-v2` + `retiredKeys: { 'kek-v1': kekV1 }` e rodar `dryRun` | `dryRun: true` identifica `pendingBeforeRotation: 2`, `missingKeyIds: []` (e falha fechada antes de gravar se chave antiga faltar) | **PASS** | **NOT_EXECUTED** |
| 6. Simular interrupção no lote 2 e executar retomada idempotente | Transação 1 comita `kek-v2`; falha no lote 2 faz rollback atômico do lote 2; retomada (`svcResume`) rotaciona apenas o restante (`rotatedCount: 1`, `alreadyCurrentCount: 1`) | **PASS** | **NOT_EXECUTED** |
| 7–9. Reiniciar servidor HTTP usando apenas `kek-v2` e confirmar entrega | Servidor HTTP `server3` sobe com `kek-v2` exclusivamente, `dryRun` retorna `pendingBeforeRotation: 0` e `versions: [{ keyId: 'kek-v2', envelopeVersion: 1, count: 2 }]`; `GET /u/:token/subtitles/movie/tt0133093.json` retorna `200 OK` com legenda dual descriptografada | **PASS** | **NOT_EXECUTED** |
| 10. Remover chave antiga apenas após confirmação | `kek-v1` removida de `svcFinal`; operação normal preservada | **PASS** | **NOT_EXECUTED** |

*Observação de segurança:* Nenhum segredo real foi utilizado — os testes geram material efêmero aleatório via `randomBytes(32)` e strings fictícias de fumaça (`DUMMY_SMOKE_SUBDL_KEY_V1_ONLY`, `DUMMY_SMOKE_OS_KEY`).

---

## 2. Procedimento Operacional Completo (Runbook de Produção / VPS)

Baseado na implementação verificada em [cloud-kek-provider.ts](file:///e:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/security/cloud-kek-provider.ts#L136-L192), [cloud-profile-service.ts](file:///e:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/cloud/cloud-profile-service.ts#L565-L639) e [index.ts](file:///e:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/index.ts#L479-L484):

1. **Backup prévio obrigatório**:
   - Realizar backup offline criptografado de `./deploy/secrets/subtitleme_kek` (`kek-v1`) e dump do banco PostgreSQL (`pg_data`). Nunca descartar `kek-v1` antes de concluir a etapa 6.
2. **Gerar a nova KEK (`kek-v2`) sem newline final**:
   ```bash
   openssl rand -base64 32 | tr -d '\r\n' > deploy/secrets/subtitleme_kek_v2
   chmod 600 deploy/secrets/subtitleme_kek_v2
   ```
3. **Montar as chaves antigas para leitura (`CLOUD_RETIRED_KEKS_FILE`)**:
   - Criar temporariamente um arquivo JSON mapeando `{ "kek-v1": "<MATERIAL_KEK_V1>" }` (ex.: `./deploy/secrets/retired_keks.json`, `chmod 600`) e montá-lo no serviço `addon` via `CLOUD_RETIRED_KEKS_FILE`.
   - Atualizar `CLOUD_KEK_ID=kek-v2` e apontar `deploy/secrets/subtitleme_kek` (ou `CLOUD_KEK_FILE`) para a nova KEK `kek-v2`.
4. **Executar rotação no boot (`CLOUD_ROTATE_KEK_ON_BOOT=1`)**:
   - Subir ou reiniciar o serviço `addon` com `CLOUD_ROTATE_KEK_ON_BOOT=1`.
   - `CloudProfileService.rotateAllStoredCredentials()` executa preflight validando que todos os `keyId` ativos no banco existem no provider (`canDecryptKeyId`), re-encripta os envelopes em lotes transacionais com `SELECT ... FOR UPDATE` e exibe no log:
     `[SubtitleMe] Cloud KEK rotation completed: activeKeyId=kek-v2 rotated=<N> alreadyCurrent=<M>`
   - Se ocorrer interrupção no meio do processo, reiniciar o container com as mesmas variáveis repete a operação de forma idempotente apenas para os envelopes ainda em `kek-v1`.
5. **Confirmar migração total antes da remoção**:
   - Validar em PostgreSQL que nenhum registro resta com o `key_id` antigo:
     ```sql
     SELECT key_id, envelope_version, COUNT(*)
     FROM provider_credentials
     WHERE envelope_version IS NOT NULL
     GROUP BY key_id, envelope_version;
     ```
   - Exigir que apenas `kek-v2` apareça na consulta.
6. **Descomissionar a KEK antiga**:
   - Remover `CLOUD_ROTATE_KEK_ON_BOOT=1` e `CLOUD_RETIRED_KEKS_FILE` da configuração, excluir `retired_keks.json` do host (mantendo backup histórico apenas em cofre offline se houver backups antigos do banco para restauração) e reiniciar `addon`.
   - Testar um endpoint Stremio `/u/:profileToken/subtitles/...` para confirmar descriptografia operacional apenas com `kek-v2`.
