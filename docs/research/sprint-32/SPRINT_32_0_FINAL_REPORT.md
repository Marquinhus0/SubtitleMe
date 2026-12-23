# SPRINT 32.0 — CLOUD ARCHITECTURE AUDIT FINAL REPORT

**Data:** 06/12/2026  
**Branch / Commit Base:** `main` @ `3008320b2ab07c0a7b5b2c46a5e20c48413157df`  
**Modo de Execução:** `STRICT READ-ONLY AUDIT`  
**Veredito da Auditoria:** **`AUDIT_COMPLETE`**

---

## 1. Resumo Executivo

A auditoria confirma que o **núcleo técnico** de `apps/stremio-addon` e dos pacotes compartilhados (`@subtitleme/subtitle-parser`, `@subtitleme/subtitle-core`, `@subtitleme/shared-types`) já possui arquitetura limpa, segura e **100% compatível com Linux/Docker** (Node.js `>=22`, zero dependências nativas C/C++, bundle ESM SSR único, parsing SRT/VTT/ASS/SSA completo, extração ZIP em memória, proteção SSRF strict allowlist, circuit breakers e caches limitados a ~60 MiB).

Por outro lado, a camada de **hospedagem, persistência e sessão** atual foi desenhada estritamente para execução **desktop loopback (`127.0.0.1`) e monousuário**:
1. `assertLoopbackHost()` recusa `0.0.0.0`, impedindo proxy reverso entre containers.
2. `routes.ts` bloqueia `Host` não-loopback em `/configure` e `/`, e entrega o `sessionToken` administrativo no HTML sem login.
3. `src/index.ts` não configura `PUBLIC_BASE_URL`, fazendo `/generated/:token.*` apontar para `http://127.0.0.1:7000`.
4. `LinuxSecretServiceVault` exige D-Bus + `secret-tool`, falhando fechado (`VaultUnavailableError`) dentro de containers Linux.
5. `RuntimeSettingsStore` (`liveSettings`), `CompanionAuth`, `CompanionSubtitleStore` e os 4 providers externos operam como **singletons globais** (um único usuário).
6. O Companion local **não é obrigatório** para o funcionamento do Addon: quando nenhuma legenda local é enviada, `LocalDiscoveryProvider` retorna `[]` e os 4 provedores externos atendem o Stremio integralmente.

---

## 2. Classificação de Decisões e Achados

| Categoria | Descrição | Base |
| --- | --- | --- |
| **Fato Confirmado** | `apps/stremio-addon` compila em `dist/index.mjs` sem dependências nativas (`stremio-addon-sdk` JS puro) e roda sobre Node.js `>=22`. | `apps/stremio-addon/package.json`, `vite.config.ts`, `scripts/package-stremio-addon.mjs` |
| **Fato Confirmado** | O Addon opera sem Companion quando não há legendas locais; `routes.ts` já aceita `companion?` opcional. | `apps/stremio-addon/src/server/server.ts`, `routes.ts:10`, `local-discovery-provider.ts` |
| **Fato Confirmado** | `server.ts`, `companion-config.ts`, `routes.ts`, `os-key-vault.ts` e `subtitles-handler.ts` bloqueiam deployment direto em container/VPS por loopback estrito, D-Bus/`secret-tool`, falta de `PUBLIC_BASE_URL` e estado singleton global. | `server.ts:85`, `routes.ts:72`, `os-key-vault.ts:288`, `subtitles-handler.ts:95-96` |
| **Fato Confirmado** | `companion-persistence.ts:39,594,767` (`INTERNAL_FILE_RE`) só aceita `\.(srt\|vtt)$`, quebrando recuperação/deleção local de `.ass`/`.ssa`. `configure-page.ts` também ainda não possui inputs SubDL nem converte `https://` -> `stremio://` na SSR inicial. | `companion-persistence.ts:39`, `configure-page.ts:408,413,550-632` |
| **Inferência Arquitetural** | Arquitetura Serverless pura (Lambda/Workers) quebraria `/generated/:token.*` e desperdício de cota sem reescrever caches de memória para Redis externo; além disso, `GeneratedSubtitleCache` já possui suporte estrutural a `sessionScope` pronto para ser ativado por perfil. | `generated-subtitle-cache.ts:39`, `subtitles-handler.ts:169` |
| **Recomendação Técnica** | Adotar **VPS Linux + Docker Compose + Node.js 22 + Caddy (HTTPS) + PostgreSQL**, desacoplando `SERVER_MODE=cloud\|companion`, trocando OS Key Vault por Envelope Encryption (`KEK` em `/run/secrets` ou KMS → `DEK` → `AES-256-GCM`) e usando `/u/:profileToken/manifest.json` (zero segredos na URL). | Sprints 32.1–32.4 em `SPRINT_32_0_IMPLEMENTATION_ROADMAP.md` |

---

## 3. Decisões Pendentes do Proprietário (Pré-Sprint 32.1) **[DECISÃO PENDENTE]**

Antes de autorizar a Sprint 32.1, recomenda-se que o proprietário confirme:
1. **Proteção do `/configure` na Fase 1 (uso pessoal privado):**
   - *Opção A (Recomendada):* Login próprio no Studio Web (usuário owner + senha Argon2id + cookie `HttpOnly; Secure; SameSite=Lax`), já criando a base da Fase 2.
   - *Opção B:* Proteção temporária na borda (Caddy Basic Auth / Cloudflare Access / Tailscale) apenas na Fase 1, adiando sistema de usuários para depois.
2. **PostgreSQL na Fase 1 vs Volume Cifrado:**
   - *Opção A (Recomendada):* Subir `postgres` no Docker Compose já na Sprint 32.2 para perfis e credenciais cifradas (sem retrabalho para Fase 2).
   - *Opção B:* Começar apenas com arquivo JSON cifrado em volume Docker para 1 dono na Fase 1 e migrar para PostgreSQL antes de abrir ao público.
3. **Proteção da KEK na VPS:**
   - *Opção A (Recomendada para VPS pessoal):* Docker Secret / arquivo root-only `0400` (`/run/secrets/subtitleme_kek`) + backup offline seguro, com interface pronta para Cloud KMS na Fase 2.
   - *Opção B:* KMS externo desde o Dia 1 (ex.: AWS/GCP KMS ou Infisical).
4. **Legendas locais do usuário no modelo Cloud (Sprint 32.4):**
   - *Opção A (Recomendada):* Manter o Companion local (`127.0.0.1`) estritamente opcional como addon paralelo no Stremio Desktop quando houver arquivo no PC.
   - *Opção B:* Adicionar também upload temporário autenticado (com TTL/cota) via browser no Studio Cloud.
5. **Infraestrutura e Domínio:** Provedor da VPS, domínio real (ex.: `addon.subtitleme.com`) e destino de backups externos.

---

## 4. Bloqueios e Riscos Principais

| Risco / Bloqueio | Severidade | Mitigação Planejada |
| --- | --- | --- |
| **Publicação acidental do `/configure` sem autenticação** (expondo token administrativo e chaves) | **CRÍTICA** | Fail-closed no modo `cloud`: se autenticação não estiver configurada, bloquear `/configure` e rotas admin antes do deploy. |
| **Bloqueio de IP de datacenter pelos provedores externos** (`OpenSubtitles v3`, `SubDL`) | **ALTA** | Validar conectividade real da VPS escolhida na Sprint 32.3 antes de concluir o rollout; manter circuit breakers e timeout 8s ativos. |
| **Perda da KEK ou corrupção sem backup restaurável** | **ALTA** | Armazenamento separado da KEK, backup diário cifrado do PostgreSQL para destino externo e teste real de `pg_restore`. |
| **Colisão/vazamento entre usuários na evolução futura** | **ALTA** | Eliminar singletons (`liveSettings`, circuit breakers globais), usar `sessionScope = profileId` e AAD `userId:profileId:provider`. |
| **Crescimento descontrolado de memória por caches multi-tenant** | **MÉDIA** | Manter teto global compartilhado/LRU em `BoundedByteTtlCache` e `GeneratedSubtitleCache` com `mem_limit` de container e monitoramento de `rss`. |

---

## 5. Entregáveis Produzidos em `docs/research/sprint-32/`

1. [`SPRINT_32_0_CURRENT_ARCHITECTURE.md`](./SPRINT_32_0_CURRENT_ARCHITECTURE.md) — Baseline git/monorepo, inventário de rotas, filesystem, env vars, sessões e respostas às 7 perguntas do servidor.
2. [`SPRINT_32_0_COMPANION_DEPENDENCY_AUDIT.md`](./SPRINT_32_0_COMPANION_DEPENDENCY_AUDIT.md) — Inspeção de launchers/Companion, matriz de portabilidade (`CLOUD_NATIVE`, `LOCAL_ONLY`, `OPTIONAL_COMPANION`, `NEEDS_REDESIGN`) e independência do Addon.
3. [`SPRINT_32_0_PERSISTENCE_AND_SECURITY_AUDIT.md`](./SPRINT_32_0_PERSISTENCE_AND_SECURITY_AUDIT.md) — Inventário de persistência, avaliação PostgreSQL vs caches, auditoria profunda de AES-256-GCM / OS Key Vault / Envelope Encryption e modelo multiusuário.
4. [`SPRINT_32_0_DEPLOYMENT_OPTIONS.md`](./SPRINT_32_0_DEPLOYMENT_OPTIONS.md) — Viabilidade Docker, proposta Docker Compose + Caddy + PostgreSQL, HTTPS/DNS/CORS Stremio e comparação VPS vs Plataforma Gerenciada vs Serverless.
5. [`SPRINT_32_0_TARGET_ARCHITECTURE.md`](./SPRINT_32_0_TARGET_ARCHITECTURE.md) — Arquitetura alvo Cloud-first, diagramas Mermaid, responsabilidades e observabilidade/disponibilidade para VPS pequena.
6. [`SPRINT_32_0_IMPLEMENTATION_ROADMAP.md`](./SPRINT_32_0_IMPLEMENTATION_ROADMAP.md) — Roadmap detalhado das Sprints 32.1–32.4.
7. [`SPRINT_32_0_FINAL_REPORT.md`](./SPRINT_32_0_FINAL_REPORT.md) — Este parecer final consolidado.

---

## 6. Declaração de Conformidade Operacional (STRICT READ-ONLY)

Confirmado integralmente que nesta Sprint 32.0:
- **Nenhuma** alteração foi feita em código-fonte, testes, configurações, manifests, `package.json`, `pnpm-lock.yaml`, relatórios de sprints anteriores ou no `stash@{0}`.
- **Nenhum** `Dockerfile`, `docker-compose.yml`, infraestrutura real, DNS, VPS, deploy, release ou operação Git de escrita (`commit`, `push`, `merge`, `rebase`, `tag`) foi executado.
- **Nenhuma** etapa da Sprint 32.1 foi iniciada.

---

## 7. Parecer Final

**Veredito:** **`AUDIT_COMPLETE`**

A arquitetura atual do `SubtitleMe` Stremio Addon tem uma base de domínio, parser, segurança SSRF/ZIP e controle de memória sólida o suficiente para evoluir para **Cloud-first sem reescrever o motor de legendas**. O caminho recomendado — **VPS Linux + Docker Compose + Node.js 22 + Caddy (HTTPS) + PostgreSQL + Envelope Encryption** — equilibra custo baixo para uso pessoal privado, segurança estrita sem exposição de portas locais e prontidão limpa para multiusuário público nas Sprints 32.1–32.4.

**Aguardando sua revisão e autorização expressa antes de iniciar a Sprint 32.1.**
