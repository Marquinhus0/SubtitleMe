# SPRINT 32.0 — PERSISTENCE, SECURITY, KEY VAULT & MULTI-TENANCY AUDIT

**Data:** 06/12/2026  
**Modo de Execução:** `STRICT READ-ONLY AUDIT`  
**Escopo:** Inventário completo de persistência, auditoria profunda de criptografia/Key Vault (`data-cipher.ts`, `key-manager.ts`, `os-key-vault.ts`, `secret-vault.ts`, `companion-persistence.ts`), análise de KMS/Envelope Encryption e modelo de isolamento multiusuário futuro.

---

## 1. Inventário Completo de Persistência e Estado em Runtime **[FATO CONFIRMADO]**

| Elemento | Localização Atual | Formato | Leitura / Escrita | Persistir após Restart? | Compartilhar entre Instâncias? | Risco de Perda | Estratégia de Backup / Recuperação |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **Preferências do Studio** (`primaryLanguage`, `secondaryLanguage`, cores, `pairCount`, `revealMs`, `learnSrc`, `nativeSrc`, offsets) | Memória (`RuntimeSettingsStore.raw`) e, se `SUBTITLEME_PERSISTENCE=1`, `~/.subtitleme/stremio-companion/settings.enc.json` | JSON em envelope `subtitleme-enc-v1` (AES-256-GCM, `purpose="settings"`) | `RuntimeSettingsStore` via `CompanionPersistence` | **Sim** (em Cloud, usuário não deve reconfigurar após deploy/restart) | **Sim** se houver >1 réplica; na VPS única basta PostgreSQL ou volume cifrado | Médio (perda de preferências visuais) | Dump diário PostgreSQL (`pg_dump` cifrado) ou backup de volume |
| **Credenciais e URLs de Providers** (`subtitleSyncEnabled`, `subtitleSyncUrl`, `v1Enabled`, `v1ApiKey`, `v3Enabled`, `subdlEnabled`, `subdlApiKey`) | Memória nos 4 singletons de provider e, se persistência ativa, `~/.subtitleme/stremio-companion/providers.enc.json` | JSON em envelope `subtitleme-enc-v1` (`purpose="providers"`) | `server.ts` (`saveProvidersToDisk` / boot loader) via `CompanionPersistence` | **Sim** (crítico: chaves BYOK e URL Subtitle Sync) | **Sim** em escala horizontal; isolamento estrito por `userId` | **Alto** (usuário perde chaves BYOK e integração ativa) | PostgreSQL com DEK cifrado por KMS/KEK + backup automatizado |
| **Arquivos Legados em Plaintext** | `settings.json`, `providers.json`, `index.json` + `.srt/.vtt` antigos | JSON / texto claro | `CompanionPersistence.migrateLegacyJsonFile()` / `loadAll()` | Apenas transitório durante migração local | Não | Baixo (verificação round-trip antes de apagar) | Manter apenas no fluxo do Companion local |
| **Índice de Legendas Locais** | `~/.subtitleme/stremio-companion/index.json` | JSON `PersistedIndexDocument` cifrado (`purpose="index"`) | `CompanionPersistence` (`loadAll` / `flushIndex`) | Somente se houver upload persistente (no Companion local ou biblioteca opcional) | Somente se biblioteca cloud existir | Baixo/Médio (legendas reenviáveis) | Backup se biblioteca cloud for adotada |
| **Legendas Enviadas pelo Usuário** | Memória (`CompanionSubtitleStore`) e `<dataDir>/<uuid>.(srt\|vtt\|ass\|ssa)` *(Nota: bug em `INTERNAL_FILE_RE` bloqueia recuperação de `.ass`/`.ssa`)* | Texto cifrado `subtitleme-enc-v1` (`purpose="subtitle:<id>"`) | `CompanionSubtitleStore` + `CompanionPersistence` | Somente para Companion local ou biblioteca cloud opt-in | Somente para biblioteca cloud opt-in | Baixo | Storage local cifrado ou Object Storage com TTL se nuvem |
| **Chave Mestra Local (`MasterKey.v1`)** | OS Vault (`Windows Credential Manager` / `libsecret` / `macOS Keychain`) | Base64 de 32 bytes (`256-bit`) | `PersistenceKeyManager` + `os-key-vault.ts` | **Crítico** — perda inviabiliza descriptografia | **Sim** (em Cloud via Secret Manager / KMS / KEK compartilhado com réplicas) | **Crítico** (perda = impossibilidade permanente de decifrar dados) | No Cloud: KMS gerenciado ou backup offline seguro da KEK + rotação versionada |
| **Tokens de Sessão Admin/Companion** | Memória (`CompanionAuth.sessionToken`) | Hex 256-bit, TTL 12h | `CompanionAuth` | Não obrigatório na Fase 1 (login novamente após restart é aceitável) | Somente se multi-instância (Redis/DB ou cookie assinado HMAC/JWT) | Baixo | Reautenticação limpa |
| **Arquivos Combinados Gerados (`/generated/:token.*`)** | Memória (`GeneratedSubtitleCache`) | String VTT/ASS/SRT + metadados, máx. 200 entradas / 20 MB / TTL 15 min | `SubtitleFileService` + `routes.ts` | **Não** (regerável sob demanda em ~17 ms conforme Sprint 31.2) | **Sim** apenas se houver >1 réplica atrás de load balancer | Desprezível | Não fazer backup; usar cache efêmero / Redis se multi-instância |
| **Caches de Busca, Downloads e Negative Cache dos Providers** | Memória (`BoundedTtlCache` 5 min, `BoundedByteTtlCache` 10 MiB/provider / 15 min, `DeadUrlCache` 15 min, `ProviderCircuitBreaker`, `SingleflightGroup`) | Objetos JS / UTF-8 em RAM | Os 4 providers externos | **Não** | Não obrigatório (opcionalmente Redis em Fase 2 para economizar cota de API) | Nenhum | Não fazer backup |
| **Buffers de ZIP SubDL** | Memória transiente (`Uint8Array` em `extractSubtitlesFromZip`) | Binário efêmero <= 5 MB | `SubdlDiscoveryProvider` + `safe-zip-extractor.ts` | **Não** | **Não** | Nenhum | Descartado imediatamente após extração/parse |

### 1.1 Avaliação: PostgreSQL vs Object Storage vs Disco Temporário vs Memória
**[RECOMENDAÇÃO TÉCNICA]** — **Não armazenar arquivos temporários, caches HTTP ou legendas geradas no PostgreSQL:**
1. **PostgreSQL (persistência estruturada e durável):**
   - **Adequado para:** identidades de usuários (`users`), perfis de configuração do addon (`addon_profiles` com `profile_token` opaco, preferências visuais/idiomas), registros de credenciais criptografadas (`provider_credentials` com `encrypted_payload`, `wrapped_dek`, `kek_version`, `iv`, `tag`), sessões administrativas/refresh tokens e eventuais metadados de auditoria/rate-limit.
   - **Avaliação para Fase 1 (uso pessoal):** Um único container PostgreSQL ou SQLite/volume criptografado resolve. Como a VPS Linux com Docker Compose + PostgreSQL já está nas tecnologias preferenciais e prepara diretamente a Fase 2 (multiusuário) sem retrabalho de migração de schema depois, **PostgreSQL** é tecnicamente justificado para esses dados estruturados — **ou**, caso o proprietário prefira minimizar serviços na Fase 1, um adaptador de repositório atrás de interface permite começar com armazenamento JSON cifrado em volume Docker e migrar para PostgreSQL na Sprint 32.2/Fase 2. *(Decisão pendente explícita registrada na Seção 4 e no Roadmap).*
2. **Cache em memória (`GeneratedSubtitleCache`, `BoundedByteTtlCache`, `DeadUrlCache`):**
   - **Manter em memória na Fase 1 (VPS única):** Conforme benchmarks da Sprint 31.2, parse + auto-sync + merge levam ~17 ms e o teto combinado é de ~60 MiB. Armazenar isso em PostgreSQL introduziria I/O de disco desnecessário, bloat de tabela (VACUUM) e risco de vazar legendas/tokens temporários em backups de banco.
   - **Evolução para múltiplas réplicas (Fase 2+):** Migrar `/generated/:token.*` e cache compartilhado para **Redis/Valkey** com TTL de 15 min, ou tornar `/generated` determinístico via token assinado/recomputação.
3. **Armazenamento temporário / Object Storage:**
   - **Não necessário na Fase 1:** O `safe-zip-extractor.ts` opera 100% em memória até 5 MB, e os provedores não gravam arquivos em disco. Só seria útil usar Object Storage (ex.: S3/R2 compatível) caso no futuro seja ofertada biblioteca pessoal grande de legendas enviadas por milhares de usuários.

### 1.2 Bug Confirmado na Persistência Local Atual **[FATO CONFIRMADO]**
- Em `apps/stremio-addon/src/companion/companion-persistence.ts:39`:
  `const INTERNAL_FILE_RE = /^[a-f0-9-]{36}\.(srt|vtt)$/;`
- Enquanto `companion-validation.ts:7` passou na Sprint 31.1 a aceitar `.srt`, `.vtt`, `.ass` e `.ssa`, e `saveRecord()` grava `${randomUUID()}.${record.format}`, o regex `INTERNAL_FILE_RE` usado em `recoverSingleEntry()` (`linha 594`) e `safeDeleteFile()` (`linha 767`) só aceita `srt|vtt`. Consequentemente, uploads locais `.ass`/`.ssa` persistidos não são recuperados após reinicialização.

---

## 2. Auditoria de Segurança e Key Vault **[FATO CONFIRMADO]**

### 2.1 Avaliação dos Controles Atuais
- **Criptografia (`src/security/data-cipher.ts`):**
  - Algoritmo: `aes-256-gcm` (`AES_256_KEY_BYTES = 32`, `GCM_IV_BYTES = 12`, `GCM_TAG_BYTES = 16`).
  - Formato: `subtitleme-enc-v1` com AAD vinculando ao propósito (`subtitleme-enc-v1:${purpose}`), impedindo substituição cruzada de arquivos (`settings` vs `providers` vs `subtitle:<id>`).
  - Fail-closed: lança `CryptoIntegrityError` (`INVALID_KEY`, `INVALID_ENVELOPE`, `PURPOSE_MISMATCH`, `AUTHENTICATION_FAILED`).
- **OS Key Vault (`src/security/os-key-vault.ts`):**
  - `WindowsCredentialVault`: `powershell.exe` + P/Invoke `advapi32.dll` (`CredWriteW`, `CredReadW`, `CredDeleteW`) com segredo via `stdin` (`shell: false`).
  - `LinuxSecretServiceVault`: `secret-tool` (`--version`, `lookup`, `store`, `clear`) via `stdin` (`shell: false`).
  - `MacOsKeychainVault`: `/usr/bin/security` (`shell: false`).
  - `UnsupportedOsKeyVault`: lança `VaultUnavailableError`.
- **`InMemoryKeyVault` (`src/security/secret-vault.ts`):** Marcado estritamente para testes; **nunca** é usado como fallback em produção.
- **Gerenciamento de chave (`src/security/key-manager.ts`):** Busca ou gera `MasterKey.v1` (32 bytes), verifica round-trip `setSecret` -> `getSecret`, guarda cópia em `cachedKey` e zera com `fill(0)` no `dispose()` (e `CompanionPersistence` zera cópias locais `key.fill(0)` em `finally`).
- **Redaction (`src/network/url-security.ts:180`):** `redactSecrets(message, secrets)` substitui ocorrência literal e `encodeURIComponent` por `[REDACTED]` em logs/diagnósticos de SubDL. **Lacuna observada [FATO CONFIRMADO]:** `redactSecrets` é usada em `subdl-discovery-provider.ts`, mas não há um logger estruturado centralizado que garanta redaction automática de todos os segredos (OS v1 `apiKey`, `bearerToken`, `subtitleSyncUrl`, tokens de perfil, headers HTTP) em todo o servidor.
- **Comportamento Fail-Closed:** Confirmado em `CompanionPersistence` (`requireKey()` falha se o vault estiver indisponível) e em `runtime-settings.ts` / `server.ts` (nunca escreve plaintext como fallback). Porém, note que em `server.ts:190` um erro ao ler `providers.enc.json` durante o boot é silenciado (`catch { // Ignore corrupted/tampered providers file cleanly without crashing startup }`) — útil para disponibilidade, mas na nuvem precisa emitir log estruturado de alerta operacional (sem expor segredo).

### 2.2 Respostas às 7 Perguntas de Segurança e Key Vault

#### 1. Quais dependências são exclusivas do Linux desktop?
**[FATO CONFIRMADO]:** Em `LinuxSecretServiceVault` (`os-key-vault.ts:288-363`):
- Binário `secret-tool` (pacote `libsecret-tools`).
- Sessão **D-Bus** ativa (`DBUS_SESSION_BUS_ADDRESS`).
- Daemon **Secret Service** (`org.freedesktop.secrets`, tipicamente `gnome-keyring-daemon` ou `kwalletd` em sessão desktop gráfica).

#### 2. O mecanismo atual funciona dentro de um container?
**[FATO CONFIRMADO]:** **Não.** Dentro de um container Docker Linux (sem desktop, D-Bus nem keyring desbloqueado), `secret-tool --version` falha (se não instalado -> `ENOENT` -> `VaultUnavailableError`) ou `secret-tool lookup/store` falha com `cannot autolaunch D-Bus` / `org.freedesktop.secrets` -> `VaultUnavailableError`. Como o sistema é fail-closed, qualquer tentativa de usar `SUBTITLEME_PERSISTENCE=1` dentro de um container Linux abortará com erro.

#### 3. Como seria realizada a proteção da chave mestra na VPS?
**[RECOMENDAÇÃO TÉCNICA]** — Comparação técnica para proteção de KEK (*Key Encryption Key*) na VPS:

| Opção | Como funciona | Segurança em Repouso & Memória | Complexidade na VPS Pequena | Veredito |
| --- | --- | --- | --- | --- |
| **A. Cloud KMS / Secrets Manager externo** (AWS KMS, GCP KMS, Azure Key Vault, Infisical/Vault SaaS) | Aplicação solicita unwrap/fetch da KEK via TLS + credencial IAM de curto prazo ou token de máquina. | **Máxima** (chave raiz nunca reside no disco da VPS; auditoria e rotação nativa). | Baixa/Média (exige conta cloud/rede externa no boot ou por unwrap). | **Ideal para produção pública / multiusuário.** |
| **B. Docker Secrets / Arquivo root-only (`0400`) montado em `tmpfs` ou volume separado do DB** | KEK armazenada em `/run/secrets/subtitleme_kek` (ou arquivo gerenciado por `systemd-creds` no host Linux) lida apenas no startup pelo processo Node.js. | **Alta no disco do DB** (backup do Postgres ou volume de dados **não** contém a KEK); permanece na RAM do processo enquanto rodando. | **Baixa** (100% autônomo na VPS, sem dependência externa). | **Excelente para Fase 1 pessoal na VPS** (melhor que `.env` puro!). |
| **C. Secret Manager self-hosted na VPS** (HashiCorp Vault / OpenBao / Infisical no mesmo host) | Container separado na rede interna com seal/unseal. | Boa apenas se *auto-unseal* for externo; se a unseal key ficar no mesmo disco, o ganho sobre B é ilusório. | **Alta** (sobrecarga operacional e dilema do "secret zero"). | Não recomendado para VPS pequena pessoal. |
| **D. Variável de ambiente permanente (`.env` / `docker-compose.yml`)** | KEK passada como `SUBTITLEME_MASTER_KEY=...` no ambiente do container. | **Risco explícito:** vaza facilmente em `docker inspect`, dumps de ambiente, logs de erro de runtime, crash reports e arquivos `.env` copiados no host/repositório. | Mínima | **Não recomendada como mecanismo final.** Se usada apenas transitoriamente em CI/dev, nunca versionar e preferir `/run/secrets/<nome>` (`*_FILE`). |

#### 4. É necessário implementar Envelope Encryption?
**[RECOMENDAÇÃO TÉCNICA]:** **Sim.**
- **Por quê:** No código atual (`data-cipher.ts` + `key-manager.ts`), uma única chave mestra (`MasterKey.v1`) cifra diretamente todos os arquivos (`settings`, `providers`, legendas). Na nuvem:
  1. Com **Envelope Encryption**, uma **KEK** (protegida pelo KMS ou `/run/secrets`) cifra uma **DEK** (*Data Encryption Key*, 256-bit aleatória por usuário/tenant ou por registro), e a **DEK** cifra o payload (ex.: API keys do usuário) via AES-256-GCM com AAD vinculado a `userId:provider:kekVersion`.
  2. Permite **rotação da KEK** re-cifrando apenas as DEKs (sem decifrar nem perder os dados reais), isola o raio de impacto criptográfico por usuário e evita tráfego de dados sensíveis até um KMS externo a cada leitura.

#### 5. Como seria feita a rotação de chaves?
**[RECOMENDAÇÃO TÉCNICA]:**
1. Versionar todo registro cifrado com `kekVersion` (ex.: `kek-v1`, `kek-v2`) e `alg: 'aes-256-gcm'`.
2. Manter em runtime um mapa de chaves de leitura (`kek-v1` + `kek-v2`) e **uma única KEK ativa de escrita** (`kek-v2`).
3. Executar job idempotente de re-wrap: lê `wrapped_dek` cifrada com `kek-v1`, decifra a DEK em memória, re-cifra a DEK com `kek-v2`, verifica round-trip de decifragem (mesmo padrão seguro de `PersistenceKeyManager.getOrCreateKey()` e `migrateLegacyJsonFile()`) e atualiza `kekVersion = 'kek-v2'` atomicamente em transação SQL.
4. Somente remover `kek-v1` quando `SELECT COUNT(*) FROM ... WHERE kek_version = 'kek-v1'` for `0`.

#### 6. Como evitar perda de credenciais durante migrações?
**[RECOMENDAÇÃO TÉCNICA]:**
1. **Regra zero-delete antes de verificação:** Replicar na nuvem a invariante já existente em `companion-persistence.ts:331-389`: nunca sobrescrever ou apagar chave/registro antigo antes de gravar o novo, reler e verificar decifragem AES-256-GCM com sucesso.
2. **Transações atômicas no PostgreSQL + backup pré-migração:** Snapshot/dump automático antes de qualquer migração de schema ou rotação em lote.
3. **Separação de backup de dados vs KEK:** Garantir que backups do banco sejam restauráveis apenas com a KEK versionada correspondente (mantendo histórico de KEKs arquivadas de forma segura fora do mesmo volume).

#### 7. Como preparar o isolamento multiusuário sem expor credenciais?
**[FATO CONFIRMADO]** + **[RECOMENDAÇÃO TÉCNICA]**:
- **Armadilha atual no código:** Em `subtitles-handler.ts:95-96` e `server.ts:104-123`, as credenciais dos providers ficam em singletons compartilhados e `RuntimeSettingsStore` sobrescreve qualquer configuração de URL. Além disso, `serializeStremioConfigForUrl` (`configure-model.ts`) coloca configurações direto no path `/:config/manifest.json` — o que **jamais** pode receber API keys ou tokens secretos (URLs do Stremio aparecem em logs de proxy, histórico e UI do Stremio!).
- **Arquitetura segura de isolamento:**
  1. Identificador opaco na URL do Stremio: `https://addon.subtitleme.com/u/<profileToken>/manifest.json` (token aleatório ≥ 128-256 bits armazenado como hash SHA-256 no banco; nunca expõe `userId` sequencial nem API keys).
  2. AAD criptográfica amarrada ao dono: `aad = "subtitleme-enc-v2:user:${userId}:provider:${providerName}"` — mesmo que um bug SQL trocasse uma linha de usuário, o `AES-GCM` rejeitaria com `AUTHENTICATION_FAILED`!
  3. Instanciação/execução **por contexto de perfil** (ou `credentialFingerprint` na chave de cache/circuit-breaker): o erro `401` da chave SubDL do Usuário A abre o circuit breaker **apenas** para aquela credencial/usuário, nunca para o Usuário B.
  4. Respostas da API Studio continuam retornando apenas `{ enabled, hasApiKey }` (nunca a chave em texto claro).

---

## 3. Auditoria de Prontidão para Multiusuário Futuro

### 3.1 Componentes que Hoje Assumem 1 Único Usuário **[FATO CONFIRMADO]**

| Componente | Evidência no Código | Impacto em Multiusuário |
| --- | --- | --- |
| `subtitles-handler.ts:95-96` | `const liveSettings = deps.settingsStore?.isConfigured() ? deps.settingsStore.get() : {};` sobrepõe `args.config` globalmente | Todos os usuários recebem o idioma/estilo do último salvamento em `/configure`. |
| `server.ts:104-123` | `subtitleSyncAddon`, `openSubtitlesV1`, `openSubtitlesV3`, `subdlProvider` instanciados uma única vez | 1 conjunto global de API keys e 1 `ProviderCircuitBreaker` global por provider. |
| `companion-auth.ts:35` | `private sessionToken: string` único por servidor | Impossível isolar sessões web entre usuários distintos. |
| `companion-store.ts:29-32` | `byContentAndLang` indexa apenas `contentId::language` sem `userId`/`tenantId` | Upload local de um usuário sobrescreveria ou seria servido para outro usuário. |
| `subtitles-handler.ts:169,275` | Não passa `sessionScope` para `fileService.generateCombinedVtt(...)` | Todas as entregas caem em `defaultSessionScope = 'default'`, anulando o isolamento por `sessionScope` já pronto no `GeneratedSubtitleCache`! |

### 3.2 Modelo Proposto de Identidade, Rate Limiting e Cache Compartilhado vs Isolado
**[RECOMENDAÇÃO TÉCNICA]:**
- **Identidade (2 estágios compatíveis):**
  - *Fase 1 (Privado/Pessoal):* 1 conta proprietária (criada no bootstrap/admin) + 1 ou mais **perfis Stremio** (ex.: perfil "Estudo EN+PT-BR" na TV/PC, perfil "ES+PT-BR" em outro aparelho), cada qual com `profileToken` opaco na URL `/u/:profileToken/manifest.json`.
  - *Fase 2 (Público Multiusuário):* Tabela `users` (autenticação por email/OAuth2/passkey ou senha Argon2id) → `1:N` `addon_profiles` → `1:N` `provider_credentials`.
- **Segregação de Dados e Caches:**
  - **Compartilháveis (seguros sem vazar segredos):**
    - Buscas públicas keyless do `StremioOpenSubtitlesV3Provider` e download público de legendas já indexadas por `(provider, canonicalId, lang)` (sem chave de usuário).
    - **Atenção:** Buscas e downloads realizados com **chave BYOK** (`OpenSubtitles v1`, `SubDL`, `SubtitleSync` URL privada) **não** devem ser compartilhados entre usuários distintos sem considerar termos/privacidade; chavear por `credentialFingerprint = sha256(userId + apiKey)` em `BoundedByteTtlCache` evita cross-tenant leakage e respeita cotas individuais.
  - **Estritamente isolados por usuário/perfil:**
    - `GeneratedSubtitleCache` usando `sessionScope = profileId` (aproveitando o suporte que já existe em `GeneratedSubtitleCache`!).
    - Configurações visuais, histórico de offsets, chaves BYOK, arquivos enviados e `ProviderCircuitBreaker`.
- **Rate Limiting:**
  - Camada 1 (Caddy / borda): limite de taxa por IP contra floods e scraping abusivo em `/subtitles/*` e `/configure`.
  - Camada 2 (Aplicação): limite por `profileId` / `userId` para requisições de busca/download e limite rígido para tentativas de autenticação/API administrativa.
