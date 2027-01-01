# SPRINT 32.0 — IMPLEMENTATION ROADMAP (SPRINTS 32.1 – 32.4)

**Data:** 06/12/2026  
**Modo de Execução:** `STRICT READ-ONLY AUDIT`  
**Escopo:** Plano técnico detalhado para a transição Cloud-first em 4 sprints sequenciais (32.1–32.4).  
**Status:** **Proposto para revisão — nenhuma sprint abaixo foi iniciada.**

---

## Visão Sequencial das Sprints

```mermaid
flowchart LR
    S321["Sprint 32.1: Cloud Infrastructure Foundation"] --> S322["Sprint 32.2: Cloud Persistence & Security"]
    S322 --> S323["Sprint 32.3: Cloud Deployment (VPS + Caddy + HTTPS)"]
    S323 --> S324["Sprint 32.4: Companion Optional Integration"]
```

---

## Sprint 32.1 — Cloud Infrastructure Foundation

### Objetivos
Desacoplar o runtime HTTP de `apps/stremio-addon` das premissas exclusivas de `127.0.0.1` para suportar execução tanto em modo `cloud` (container Linux atrás de proxy reverso HTTPS) quanto em modo `companion` (loopback local preservado), além de fechar lacunas já detectadas no Studio UI.

### Dependências
- Aprovação do proprietário sobre as decisões da Sprint 32.0 (especialmente modo de operação dual `cloud` vs `companion` e variáveis de runtime).

### Arquivos e Módulos Provavelmente Envolvidos
- `apps/stremio-addon/src/index.ts` (leitura de `SERVER_MODE`, `BIND_HOST`, `PUBLIC_BASE_URL`, `TRUST_PROXY`, `SUBDL_ENABLED`/`SUBDL_API_KEY` opcionais para bootstrap).
- `apps/stremio-addon/src/companion/companion-config.ts` & `companion-lifecycle.ts` (permitir `0.0.0.0` somente em modo `cloud`; adicionar `closeIdleConnections()` no shutdown).
- `apps/stremio-addon/src/server/server.ts` & `src/server/routes.ts` (separar `/health` e `/ready`, permitir `Host` público em modo `cloud` atrás de `PUBLIC_BASE_URL`, remover `localOnly: true` hardcoded no modo `cloud`, desabilitar `/companion/*` no modo `cloud` quando separado).
- `apps/stremio-addon/src/configure/configure-page.ts` (corrigir `https://` -> `stremio://` nas linhas `408,413`, adaptar textos "100% Local" conforme modo, expor campos de **SubDL BYOK** na UI).
- Artefatos novos planejados apenas para a Sprint 32.1 (não criados agora): `Dockerfile`, `.dockerignore`, `docker-compose.yml` template, `Caddyfile` template, logger estruturado com `redactSecrets`.

### Alterações Arquiteturais Necessárias
1. Introduzir `ServerMode = 'companion' | 'cloud'` mantendo comportamento padrão seguro (`companion` em execução local direta sem env cloud, ou erro explícito se `cloud` sem `PUBLIC_BASE_URL`).
2. Propagar `PUBLIC_BASE_URL` para `SubtitleFileService` e `buildStremioInstallUrls`.
3. Implementar endpoint `/ready` separado de `/health` e logger JSON com redaction obrigatória.
4. Garantir imagem Docker multi-stage não-root (`node:22-slim` ou `alpine`) usando o pipeline existente `tsc --noEmit && vite build` + `stremio-addon-sdk` sem deps de dev.

### Testes
- Testes unitários de validação de modo (`cloud` recusa `PUBLIC_BASE_URL` HTTP não-TLS em produção; `companion` continua rejeitando `0.0.0.0`!).
- Testes de `/health` e `/ready`, headers CORS corretos (wildcard apenas no protocolo Stremio, nunca em APIs admin), e `https://` → `stremio://` em `configure-page.ts`.
- Teste de build Docker local e graceful shutdown (`SIGTERM` encerrando em < 2s mesmo com keep-alive aberto).

### Critérios de Aceite
- `apps/stremio-addon` inicia dentro de container Linux com `node:22`, `BIND_HOST=0.0.0.0`, `PUBLIC_BASE_URL=https://...`, responde `/health`, `/ready`, `/manifest.json`, `/subtitles/...` e `/generated/:token.*` apontando para `PUBLIC_BASE_URL`.
- Zero regressão no modo `companion` (`127.0.0.1` + todas as suítes existentes verdes).

### Riscos
- Exposição acidental de `/configure` ou rotas administrativas sem autenticação se publicado antes da Sprint 32.2/32.3 → **Mitigação:** no modo `cloud`, bloquear `/configure` por padrão (HTTP `503`/fail-closed) se nenhum mecanismo de autenticação/guard estiver configurado!

### Decisões Pendentes do Proprietário
- Confirmar formato preferido da imagem base (`node:22-slim` vs `node:22-alpine`) e porta interna padrão (`7000` vs `3000`).

---

## Sprint 32.2 — Cloud Persistence & Security

### Objetivos
Substituir a dependência de desktop OS Key Vault no modo Cloud por Envelope Encryption portável + persistência estruturada (PostgreSQL), eliminar o estado singleton global para suportar múltiplos perfis isolados desde o primeiro dia e corrigir o bug de recuperação `.ass`/`.ssa` na persistência local.

### Dependências
- Conclusão da Sprint 32.1.
- Decisão do proprietário sobre PostgreSQL desde o Dia 1 vs volume cifrado na Fase 1, e provedor inicial da KEK (`/run/secrets` na VPS vs KMS externo).

### Arquivos e Módulos Provavelmente Envolvidos
- `apps/stremio-addon/src/security/secret-vault.ts`, `key-manager.ts`, `data-cipher.ts` (novo `EnvelopeCipher` v2 + `FileSecretKeyProvider` / interface `KmsKeyProvider` + suporte a `kekVersion` e rotação).
- `apps/stremio-addon/src/config/runtime-settings.ts` & `src/addon/subtitles-handler.ts` (substituir singleton `liveSettings` por resolução por `profileToken` / `ProfileRepository` + passar `sessionScope = profile.id` ao `SubtitleFileService`).
- `apps/stremio-addon/src/server/server.ts` & `src/discovery/*` (factory/registry de providers BYOK por escopo de credencial para isolar `ProviderCircuitBreaker` e caches de chaves privadas).
- `apps/stremio-addon/src/companion/companion-persistence.ts` (corrigir `INTERNAL_FILE_RE` linha 39 para `/^[a-f0-9-]{36}\.(srt|vtt|ass|ssa)$/`).
- Novo módulo `src/cloud/` (repositório PostgreSQL: `users`, `addon_profiles`, `provider_credentials`, `sessions`; rotas autenticadas `/api/v1/*` com sessão HTTP-only + CSRF; endpoint `/u/:profileToken/manifest.json` e `/u/:profileToken/subtitles/...`).

### Alterações Arquiteturais Necessárias
1. Autenticação do proprietário na Fase 1 (login real no Studio Web com hash de senha forte + cookie `HttpOnly; Secure; SameSite=Lax`, ou OIDC/Access no Caddy + validação de usuário na app) antes de renderizar qualquer segredo/token administrativo.
2. Schema PostgreSQL mínimo preparado para `1:N` usuários e `1:N` perfis Stremio com `profile_token_hash` (SHA-256) e AAD criptográfica vinculada a `userId:profileId:provider`.
3. Envelope encryption (`KEK` → `DEK` por registro/perfil → `AES-256-GCM`) com ferramenta CLI/rotina de rotação de KEK e verificação round-trip antes de descartar versões antigas.
4. Rate limiting por IP e por `profileId` e isolamento de `ProviderCircuitBreaker` por `credentialFingerprint`.

### Testes
- Testes de integração com PostgreSQL (ou container efêmero): criação de usuário/perfil, criptografia/descriptografia round-trip, recusa de decifragem cruzada entre `userA` e `userB` (`CryptoIntegrityError`), rotação de KEK `v1 -> v2` sem perda de credenciais.
- Testes de regressão confirmando que a chave BYOK de um perfil **nunca** aparece em URLs de manifesto, respostas HTTP, cache keys ou logs estruturados.
- Teste corrigindo persistência local de `.ass`/`.ssa` em `persistence.test.ts` / `companion-persistence.ts`.

### Critérios de Aceite
- Servidor sobrevive a reinícios completos mantendo perfis, preferências visuais e chaves BYOK cifradas no PostgreSQL sem depender de `secret-tool`/D-Bus.
- Dois perfis distintos (ex.: Usuário A com SubDL key A, Usuário B sem SubDL ou com idiomas diferentes) operam simultaneamente com zero interferência de settings, caches derivados (`sessionScope`) ou circuit breakers.

### Riscos
- Perda irreversível de credenciais se a KEK da VPS for perdida sem backup → **Mitigação:** documentação operacional obrigatória de backup separado da KEK e comando de verificação pré-rotação.
- Complexidade prematura de UI de cadastro público → **Mitigação:** manter cadastro público desabilitado (`ALLOW_SIGNUP=false`) na Fase 1, mantendo apenas o schema multiusuário pronto.

### Decisões Pendentes do Proprietário
- Confirmar PostgreSQL desde o Dia 1 vs arquivo cifrado na Fase 1.
- Escolher mecanismo de KEK na Fase 1 (`Docker Secret / systemd-creds` na VPS vs Cloud KMS externo).
- Escolher método de login da Fase 1 para o Studio Web (usuário/senha local Argon2id + sessão cookie vs autenticação externa via Cloudflare Access/Authentik/Basic Auth no Caddy).

---

## Sprint 32.3 — Cloud Deployment

### Objetivos
Provisionar e endurecer o ambiente de produção pessoal na VPS Linux com Docker Compose, Caddy + TLS automático, domínio HTTPS e rotinas automatizadas de backup, atualização, rollback e observabilidade, validando ponta a ponta no Stremio Desktop/Web sem servidor local.

### Dependências
- Sprints 32.1 e 32.2 concluídas e aprovadas nos testes.
- Domínio real definido e acesso DNS + VPS Linux provisionada pelo proprietário.

### Arquivos e Módulos Provavelmente Envolvidos
- Arquivos de deploy da VPS (`Caddyfile`, `compose.prod.yml`, scripts operacionais de backup/restore `pg_dump` e rotação de logs, checklist de hardening de firewall UFW/SSH).
- Documentação operacional (`docs/CLOUD_DEPLOYMENT.md`, runbook de incidente e rollback).
- Nenhum código de regra de negócio de legendas precisa mudar aqui (salvo ajustes finos descobertos nos smoke tests HTTPS reais).

### Alterações Arquiteturais Necessárias
- Terminação TLS no Caddy com encaminhamento seguro apenas para a rede Docker interna.
- Bloqueio de acesso direto às portas `7000` (Node) e `5432` (PostgreSQL) no firewall e no Compose.
- Cron/systemd timer de backup cifrado diário do PostgreSQL + teste real de restauração (`pg_restore`) em ambiente limpo.

### Testes
- Smoke tests reais contra `https://<domínio-real>`:
  - `GET /manifest.json` e `GET /u/<profileToken>/manifest.json` (verificando headers CORS `*`, HTTPS 200, ausência de segredos).
  - Instalação no Stremio Desktop e Stremio Web (`https://web.stremio.com`) sem PNA warnings e sem nenhum processo local rodando na máquina do usuário.
  - Teste ao vivo com provedores reais (`OpenSubtitles v3`, e opcionalmente `SubDL BYOK`, `OpenSubtitles v1`, `Subtitle Sync`).
  - Teste de reboot da VPS / restart do container + teste real de restore de backup.

### Critérios de Aceite
- Usuário consegue abrir Stremio em qualquer computador/rede autorizada, carregar legendas bilíngues via HTTPS (`https://<domínio>/u/<token>/manifest.json`) com **zero** processos locais rodando na máquina pessoal.
- Backup e procedimento de rollback validados na prática antes de encerrar a sprint.

### Riscos
- Rate limit ou bloqueio por IP de provedores externos (`OpenSubtitles v3`, `SubDL`) a partir do IP do datacenter da VPS → **Mitigação:** testar especificamente na Sprint 32.3 os requests reais da VPS para `opensubtitles-v3.strem.io`, `api.opensubtitles.com` e `api.subdl.com` (muitos datacenters têm reputação distinta para Cloudflare!).
- Rate limit do Let's Encrypt por múltiplos deploys de teste → **Mitigação:** usar volume persistente `caddy_data` e staging CA durante testes iniciais.

### Decisões Pendentes do Proprietário
- Escolha do provedor/região da VPS e domínio/subdomínio real (ex.: `addon.subtitleme.com`).
- Definição do destino externo de backups (ex.: Cloudflare R2 / S3 / outro servidor).

---

## Sprint 32.4 — Companion Optional Integration

### Objetivos
Formalizar o papel opcional do Local Companion no ecossistema Cloud-first sem expor portas locais na internet e oferecendo experiência clara caso o usuário queira usar legendas locais (`.srt`/`.vtt`/`.ass`/`.ssa`) do próprio disco junto com o Addon na nuvem.

### Dependências
- Sprints 32.1–32.3 concluídas.
- Decisão do proprietário sobre o modelo preferido para legendas locais do usuário.

### Arquivos e Módulos Provavelmente Envolvidos
- `apps/stremio-addon/src/index.ts` & `src/companion/*` (garantir empacotamento/execução limpa no modo `companion` exclusivo `127.0.0.1` com `LocalDiscoveryProvider` e bugfix `INTERNAL_FILE_RE` já herdado).
- `apps/stremio-addon/src/configure/configure-page.ts` (diferenciação clara na UI entre Studio Cloud e modo Companion Local Opcional, além de eventual upload efêmero autenticado direto para o perfil Cloud se aprovado pelo proprietário).
- `apps/stremio-addon/QUICKSTART.md` & documentação de usuário.

### Alterações Arquiteturais Necessárias
Duas opções arquiteturais mutuamente compatíveis (a escolher pelo proprietário):
1. **Caminho A — Dual Addon Desacoplado (Recomendado como padrão base):** O Addon Cloud atende provedores remotos em qualquer dispositivo; o Companion local opcional continua rodando apenas em `http://127.0.0.1:7000` (instalado paralelamente no Stremio Desktop apenas quando o usuário quiser associar arquivos locais do disco, sem qualquer ponte nuvem → localhost).
2. **Caminho B — Upload Temporário Opcional via Browser para a Nuvem (Complementar):** O Studio Web Cloud permite enviar arquivos `.srt`/`.vtt`/`.ass`/`.ssa` diretamente pelo browser via HTTPS autenticado para a sessão/perfil do usuário na VPS (armazenados cifrados com TTL configurável e cota rígida, ex.: 10–25 MB por usuário), dispensando totalmente o daemon local mesmo para arquivos locais!

### Testes
- Testes automatizados de coexistência: Addon Cloud sem Companion + Companion local em `127.0.0.1` com `LocalDiscoveryProvider` + (se Caminho B for aprovado) testes de upload autenticado isolado por perfil com cota, TTL e `invalidateBySourceId`.

### Critérios de Aceite
- Addon Cloud opera 100% independente do Companion.
- Companion local opcional mantém todas as garantias da auditoria de 23 pontos (`127.0.0.1`, Host/Origin/CSRF/Token, OS Key Vault) e nunca abre portas externas.

### Riscos
- Se o Caminho B (upload para nuvem) for escolhido, aumenta superfície de armazenamento na VPS → **Mitigação:** limitar estritamente tamanho (5 MB/arquivo), cota por usuário, TTL automático e validação estrutural existente (`validateCompanionUpload`).

### Decisões Pendentes do Proprietário
- Escolher entre manter arquivos locais estritamente no **Companion local opcional (Caminho A)**, habilitar também **upload temporário autenticado para o perfil na nuvem (Caminho B)**, ou ambos.
