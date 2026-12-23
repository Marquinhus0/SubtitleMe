# SPRINT 32.0 — CLOUD-FIRST TARGET ARCHITECTURE

**Data:** 06/12/2026  
**Modo de Execução:** `STRICT READ-ONLY AUDIT`  
**Escopo:** Definição da arquitetura alvo Cloud-first para o `SubtitleMe` Stremio Addon — atendendo inicialmente uso pessoal privado sem servidor local manual, mantendo o Companion local como recurso opcional e preparando isolamento seguro para futura disponibilização pública multiusuário.

---

## 1. Visão Geral e Princípios Arquiteturais **[RECOMENDAÇÃO TÉCNICA]**

1. **Separação explícita de modos de execução (`cloud` vs `companion`):**
   - **`cloud` mode (padrão em VPS/Docker):** escuta `BIND_HOST` interno (ex.: `0.0.0.0:7000` na rede Docker privada), gera URLs usando `PUBLIC_BASE_URL` (`https://addon.subtitleme.com`), exige autenticação real em `/configure` e `/api/v1/*`, persiste dados estruturados/segredos cifrados via Envelope Encryption + PostgreSQL (ou storage cifrado de fase 1) e **desabilita** endpoints locais `/companion/*`.
   - **`companion` mode (opcional local na máquina do usuário):** preserva estritamente `127.0.0.1`, OS Key Vault (`WindowsCredentialVault`, `secret-tool`, `Keychain`), `Host` loopback check e upload/descoberta local de arquivos `.srt`/`.vtt`/`.ass`/`.ssa`.
2. **Nenhuma credencial na URL do Stremio:**
   - O Stremio passa a instalar `https://addon.subtitleme.com/u/<profileToken>/manifest.json` (onde `<profileToken>` é um token opaco aleatório de 256 bits cujo hash SHA-256 identifica o perfil no servidor). API keys de SubDL, OpenSubtitles v1 e URL de Subtitle Sync **nunca** viajam na URL do manifesto.
3. **Preservação integral do núcleo validado:**
   - `@subtitleme/subtitle-parser` (SRT/VTT/ASS/SSA + encoding), `@subtitleme/subtitle-core` (merger), `auto-sync.ts`, `pair-quality.ts`, `release-similarity.ts`, `subtitle-matcher.ts`, `safe-zip-extractor.ts` e `fetchWithStrictAllowlist` permanecem como núcleo compartilhado inalterado.

---

## 2. Diagramas da Arquitetura Alvo

### 2.1 Topologia Cloud + Companion Opcional
```mermaid
flowchart LR
    subgraph UserMachine["Maquina do Usuario"]
        Stremio["Stremio Desktop / Web / TV"]
        Browser["Navegador Studio Web"]
        OptCompanion["Companion Local Opcional (127.0.0.1:7000)"]
    end

    subgraph VPS["VPS Linux (Docker Network)"]
        Caddy["Caddy Reverse Proxy (:80 / :443 TLS)"]
        subgraph InternalNet["Rede Interna Isolada"]
            Addon["Node.js 22 Stremio Addon (:7000)"]
            PG["PostgreSQL (Dados Estruturados + DEKs)"]
            Secrets["KEK (/run/secrets ou KMS)"]
            MemCache["RAM Caches (GeneratedCache + Provider Caches)"]
        end
    end

    subgraph Providers["Providers Externos HTTPS"]
        OSV3["OpenSubtitles v3 (opensubtitles-v3.strem.io)"]
        OSV1["OpenSubtitles REST v1 (api.opensubtitles.com)"]
        SubDL["SubDL API (api.subdl.com / dl.subdl.com)"]
        SubSync["Subtitle Sync (HTTPS)"]
    end

    Stremio -->|"HTTPS GET /u/:token/manifest.json & subtitles & /generated/*"| Caddy
    Browser -->|"HTTPS Auth (Fase 1 Guard / Fase 2 Login) /configure & /api/v1/*"| Caddy
    Caddy -->|"HTTP interno + X-Forwarded-*"| Addon
    Addon --> PG
    Addon --> Secrets
    Addon --> MemCache
    Addon -->|"fetchWithStrictAllowlist (5MB / 8s)"| Providers
    Stremio -.->|"Opcional (Somente arquivos locais no PC)"| OptCompanion
```

### 2.2 Fluxo de Autenticação, Envelope Encryption e Entrega Segura
```mermaid
sequenceDiagram
    participant Owner as Usuario Autenticado (Browser)
    participant Caddy as Caddy HTTPS
    participant App as SubtitleMe Cloud API
    participant KMS as KMS / KEK Secret
    participant DB as PostgreSQL
    participant Stremio as Stremio Player

    Owner->>Caddy: POST /api/v1/profiles/:id/providers (Sessao + CSRF + subdlApiKey)
    Caddy->>App: Encaminha requisicao autenticada
    App->>KMS: Obtem/Unwrap KEK (kekVersion)
    App->>App: Gera DEK 256-bit -> cifra subdlApiKey (AES-256-GCM + AAD user:profile:provider)
    App->>DB: Grava ciphertext + iv + tag + wrappedDek + kekVersion
    App-->>Owner: 200 OK { subdl: { enabled: true, hasApiKey: true } }

    Note over Stremio,App: Reproducao no Stremio (sem servidor local)
    Stremio->>Caddy: GET /u/:profileToken/subtitles/series/tt0903747:1:2.json
    Caddy->>App: Proxy HTTP interno
    App->>DB: Lookup sha256(profileToken) -> carrega settings + credenciais cifradas
    App->>App: Decifra DEK + API Key em RAM (escopo da requisicao, zero() no finally)
    App->>App: Orquestra providers + AutoSync + PairQuality + Merge
    App-->>Stremio: { subtitles: [{ url: "https://addon.subtitleme.com/generated/<opaque>.ass" }] }
    Stremio->>Caddy: GET /generated/<opaque>.ass
    Caddy->>App: Proxy HTTP interno
    App-->>Stremio: 200 OK text/x-ssa (Cache-Control: private, no-store)
```

---

## 3. Responsabilidades dos Módulos na Arquitetura Alvo

### 3.1 Camada de Configuração e Rede (`ServerRuntime`)
- **`ServerModeConfig`:** valida `SERVER_MODE` (`'cloud' | 'companion'`), `BIND_HOST` (obrigatório `'127.0.0.1'` no modo `companion`; padrão `'0.0.0.0'` apenas no modo `cloud`), `PORT`, `PUBLIC_BASE_URL` (obrigatória e HTTPS válida no modo `cloud`).
- **Trust Proxy & CORS:**
  - Rotas de protocolo Stremio (`/manifest.json`, `/u/:token/manifest.json`, `/:config/manifest.json`, `*/subtitles/*.json`, `/generated/:token.*`): mantêm CORS `*` (`GET, HEAD, OPTIONS`).
  - Rotas administrativas/UI (`/configure`, `/api/v1/*`): **nunca** recebem CORS `*`; exigem autenticação do proprietário (Fase 1) ou sessão de usuário (Fase 2) + CSRF.

### 3.2 Camada de Identidade e Perfis (`Profile & Tenant Isolation`)
- **`User` (Fase 1 = 1 owner inicial; Fase 2 = cadastro público):** `id` (UUID), `email` (ou `username`), `password_hash` (Argon2id/scrypt) ou OAuth subject, `role` (`'owner' | 'user'`), `created_at`.
- **`AddonProfile`:** `id` (UUID), `user_id` (FK), `name`, `profile_token_hash` (SHA-256 hex do token de 256 bits usado na URL `/u/:token`), `settings_json` (validado por `validateAddonConfig`), `revoked_at`.
- **Eliminação da sobrescrita global (`liveSettings`):** cada requisição Stremio resolve a configuração a partir do `AddonProfile` correspondente ao `:profileToken` (ou fallback para `args.config` quando usado modo legado sem token), passando `sessionScope = profile.id` para `SubtitleFileService`!

### 3.3 Camada de Criptografia e Cofre (`CloudKeyProvider` + `EnvelopeCipher`)
- Evolução limpa de `KeyVault` (`secret-vault.ts`) + `data-cipher.ts`:
  - **`EnvelopeCipher` (`subtitleme-enc-v2`):** armazena `{ format: 'subtitleme-enc-v2', alg: 'aes-256-gcm', kekId, kekVersion, wrappedDek, dekIv, dekTag, iv, tag, aadScope, ciphertext }`.
  - **`KeyProvider` portável:**
    - `LocalOsKeyVaultAdapter`: mantém `WindowsCredentialVault`, `LinuxSecretServiceVault`, `MacOsKeychainVault` exclusivamente para o Companion local.
    - `FileSecretKeyProvider` (`/run/secrets/subtitleme_kek`, `0400` ou `systemd-creds`) para Fase 1 em VPS autônoma.
    - `KmsKeyProvider` (interface pronta para AWS KMS / GCP KMS / Azure Key Vault / Vault Transit) para Fase 2 / produção gerenciada.
  - **Zeroing em memória:** buffers de DEK e plaintext de API keys são limpos (`Buffer.fill(0)`) em blocos `finally` imediatamente após uso.

### 3.4 Camada de Providers por Escopo (`ScopedProviderFactory`)
- Substitui o modelo atual de 4 instâncias globais com chave única (`server.ts:104-123`):
  - **Caches compartilháveis com segurança:** `StremioOpenSubtitlesV3Provider` (keyless público) pode compartilhar `BoundedTtlCache` de busca, `BoundedByteTtlCache` e `DeadUrlCache` globalmente no processo.
  - **Providers BYOK isolados por credencial:** `OpenSubtitlesDiscoveryProvider`, `SubdlDiscoveryProvider` e `SubtitleSyncAddonProvider` passam a manter caches de busca/download e `ProviderCircuitBreaker` indexados por `credentialFingerprint = sha256(profileId + providerName + keyHash)` (com LRU máximo global limitado para manter o teto de RAM de 40–60 MiB!). Assim, erro `401` ou `429` da chave de um usuário nunca bloqueia outro usuário.

---

## 4. Disponibilidade e Observabilidade para VPS Pequena **[RECOMENDAÇÃO TÉCNICA]**

Projetada especificamente para operar com baixo consumo de RAM/CPU sem exigir stack pesada (como Prometheus + Grafana + ELK desde o Dia 1):

| Pilar | Estratégia Recomendada para VPS Pequena | Detalhe Técnico |
| --- | --- | --- |
| **Liveness Check (`/health`)** | Leve, sem I/O externo | Retorna `200 { ok: true, mode: 'cloud', uptimeSec }` se o event loop responder. Não deve falhar se OpenSubtitles/SubDL estiverem fora do ar! |
| **Readiness Check (`/ready`)** | Valida dependências locais críticas | Testa `SELECT 1` no PostgreSQL e disponibilidade do `KeyProvider`/KEK ativa; retorna `503` se DB ou cofre falhar, evitando tráfego em instância degradada. |
| **Reinicialização & Graceful Shutdown** | `restart: unless-stopped` + `SIGTERM` | `attachGracefulShutdown` limpa caches, encerra `PersistenceKeyManager`/KEKs, fecha pool do PostgreSQL, chama `server.closeIdleConnections()` e aguarda requests ativos até 10s antes de sair com código `0`. |
| **Logs Estruturados + Redaction** | JSON em `stdout`/`stderr` capturado pelo Docker (`json-file` com rotação `10m × 5`) | Logger central com `requestId`, `route`, `status`, `latencyMs`, `profileIdHash` (truncado), `provider`. Passa **obrigatoriamente** por `redactSecrets()` e blacklist de headers (`authorization`, `cookie`, `x-api-key`, `x-subtitleme-token`) — nunca loga URLs assinadas completas, tokens de perfil em texto claro nem texto de legendas. |
| **Monitoramento de Memória & CPU** | Endpoint interno `/internal/metrics` (ou log periódico a cada 5–15 min) + `docker stats` | Reporta `process.memoryUsage()` (`rss`, `heapUsed`, `external`), ocupação de `GeneratedSubtitleCache` (`entries`, `totalBytes`) e `BoundedByteTtlCache.getStats()` por provider + alertas simples se `rss > 80%` do `mem_limit`. |
| **Monitoramento de Erros por Provider** | Contadores em memória por provider + estado do `ProviderCircuitBreaker` | Registra `ok`, `TIMEOUT`, `AUTH_ERROR`, `RATE_LIMITED`, `UPSTREAM_ERROR`, `UNSAFE_URL`, `INVALID_ARCHIVE` sem armazenar segredos. |
| **Backups e Restauração** | Cron/systemd timer diário no host VPS | `pg_dump` comprimido e cifrado (com chave/age distinta da KEK ou armazenado fora da VPS, ex.: bucket S3/Backblaze B2 com retenção 7–30 dias). **Regra obrigatória:** testar `pg_restore` em banco temporário após deploy inicial e periodicamente. |
| **Atualizações e Rollback** | Build de imagem imutável por tag/SHA (`subtitleme-addon:<sha>`) | Deploy em 3 passos: (1) backup rápido pré-upgrade do DB; (2) migração compatível backward-compatible; (3) `docker compose up -d --no-deps addon` validando `/ready`. Rollback instantâneo voltando a tag da imagem anterior (+ restore do snapshot se houver migração destrutiva, evitando migrações destrutivas no mesmo deploy). |
