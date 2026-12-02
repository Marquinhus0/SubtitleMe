# SPRINT 29.14.1 — FORMAL OWNER DECISION: ALTERNATIVE A

**Projeto:** SubtitleMe — Chrome Extension `2.0.0` (RC Local)  
**Data:** 2026-12-01  
**Status da Decisão:** `ALTERNATIVE_A_SELECTED_BY_OWNER`  
**Documento de Referência:** `docs/SPRINT_29_14_OTT_RISK_REVIEW_DISTRIBUTION_DECISION.md`  
**Branch:** `sprint-29-7-1-security-hardening`  
**HEAD:** `ab894fe1cedb17ee9a0cf0e25795a6997506dc49`  
**RC ZIP (imutável):** `artifacts/chrome-web-store-v2.0.0/rc-package/subtitleme-chrome-v2.0.0.zip`  
**SHA-256 RC:** `692c0bbe4e52b9592e7726e871cfd16e7c8685999dceb588470e7392edd89c0b`

---

## 1. Decisão Formal do Proprietário

O proprietário decidiu formalmente pela:

> **ALTERNATIVA A — MANTER NETFLIX, PRIME VIDEO E MAX (`ALTERNATIVE_A_SELECTED_BY_OWNER`).**

A versão candidata **SubtitleMe Chrome Extension 2.0.0** preservará integralmente as três integrações OTT já validadas (`18/18 PASS` em sessões autenticadas reais), sem remoção preventiva de nenhuma plataforma e sem reconstrução do pacote RC atual.

---

## 2. Escopo Técnico Aprovado

| Componente / Mecanismo | Decisão | Escopo Preservado |
| :--- | :--- | :--- |
| **Netflix** | Manter | Integração baseada em `window.netflix.appContext` e `PerformanceObserver`. |
| **Prime Video** | Manter | Integração com *prototype wrapping* somente-leitura de `Response` e `XMLHttpRequest`. |
| **Max / HBO Max** | Manter | Integração baseada em `PerformanceObserver` e processamento de manifestos DASH (`.mpd`). |
| **`world: MAIN`** | Manter | Execução exclusivamente sob permissões opcionais e *opt-in* explícito do usuário. |
| **Permissões Opcionais** | Manter | Preservar integralmente o escopo atual de `optional_host_permissions` (`host_permissions` vazio). |
| **Comunicação `MAIN` ↔ `ISOLATED`** | Manter | Preservar integralmente as defesas Zero Trust existentes (checagem de origem/fonte, schema estrito, isolamento de `chrome.*` APIs, limites de payload e caches limitados). |

---

## 3. Registro Formal de Riscos Reconhecidos

Ao selecionar `ALTERNATIVE_A_SELECTED_BY_OWNER`, o proprietário reconhece formalmente os seguintes riscos técnicos e de revisão documentados nas Sprints 29.9, 29.10 e 29.14:

1. **Netflix:** dependência de API privada (`window.netflix.appContext`) e possibilidade de quebra após atualizações do player da plataforma.
2. **Prime Video:** maior risco de escrutínio (ou rejeição pontual) na revisão manual da Chrome Web Store devido ao *prototype wrapping* somente-leitura de `Response` e `XMLHttpRequest`.
3. **Max / HBO Max:** dependência da estrutura e acessibilidade dos manifestos DASH (`.mpd`) com `credentials: 'omit'`.
4. **`world: MAIN`:** compartilhamento do contexto JavaScript com a página hospedeira, exigindo manutenção rigorosa das barreiras Zero Trust.
5. **Termos de Uso das plataformas OTT:** enquadramento contratual e jurídico das integrações permanece **não confirmado** (`PENDENTE DE AVALIAÇÃO JURÍDICA`).

> **Aviso de escopo e limitação:** Esta decisão do proprietário de manter as integrações **não constitui parecer jurídico**, **não representa autorização ou endosso das plataformas OTT** e **não oferece garantia de aprovação pela Chrome Web Store**.

---

## 4. Pendências Jurídicas e de Publicação (Registradas Separadamente)

A escolha estratégica da Alternativa A **não autoriza publicação, deploy ou operações remotas**. Permanecem formalmente abertas as seguintes pendências:

### 4.1 Pendência Jurídica
- [ ] **Avaliação jurídica formal:** obter avaliação jurídica adequada sobre os mecanismos OTT implementados (Netflix, Prime Video e Max) e os respectivos Termos de Uso das plataformas.

### 4.2 Pendências Operacionais e de Publicação (Chrome Web Store)
- [ ] **Screenshots OTT reais (`05`, `06`, `07`):** localizar, inspecionar (ausência de PII) e registrar com SHA-256 as três capturas reais de Netflix, Prime Video e Max em `artifacts/chrome-web-store-v2.0.0/`.
- [ ] **Política de Privacidade na URL oficial (`CWS-29.9-01`):** atualizar a política de privacidade hospedada na URL oficial, somente mediante autorização explícita de deploy.
- [ ] **Consolidação final dos materiais de submissão:** consolidar todos os artefatos finais exigidos para o envio à Chrome Web Store.
- [ ] **Autorização explícita para operações remotas ou publicação:** obter autorização formal antes de qualquer commit, push, merge, tag, GitHub Release, deploy, upload para a Chrome Web Store ou mudança de distribuição de *testers* para *pública*.

---

## 5. Proteção do Release Candidate e Restrições Aplicadas

- **Branch preservada:** `sprint-29-7-1-security-hardening`
- **HEAD preservado:** `ab894fe1cedb17ee9a0cf0e25795a6997506dc49`
- **ZIP RC preservado (não reconstruído/não sobrescrito):** `artifacts/chrome-web-store-v2.0.0/rc-package/subtitleme-chrome-v2.0.0.zip`
- **SHA-256 verificado:** `692c0bbe4e52b9592e7726e871cfd16e7c8685999dceb588470e7392edd89c0b`
- **Ações bloqueadas e não executadas:** nenhuma alteração em código, `manifest.json` ou ZIP; nenhum commit, push, merge, rebase, tag, release, deploy, upload à CWS ou alteração de visibilidade de *testers* para *pública*.
