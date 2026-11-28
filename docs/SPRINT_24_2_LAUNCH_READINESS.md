# SubtitleMe — Sprint 24.2: Product Readiness & Launch Preparation

> **Data:** 2026-11-28  
> **Produtos contemplados:** SubtitleMe Chrome Extension `v1.0.0` (aprovada na CWS · restrita a testers) e SubtitleMe Stremio Addon `v1.0.1` (GA)  
> **Escopo:** Preparação local revisável de landing page, documentação do usuário, auditoria CWS, auditoria de privacidade e checklist de lançamento — **sem publicação, sem deploy, sem alteração de pacotes aprovados e sem commit/push**

---

## 1. Resumo Executivo

A Sprint 24.2 consolidou os materiais de produto e suporte necessários para uma futura decisão de abertura pública da **SubtitleMe Chrome Extension `v1.0.0`**, mantendo a identidade visual **Dual Track Sync** e preservando integralmente o **SubtitleMe Stremio Addon `v1.0.1`**:

- A landing page (`apps/landing-page/`) foi atualizada localmente para apresentar claramente **os dois produtos independentes**, sem misturar suas funcionalidades e sem exibir botão de instalação pública da Chrome Web Store enquanto a distribuição permanecer restrita a testers.
- Foi criada a documentação dedicada da Chrome Extension em `docs/user-guide/` (`CHROME_EXTENSION_USER_GUIDE.md`, `FAQ.md` e `COMPATIBILITY.md`).
- Foram concluídas a auditoria de prontidão da Chrome Web Store e a auditoria cruzada de privacidade (sem alterar a política hospedada em `privacy-policy/index.html`).

---

## 2. Auditoria da Experiência Atual (Fase 1)

| Área | Situação atual (pré-Sprint 24.2) | Problema identificado | Ação recomendada / executada |
| :--- | :--- | :--- | :--- |
| **Hero da Landing Page** | Apresentava apenas *"Legendas bilíngues simultâneas no Stremio Desktop"*. | Visitantes vindos da Chrome Extension não reconheciam o produto de navegador logo na primeira dobra. | Atualizado para apresentar o SubtitleMe como solução de legendas simultâneas nos dois produtos (`Chrome Extension v1.0.0` + `Stremio Addon v1.0.1`), sem CTA de instalação pública da CWS. |
| **Apresentação dos Produtos** | Não havia seção dedicada para a Chrome Extension; `siteContent.ts` a listava como *"v1.0.0 RC (não publicada)"*. | Informação desatualizada frente ao baseline (`v1.0.0` aprovada na CWS para testers) e ausência de destaque para `TextTrack`, `.srt`/`.vtt` local e aviso de compatibilidade. | Criado componente `ProductsSection.vue` (`#produtos`) separando claramente Produto 1 (Chrome Extension `v1.0.0`) e Produto 2 (Stremio Addon `v1.0.1`). |
| **Privacidade na Landing Page** | Seção `#privacidade` citava apenas o Local Companion `127.0.0.1` e não linkava `./privacy-policy/`. | Faltava acesso direto à política hospedada da extensão e descrição explícita do processamento local no navegador (`chrome.storage.local`, `IndexedDB`, hostname/eventos em memória). | Atualizado `PrivacySection.vue` com descrição fiel do processamento local e botão direto para `./privacy-policy/`. |
| **Footer** | Agrupava documentação em coluna única voltada ao Stremio Addon. | Misturava contexto dos dois produtos e omitia links da extensão e da política `./privacy-policy/`. | Reestruturado `SiteFooter.vue` em colunas separadas: *Chrome Extension (v1.0.0)*, *Stremio Addon (v1.0.1)* e *Projeto e Suporte*. |
| **Documentação do Usuário (Chrome)** | Informações espalhadas entre `STORE_LISTING.md`, `README.md` e `SPRINT_24_0_LAUNCH_PREPARATION.md`. | Faltavam guias dedicados de uso, FAQ e matriz de compatibilidade para usuários finais da extensão. | Criados `docs/user-guide/CHROME_EXTENSION_USER_GUIDE.md`, `FAQ.md` e `COMPATIBILITY.md`. |
| **Política de Privacidade hospedada** | `apps/landing-page/public/privacy-policy/index.html` usa paleta legada (`#0B0D12` / `#B4A9FF`). | Pequena divergência cromática frente à paleta Dual Track Sync (`#070B09` / `#10B981`). | **Não alterada nesta sprint** (restrição obrigatória). Recomendado harmonizar visualmente em sprint futura sem alterar o texto jurídico. |
| **Idioma da Landing Page** | Conteúdo apenas em `pt-BR`. | Listagem CWS e política de privacidade são bilíngues (`en` e `pt-BR`). | Mantido em `pt-BR` nesta sprint para revisão; recomendada versão `en` opcional em sprint futura pós-abertura. |

---

## 3. Alterações Realizadas e Materiais Produzidos (Fases 2 e 3)

### Landing Page (`apps/landing-page/` — alterações apenas locais)
- `apps/landing-page/src/components/ProductsSection.vue` *(novo)* — apresentação dedicada e separada de **Produto 1 — Chrome Extension (`v1.0.0`)** (com aviso explícito de compatibilidade e status *restrito a testers*) e **Produto 2 — Stremio Addon (`v1.0.1`)**.
- `apps/landing-page/src/components/HeroSection.vue` — headline e resumo abrangendo os dois produtos; CTAs adequados ao estado atual (`Conhecer os produtos` e `Instalar Stremio v1.0.1`, sem botão de instalação pública da CWS).
- `apps/landing-page/src/components/SiteHeader.vue` — adicionado item de navegação `Produtos` (`#produtos`).
- `apps/landing-page/src/components/PrivacySection.vue` — descrição precisa do processamento local nos dois produtos e link direto para `./privacy-policy/`.
- `apps/landing-page/src/components/SiteFooter.vue` — colunas separadas para Chrome Extension, Stremio Addon e Projeto/Suporte.
- `apps/landing-page/src/data/siteContent.ts` — metadados atualizados da Chrome Extension `v1.0.0` e novos links para `docs/user-guide/*`.
- `apps/landing-page/src/App.vue` — montagem de `ProductsSection`.
- `tests/unit/landing-page.test.ts` — novo teste automatizado validando `#produtos`, ausência de CTA público da CWS e links para `./privacy-policy/`.

### Documentação do Usuário (`docs/user-guide/`)
- [`docs/user-guide/CHROME_EXTENSION_USER_GUIDE.md`](user-guide/CHROME_EXTENSION_USER_GUIDE.md)
- [`docs/user-guide/FAQ.md`](user-guide/FAQ.md)
- [`docs/user-guide/COMPATIBILITY.md`](user-guide/COMPATIBILITY.md)

---

## 4. Auditoria de Prontidão da Chrome Web Store (Fase 4)

Auditoria baseada exclusivamente nos artefatos reais no repositório (`apps/chrome-extension/public/manifest.json`, `docs/STORE_LISTING.md`, `docs/CHROME_PRIVACY_POLICY.md`, `apps/chrome-extension/public/icons/`):

| Item da Listagem CWS | Estado auditado no repositório | Parecer e recomendações |
| :--- | :--- | :--- |
| **Nome do produto** | `SubtitleMe` (idêntico no `manifest.json` e `STORE_LISTING.md`). | **Consistente.** |
| **Descrição curta (`<= 132` chars)** | EN (`119` chars) e PT-BR (`121` chars) em `docs/STORE_LISTING.md`. | **Conforme limite da CWS** e alinhada ao escopo real (`HTML5`, `.srt`/`.vtt`). |
| **Descrição completa** | Bilíngue (`en` / `pt-BR`), detalha recursos reais e inclui seção explícita de *Known Limitations / Limitações Conhecidas*. | **Forte e honesta.** Recomendação futura: adicionar link para `docs/user-guide/CHROME_EXTENSION_USER_GUIDE.md` quando o site/docs estiverem atualizados. |
| **Categoria** | Não armazenada no repositório (definida diretamente no painel CWS pelo proprietário). | **Sem evidência de incorreção** — conferir no painel CWS se permanece coerente (ex.: *Produtividade* ou *Educação*) antes de abrir ao público. |
| **Ícones (`16`, `32`, `48`, `128`)** | Presentes em `apps/chrome-extension/public/icons/` e declarados no `manifest.json`. | **Íntegros e aprovados pela CWS.** *(Nota: mantêm a identidade da build `1.0.0` aprovada; não alterar na `v1.0.0`.)* |
| **Capturas de tela** | Capturas submetidas no painel CWS foram ajustadas pelo proprietário; evidência adicional recente gerada no QA Lab (`docs/screenshots/qa-lab-evidence.png`). | Recomendação opcional antes da abertura pública: incluir uma captura mostrando o QA Lab com 3 faixas (`pt-BR`, `en`, `es`) e overlay bilíngue limpo (sem sobreposição da legenda nativa) — **apenas via painel CWS se o proprietário julgar útil, sem nova submissão de pacote**. |
| **Justificativa de permissões** | `storage`, `activeTab` e `scripting` — privilégio mínimo, sem host permissions amplas. | **Totalmente consistente** entre `manifest.json`, `STORE_LISTING.md` e política de privacidade. |
| **Single Purpose** | Exibir duas faixas de legenda simultâneas em players HTML5 compatíveis. | **Claro e bem delimitado.** |
| **Política e declarações de privacidade** | URL hospedada (`https://marquinhus0.github.io/SubtitleMe/privacy-policy/`) e `docs/CHROME_PRIVACY_POLICY.md` idênticas. | **100% consistentes.** |

---

## 5. Auditoria de Privacidade (Fase 5)

Comparação cruzada realizada entre `apps/landing-page/public/privacy-policy/index.html`, `docs/CHROME_PRIVACY_POLICY.md`, `apps/chrome-extension/public/manifest.json` e `docs/STORE_LISTING.md`:

| Ponto auditado | Política hospedada (`privacy-policy/index.html`) | Documentação local (`CHROME_PRIVACY_POLICY.md`) | Manifest / Comportamento real | Resultado |
| :--- | :--- | :--- | :--- | :--- |
| **Permissões** | `storage`, `activeTab`, `scripting` | `storage`, `activeTab`, `scripting` | `["storage", "activeTab", "scripting"]` | **Consistente** |
| **Armazenamento local** | `chrome.storage.local` + `IndexedDB` (`subtitleme-local-subtitles`) | Idêntico | Idêntico | **Consistente** |
| **Processamento em memória (hostname e eventos do player)** | Explicitamente declarado em EN e PT-BR (leitura transitória apenas em memória, sem gravação ou transmissão) | Idêntico | Alinhado ao `player-lifecycle.ts` / `VideoStatus.vue` | **Consistente** |
| **Requisições externas e telemetria** | Zero (`fetch`, `XHR`, `WebSocket`, `sendBeacon`), sem analytics/ads | Idêntico | Zero endpoints externos | **Consistente** |
| **Remoção de dados** | `Settings → Privacy → Clear All Data` / `Configurações → Privacidade → Limpar Todos os Dados` | Idêntico | Implementado em `options/App.vue` | **Consistente** |

> **Conclusão da auditoria de privacidade:** Nenhuma inconsistência factual encontrada entre a política hospedada, a documentação local e o manifest aprovado. A política hospedada foi preservada intacta.

---

## 6. Checklist de Lançamento (Fase 6)

- [x] Landing page revisada (alterações locais prontas para revisão).
- [x] Documentação concluída (`docs/user-guide/CHROME_EXTENSION_USER_GUIDE.md`).
- [x] FAQ concluído (`docs/user-guide/FAQ.md`).
- [x] Matriz de compatibilidade concluída (`docs/user-guide/COMPATIBILITY.md`).
- [x] Política de privacidade revisada (100% consistente; preservada intacta).
- [x] Materiais da Chrome Web Store auditados.
- [x] Capturas de tela revisadas.
- [x] Experiência de instalação revisada.
- [x] Revisão final de QA (build, TypeScript, ESLint, Vitest e Playwright desktop/mobile).
- [ ] **Aprovação explícita do proprietário para distribuição pública.**

---

## 7. Riscos, Pendências e Recomendações para Abertura Pública

### Riscos e Pontos de Atenção
1. **Expectativa de usuários sobre Netflix/YouTube:** usuários podem instalar a extensão esperando suporte automático a streamings com DRM. *Mitigação:* avisos explícitos mantidos na landing page, no `FAQ.md`, no `COMPATIBILITY.md` e na descrição da CWS.
2. **Alterações locais ainda não publicadas:** as melhorias na landing page e a nova documentação `docs/user-guide/` existem apenas localmente até autorização de commit, push e deploy do GitHub Pages.
3. **Alinhamento do CTA da Chrome Web Store:** somente **após** o proprietário alterar a visibilidade na CWS de *testers* para *pública*, atualizar `ProductsSection.vue` para incluir o botão oficial da Chrome Web Store.

### Recomendações para a Decisão de Abertura Pública
1. Revisar localmente a landing page atualizada (`pnpm --filter @subtitleme/landing-page dev`) e os 3 documentos em `docs/user-guide/`.
2. Autorizar commit/push das melhorias documentais e deploy no GitHub Pages.
3. No momento escolhido pelo proprietário, liberar a distribuição pública na Chrome Web Store e, em seguida, adicionar o CTA oficial da loja na landing page.
