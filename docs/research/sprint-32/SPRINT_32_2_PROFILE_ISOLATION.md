# SubtitleMe — Sprint 32.2: Profile Isolation Architecture

## 1. Diagnóstico do Estado Compartilhado Anterior (Auditoria Pré-Sprint 32.2)

Na fundação da Sprint 32.1 (e herança do modo local single-user), o servidor em [server.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/server/server.ts) e [subtitles-handler.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/addon/subtitles-handler.ts) ainda possuía os seguintes pontos de estado global por processo:
1. **`RuntimeSettingsStore`**: Um único objeto `raw: Record<string, string>` sobrescrevendo qualquer requisição Stremio.
2. **Provedores únicos**: Uma única instância de `SubtitleSyncAddonProvider`, `OpenSubtitlesDiscoveryProvider` (v1), `StremioOpenSubtitlesV3Provider` e `SubdlDiscoveryProvider`, compartilhando chave, `ProviderCircuitBreaker` e caches de busca/download.
3. **`GeneratedSubtitleCache`**: Chamadas em `subtitles-handler.ts` não propagavam `sessionScope`, caindo no escopo padrão `'default'`.
4. **`CompanionAuth`**: Apenas um `sessionToken` global por processo.
5. **UI `/configure`**: Sem seletor de perfis cloud e sem controles BYOK da SubDL.

---

## 2. Matriz de Isolamento vs Compartilhamento Seguro

| Componente | Modo Cloud Persistente | Justificativa Arquitetural |
|---|---|---|
| `profile_settings` | **Isolado por `profileId`** | Idiomas, fontes preferidas, tipografia `.ASS`, `pairCount` e `revealMs` pertencem a cada perfil individualmente. |
| `OpenSubtitlesDiscoveryProvider` (v1) | **Isolado por `(userId, profileId)`** | Carrega API Key/Bearer próprios decifrados sob demanda; possui `ProviderCircuitBreaker`, `searchCache`, `downloadCache` e `deadUrlCache` independentes. Erro 401/429 no Perfil A não bloqueia o Perfil B. |
| `SubdlDiscoveryProvider` | **Isolado por `(userId, profileId)`** | API Key BYOK, `ProviderCircuitBreaker` e caches inteiramente dedicados ao perfil em `ProfileProviderRuntime`. |
| `SubtitleSyncAddonProvider` | **Isolado por `(userId, profileId)`** | URL de manifesto privada (que pode conter token embutido), circuit breaker e caches próprios. |
| `StremioOpenSubtitlesV3Provider` | **Cache público compartilhado + gate por perfil (`ProfileScopedV3Provider`)** | Catálogo OpenSubtitles v3 não utiliza chaves nem dados privados de usuário; compartilhar o cache HTTP evita requisições duplicadas ao upstream mantendo a flag `v3Enabled` independente em cada perfil. |
| `GeneratedSubtitleCache` | **Isolado por `sessionScope = profileId`** | [subtitles-handler.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/addon/subtitles-handler.ts) passa `sessionScope: resolved.profileId` para `generateCombinedVtt()` e `generateNoticeSrt()`. Revogar token ou excluir perfil chama `invalidateBySession(profileId)` sem afetar faixas de outros perfis. |
| `CompanionAuth` | **Sessão isolada por `issueScopedSession()`** | No modo cloud (`/configure`), cada carregamento emite uma sessão de 256 bits indexada internamente por SHA-256 em `scopedSessions`; `POST /companion/session/revoke` revoga somente a sessão do chamador via `revokeRequestSession(req)`. |
| `LocalDiscoveryProvider` | **Desabilitado no modo Cloud** | Arquivos locais não são compartilhados nem habilitados no container cloud. |
| Rota raiz não autenticada (`/subtitles/...`) | **Sem credenciais de banco** | Quando `cloudProfileService` está ativo, a rota raiz não autenticada jamais utiliza credenciais ou configurações de perfis salvos no PostgreSQL, utilizando apenas descoberta pública v3 sem segredos. |

---

## 3. Fluxo de Execução por Perfil (`/u/:profileToken/*`)

```mermaid
flowchart LR
  Stremio["Cliente Stremio"] -->|"GET /u/:profileToken/manifest.json ou /subtitles/..."| Router["routes.ts parseProfileStremioRoute"]
  Router -->|"SHA-256(profileToken) + status=active + revoked_at IS NULL"| Repo["PgProfileTokenRepository"]
  Repo -->|Not Found / Revoked| Reject["401 JSON (token nunca ecoado)"]
  Repo -->|Valid Identity| CPS["CloudProfileService"]
  CPS -->|"Decrypt AAD userId:profileId:provider"| Cipher["EnvelopeCipher (AES-256-GCM)"]
  Cipher --> Runtime["ProfileProviderRuntime isolado + sessionScope=profileId"]
  Runtime --> Handler["createSubtitlesHandler"]
  Handler --> VTT["GeneratedSubtitleCache (scope=profileId)"]
```

---

## 4. Contrato de Tokens de Perfil e Revogação

Implementado em [profile-tokens.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/cloud/profile-tokens.ts) e [pg-repositories.ts](file:///E:/SubtitleMe/SubtitleMe/apps/stremio-addon/src/cloud/pg-repositories.ts):
- **Geração**: `st_` + 24 bytes aleatórios `base64url` (192 bits de entropia).
- **Persistência**: Apenas `token_hash` (SHA-256 hex) e `token_hint` (`st_abcd...wxyz`) são armazenados.
- **Exibição única**: O token em claro é retornado na resposta HTTP **exclusivamente** no momento da criação de perfil, primeira emissão em `/companion/install-url` ou rotação explícita (`/companion/profiles/:id/tokens/rotate`). Listagens subsequentes exibem apenas `tokenHint`.
- **Rotação atômica**: Dentro de transação PostgreSQL, revoga tokens ativos anteriores (`revoked_at = NOW()`), registra o novo token com `rotated_from_token_id`, limpa runtime/cache do perfil e devolve a nova URL `/u/:profileToken/manifest.json`.
- **URLs limpas**: Nenhuma API key ou segredo de provedor aparece em URLs do Stremio ou query strings geradas pelo sistema.
