# SubtitleMe — Sprint 32.2: Encryption Design (Envelope Encryption AES-256-GCM)

## 1. Visão Geral

Todas as credenciais sensíveis de provedores no modo cloud (`opensubtitles_v1` API key/bearer token, `subdl` BYOK API key e `subtitle_sync` manifest URL privada) são protegidas via **Envelope Encryption em duas camadas com `AES-256-GCM`** antes de serem persistidas no PostgreSQL.

Implementação:
- Provedor de KEK: [cloud-kek-provider.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/security/cloud-kek-provider.ts)
- Cifra de Envelope: [envelope-cipher.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/security/envelope-cipher.ts)
- Erros de integridade reutilizados de [data-cipher.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/security/data-cipher.ts) (`CryptoIntegrityError`)

---

## 2. Hierarquia de Chaves (KEK / DEK)

1. **KEK (Key Encryption Key — 256 bits / 32 bytes)**:
   - Fornecida exclusivamente por segredo montado externo (`/run/secrets/subtitleme_kek`, `CLOUD_KEK_FILE` / `KEK_FILE`, ou fallback controlado em ambiente de teste).
   - Formatos aceitos por `parseKekMaterial()`: hex de 64 caracteres ou base64/base64url que decodifique exatamente 32 bytes.
   - Rejeita chaves ausentes, com tamanho inválido ou compostas integralmente por bytes zero (`CloudKekError`).
   - **Nunca** é gravada no PostgreSQL, retornada por rotas HTTP, embutida em URLs ou registrada em logs.
   - Ausência ou invalidade da KEK no modo cloud persistente provoca **falha fechada no boot** (*fail-closed*, zero fallback para texto puro).

2. **DEK (Data Encryption Key — 256 bits / 32 bytes por operação)**:
   - Gerada via `randomBytes(32)` exclusivamente a cada chamada de `encryptSecret()`.
   - Nunca reutilizada entre perfis, provedores ou atualizações de chave.
   - Zera buffers temporários (`dek.fill(0)`, `kek.keyBytes.fill(0)`) em blocos `finally` após cifrar/decifrar.

---

## 3. Estrutura do Envelope Versionado (`envelopeVersion = 1`)

Cada registro com segredo em `provider_credentials` armazena:

| Campo | Tamanho / Codificação | Propósito |
|---|---|---|
| `envelope_version` | `INTEGER` (`1`) | Versão do formato do envelope para migrações futuras |
| `key_id` | `TEXT` (ex.: `kek-v1`) | Identificador da KEK que encapsulou a DEK |
| `encrypted_dek` | Base64 (`32 bytes`) | DEK cifrada com a KEK em `AES-256-GCM` |
| `dek_iv` | Base64 (`12 bytes` / 96 bits) | IV único para encapsulamento da DEK |
| `dek_tag` | Base64 (`16 bytes` / 128 bits) | Auth Tag GCM da DEK encapsulada |
| `ciphertext` | Base64 | Payload JSON UTF-8 cifrado com a DEK em `AES-256-GCM` |
| `iv` | Base64 (`12 bytes` / 96 bits) | IV único para o payload |
| `auth_tag` | Base64 (`16 bytes` / 128 bits) | Auth Tag GCM do payload |

---

## 4. Binding Criptográfico com AAD (`userId:profileId:provider`)

Ambas as camadas autenticam dados associados (AAD — *Additional Authenticated Data*):
- **AAD do Payload**: `${userId}:${profileId}:${provider}` produzido por `buildCredentialAad()`, validando que nenhum segmento esteja vazio ou contenha `:` (bloqueando injeção de delimitador).
- **AAD do Encapsulamento da DEK**: `dek:v${envelopeVersion}:${keyId}:${userId}:${profileId}:${provider}`.

Impacto de segurança:
- A AAD esperada é **sempre recalculada dinamicamente a partir do contexto ativo (`userId`, `profileId`, `provider`)** na leitura.
- Se um atacante com acesso direto ao PostgreSQL copiar ou transplantar os campos criptografados da linha de um Perfil A para o Perfil B (ou entre usuários/provedores diferentes), o `createDecipheriv` falha a verificação da Tag GCM e lança `CryptoIntegrityError ('AUTHENTICATION_FAILED')`.

---

## 5. Rotação de Chaves e Preparação para KMS Futuro

- **Key Ring em processo (`StaticCloudKekProvider`)**: Aceita `retiredKeys` (`CLOUD_RETIRED_KEKS_FILE` / `CLOUD_RETIRED_KEKS`) mapeando `keyId` antigos para permitir decifragem sem downtime durante rotação de KEK.
- **`EnvelopeCipher.needsRotation()` e `rotateEnvelope()`**: Identificam envelopes cujo `keyId` difere de `CLOUD_KEK_ID` ativo e re-cifram com nova DEK e novos IVs sob a KEK ativa.
- **Abstração `CloudKekProvider`**: Define um contrato mínimo (`getActiveKey()`, `getKeyById()`, `getActiveKeyId()`). Futuras integrações com KMS externo (AWS KMS, GCP Cloud KMS ou HashiCorp Vault) podem implementar diretamente `CloudKekProvider` (ou envolver chamadas assíncronas no repositório) sem alterar schema de banco, AAD ou serviços de provedor. Nenhuma dependência de SDK de KMS externo foi introduzida nesta sprint.
