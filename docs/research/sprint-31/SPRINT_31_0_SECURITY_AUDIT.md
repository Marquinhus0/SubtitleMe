# SPRINT 31.0 — SECURITY AUDIT

**Data:** 05/12/2026  
**Modo:** STRICT READ-ONLY STATIC AUDIT (nenhuma credencial real acessada ou exibida)

---

## 1. Credenciais e Persistência Criptografada
- **Criptografia:** `apps/stremio-addon/src/security/data-cipher.ts` utiliza **AES-256-GCM** com IV aleatório, auth tag e AAD por `purpose` (`providers`, etc.). Erros de integridade/descriptografia disparam `CryptoIntegrityError` (fail-closed).
- **OS Key Vault:** `os-key-vault.ts` implementa backends nativos para Windows Credential Manager (stdin, `shell: false`), macOS Keychain e Linux Secret Service (`secret-tool`), falhando fechado (`VaultUnavailableError`) em ambientes sem cofre seguro.
- **Zero plaintext em disco/HTTP:** `providers.enc.json` grava apenas envelope `subtitleme-enc-v1`; rotas `/companion/opensubtitles` retornam apenas `{ enabled, hasApiKey }` e nunca devolvem chaves em texto claro (verificado em `subdl-provider.test.ts` e `persistence-security.test.ts`).
- **Redaction:** `redactSecrets` em `url-security.ts` higieniza chaves (inclusive URL-encoded) de diagnósticos e mensagens de erro do SubDL.

## 2. HTTP e SSRF
- **SubDL (`url-security.ts`):**
  - HTTPS obrigatório (`INSECURE_PROTOCOL`).
  - Allowlist exata de host (`api.subdl.com`, `dl.subdl.com`).
  - Bloqueio de userinfo (`USERINFO_FORBIDDEN`), portas não padrão (`NON_STANDARD_PORT`) e literais IP (`IP_LITERAL_FORBIDDEN`).
  - Redirects manuais (`redirect: 'manual'`, máximo 3 hops), validação de cada destino contra allowlist e remoção automática de headers sensíveis (`authorization`, `x-api-key`, `api-key`, `cookie`) e `api_key` query em troca de host.
- **Todos os providers externos (`http-client.ts`):**
  - Timeout via `AbortController` (`fetchWithTimeout`).
  - Cancelamento propagado ao reader do stream (`readResponseBytesWithLimit`).
  - Limite de 5 MB aplicado **durante a leitura** dos chunks (não confia exclusivamente em `Content-Length`), chamando `reader.cancel()` ao exceder o teto.
- **Achado `SEC-01` (`P2 — MEDIUM`, melhoria recomendada):** `OpenSubtitlesDiscoveryProvider` valida apenas `/^https:\/\//i` no `link` de download, e `StremioOpenSubtitlesV3Provider` / `SubtitleSyncAddonProvider` aceitam `entry.url` do upstream sem `fetchWithStrictAllowlist`. Como não enviam API keys nesse GET, não há vazamento de credenciais, mas estender validação SSRF (bloqueio de IPs privados/loopback e redirects inseguros) a esses 3 providers aumentaria a defesa em profundidade.

## 3. Extração ZIP (`safe-zip-extractor.ts`)
Revisão estática + evidência de `safe-zip-extractor.test.ts` (3/3 PASS):
- **Limites rígidos:** compactado ≤ 5 MB (`MAX_ZIP_COMPRESSED_BYTES`), descompactado agregado ≤ 5 MB (`MAX_ZIP_UNCOMPRESSED_BYTES`), entradas ≤ 100 (`MAX_ZIP_ENTRIES`), razão de compressão ≤ 100x acima de 64 KB (`MAX_ZIP_COMPRESSION_RATIO`).
- **Integridade:** validação de CRC32 (`CRC_MISMATCH`), tamanho declarado vs real (`SIZE_MISMATCH`) e métodos permitidos (Stored 0 / Deflate 8).
- **Path safety:** bloqueio de `..`, caminhos absolutos, backslashes/drive letters, bytes nulos (`UNSAFE_ENTRY_PATH`) e nomes duplicados (`DUPLICATE_ENTRY`).
- **Zero escrita em disco:** execução 100% em memória (`Uint8Array` + `inflateRawSync`).

## 4. Cache, Sessões e Concorrência
- **Isolamento por provider e idioma:** chaves de cache e singleflight incluem `provider.name`, operação (`search`/`dl`), `normalizedLanguage` e alvo. Cada provider tem sua própria instância de `ProviderCircuitBreaker`, `DeadUrlCache`, `BoundedTtlCache` e `SingleflightGroup` — nenhuma contaminação cruzada.
- **Cancelamento por consumidor:** `SingleflightGroup` desacopla `AbortSignal` do consumidor da promessa compartilhada (cancelar um chamador não aborta outros chamadores da mesma chave).
- **Isolamento de sessão na entrega:** `GeneratedSubtitleCache` exige `sessionScope` correspondente, usa tokens aleatórios opacos e expira em 15 min. `POST /companion/session/revoke` invalida imediatamente o token anterior com HTTP 401.

## 5. Logs e Diagnósticos
- **Inspeção estática:** Nenhum `console.log` ou objeto de diagnóstico expõe `apiKey`, `bearerToken`, `x-api-key`, `sessionToken` ou caminhos sensíveis do sistema operacional.
- **Achado `SEC-02` (`P3 — LOW`, observação):** Em `opensubtitles-discovery-provider.ts` e `opensubtitles-source.ts`, erros de rede retornam códigos simbólicos (`UPSTREAM_ERROR`, `TIMEOUT`, `AUTH_ERROR`) sem propagar exceções brutas — seguro; recomenda-se manter o mesmo padrão `redactSecrets` caso mensagens detalhadas venham a ser logadas no futuro.
