# SubtitleMe — Sprint 32.3: Envelope Encryption Validation

**Data:** 06/12/2026  
**Veredito:** **`PASS`** (ciclo criptográfico completo, persistência de DEK encapsulada após reinicialização simulada de processo/servidor e falha fechada na ausência/invalidade de KEK validados em Node.js; execução contra daemon PostgreSQL 17 externo marcada separadamente em `SPRINT_32_3_POSTGRES_INTEGRATION.md`).

---

## 1. Auditoria Obrigatória do Fluxo Criptográfico

Inspeção de [envelope-cipher.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/security/envelope-cipher.ts), [cloud-kek-provider.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/security/cloud-kek-provider.ts), [pg-repositories.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/cloud/pg-repositories.ts) e [migrations.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/cloud/migrations.ts):

| Requisito Auditado | Evidência Verificada em Código | Status |
|---|---|---|
| **Geração de DEK aleatória** | `randomBytes(32)` (256 bits) gerada por chamada de `encryptSecret()`; nunca reutilizada entre credenciais ou operações (`envelope-cipher.ts:99`) | **PASS** |
| **Criptografia AES-256-GCM** | `createCipheriv('aes-256-gcm', dek, iv, { authTagLength: 16 })` para payload e `createCipheriv('aes-256-gcm', kek.keyBytes, dekIv, { authTagLength: 16 })` para wrapping da DEK (`envelope-cipher.ts:103-118`) | **PASS** |
| **IV exclusivo** | `iv = randomBytes(12)` para o payload e `dekIv = randomBytes(12)` distinto para a DEK (`envelope-cipher.ts:102,113`) | **PASS** |
| **Authentication Tag** | Tags de 16 bytes (`authTag` e `dekTag`) autenticadas na decifragem e verificadas em comprimento exato via `decodeBase64Exact()` | **PASS** |
| **AAD vinculado a `userId:profileId:provider`** | `buildCredentialAad()` valida ausência de vazio e `:` e injeta `${userId}:${profileId}:${provider}` no payload e `dek:v${envelopeVersion}:${keyId}:${credentialAadStr}` no wrap da DEK (`envelope-cipher.ts:44-62`) | **PASS** |
| **Proteção da DEK pela KEK** | DEK cifrada exclusivamente pela KEK ativa obtida de `CloudKekProvider`; zero dependência de memória temporária entre boot/requests (`finally { dek.fill(0); kek.keyBytes.fill(0); }`) | **PASS** |
| **Persistência da DEK protegida** | Tabela `provider_credentials` persiste `envelope_version`, `key_id`, `encrypted_dek`, `dek_iv`, `dek_tag`, `ciphertext`, `iv` e `auth_tag` com `CONSTRAINT chk_provider_credentials_envelope_complete` | **PASS** |
| **Recuperação da DEK na descriptografia** | `decryptSecret()` busca `kekProvider.getKeyById(envelope.keyId)`, autentica `dekTag` com wrapping AAD, recupera a DEK em buffer efêmero, decifra o payload validando `authTag` e zera ambos os buffers | **PASS** |
| **Versionamento do envelope** | `CURRENT_ENVELOPE_VERSION = 1`; envelopes com versão não suportada são rejeitados com `CryptoIntegrityError ('INVALID_ENVELOPE')` | **PASS** |

---

## 2. Validação de Reinicialização Completa e Falha Fechada (*Fail-Closed*)

Adicionado em [sprint32-3-hardening-validation.test.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/tests/sprint32-3-hardening-validation.test.ts):
1. **Ciclo completo entre processos/servidores isolados (`Process 1 -> Restart -> Process 2`)**:
   - Servidor 1 cifra e salva chave BYOK da SubDL sob `kek-v1`, confirma que a linha persistida no banco contém `encrypted_dek`, `dek_iv`, `dek_tag`, `iv`, `auth_tag`, `key_id='kek-v1'`, `envelope_version=1` e **zero texto puro**, e em seguida fecha o servidor e executa `kek1.zeroize()`.
   - Servidor 2 inicia com instâncias inteiramente novas de `StaticCloudKekProvider`, `EnvelopeCipher`, `CloudProfileService` e `startStremioAddonServer` lendo os mesmos dados persistidos e atende `/u/:profileToken/subtitles/movie/tt0133093.json` usando a chave recuperada da DEK protegida pela KEK externa.
2. **KEK ausente / inválida / zerada / incorreta**:
   - `Process 3` com `kek-v1` incorreta lança `CryptoIntegrityError` em `resolveExecutionContextByToken()` sem qualquer fallback em texto puro.
   - `dist/index.mjs` em `SERVER_MODE=cloud` + `SUBTITLEME_PERSISTENCE=1` sem KEK falha com código de saída `1` (`Fatal startup error: Cloud KEK not available...`, coberto por [cloud-infrastructure.test.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/tests/cloud-infrastructure.test.ts)).
   - `loadCloudKekProviderFromEnv()` rejeita arquivo ausente, comprimento `!= 32 bytes` e chave all-zero (`CloudKekError`, coberto por [cloud-persistence-security.test.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/tests/cloud-persistence-security.test.ts)).
