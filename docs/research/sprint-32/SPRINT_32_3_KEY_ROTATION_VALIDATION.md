# SubtitleMe — Sprint 32.3: KEK Rotation & Recovery Validation

**Data:** 06/12/2026  
**Veredito:** **`PASS`** *(auditoria detectou ausência de rotação transacional persistida no banco na Sprint 32.2; correção implementada e validada na Sprint 32.3 com dry-run, preflight de chave ausente, rollback e retomada pós-interrupção).*

---

## 1. Lacuna Identificada na Auditoria & Correção Aplicada

Na Sprint 32.2, [envelope-cipher.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/security/envelope-cipher.ts) possuía apenas os métodos puros `needsRotation()` e `rotateEnvelope()`, mas não havia camada transacional persistindo a re-criptografia dos envelopes no PostgreSQL.

**Correções implementadas na Sprint 32.3:**
1. **`EnvelopeCipher.canDecryptKeyId(keyId)`** ([envelope-cipher.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/security/envelope-cipher.ts)): verifica se o `keyId` existe no anel de chaves (`active` ou `retiredKeys`) e zera imediatamente a cópia do buffer.
2. **`listEncryptedKeyVersions()` e `rotateCredentialEnvelopes()`** ([repositories.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/cloud/repositories.ts), [pg-repositories.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/cloud/pg-repositories.ts)):
   - Executa lotes configuráveis (`batchSize`, `1..500`) dentro de `executor.transaction(...)` usando `SELECT ... FOR UPDATE` sobre `provider_credentials WHERE envelope_version IS NOT NULL AND ciphertext IS NOT NULL AND (key_id <> $1 OR envelope_version <> $2)`.
   - Re-cifra cada registro com DEK e IVs novos sob a KEK ativa preservando AAD `${userId}:${profileId}:${provider}`.
   - Atualiza todas as 8 colunas do envelope e `updated_at = NOW()`.
3. **`CloudProfileService.rotateAllStoredCredentials()`** ([cloud-profile-service.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/cloud/cloud-profile-service.ts)):
   - Executa preflight obrigatório verificando todas as versões em uso; se faltar qualquer chave em `retiredKeys`, aborta **antes** de gravar qualquer lote, preservando 100% das credenciais.
   - Suporta `dryRun: true` (diagnóstico somente leitura) e invalida caches de runtime em memória (`invalidateProfileRuntime()`) para cada `profileId` rotacionado.
4. **Suporte opcional de boot** ([index.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/index.ts)): `CLOUD_ROTATE_KEK_ON_BOOT=1` executa `rotateAllStoredCredentials()` na inicialização cloud registrando apenas contadores (`activeKeyId`, `rotated`, `alreadyCurrent`).

---

## 2. Casos Validados em Teste Automatizado

Em [sprint32-3-hardening-validation.test.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/tests/sprint32-3-hardening-validation.test.ts):
1. **Identificação de versão (`listEncryptedKeyVersions` / `dryRun`)**: agrupa contagem por `(keyId, envelopeVersion)`.
2. **Descriptografia com `retiredKeys`**: `kek-v2` ativa com `retiredKeys: { 'kek-v1': ... }` decifra registros antigos sem downtime.
3. **Falha fechada quando chave antiga está indisponível**: rotação com `kek-v2` sem `kek-v1` reporta `missingKeyIds: ['kek-v1']`, lança erro e mantém `3/3` credenciais intactas em `kek-v1` (zero perda).
4. **Recuperação após interrupção em meio à rotação**: simulação de crash transacional no Lote 2 (com `batchSize: 1`) faz `ROLLBACK` do Lote 2 mantendo `1` registro já comitado em `kek-v2` e `2` íntegros em `kek-v1`; a reexecução subsequente identifica `alreadyCurrentCount: 1`, `pendingBeforeRotation: 2`, rotaciona exatamente os `2` restantes de forma idempotente e permite remover `kek-v1` de `retiredKeys` em seguida com `3/3` descriptografias bem-sucedidas sob `kek-v2`.

---

## 3. Procedimento Operacional Recomendado de Rotação e Recuperação

1. Gerar a nova chave `kek-v2` offline (`openssl rand -base64 32 | tr -d '\r\n'`).
2. Fazer backup prévio do banco (`pg_dump`) mantendo backup offline seguro da `kek-v1`.
3. Montar:
   - `/run/secrets/subtitleme_kek` <- nova chave `kek-v2`
   - `CLOUD_KEK_ID=kek-v2`
   - `/run/secrets/cloud_retired_keks` (`CLOUD_RETIRED_KEKS_FILE`) <- JSON `{"kek-v1":"<chave-antiga>"}`
   - `CLOUD_ROTATE_KEK_ON_BOOT=1`
4. Reiniciar o container `addon` e confirmar no log `[SubtitleMe] Cloud KEK rotation completed: activeKeyId=kek-v2 rotated=<N> alreadyCurrent=0`.
5. **Em caso de interrupção/queda durante a rotação**: não remova `CLOUD_RETIRED_KEKS_FILE`; apenas reinicie o processo com a mesma configuração até `pendingBeforeRotation = 0` (cada lote não comitado sofre rollback automático no PostgreSQL e lotes já comitados são ignorados).
6. Somente após confirmar `0` registros pendentes para `kek-v1`, remova `CLOUD_RETIRED_KEKS_FILE` e `CLOUD_ROTATE_KEK_ON_BOOT=1` em deploy seguinte.
