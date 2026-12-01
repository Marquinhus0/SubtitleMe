# SPRINT 29.6 — ADVANCED APPEARANCE CUSTOMIZATION

**Projeto:** SubtitleMe (TypeScript + pnpm + Vue 3 + Vite — Extensão Chrome Manifest V3)  
**Branch:** `sprint-29-4-hardening`  
**HEAD:** `2ba03ccbcfcf469d953da46fad0a4546ab023a22` (os 6 commits locais da consolidação permanecem intactos; nenhum commit novo criado)  
**Data:** 2026-11-29

---

## 1. Auditoria da implementação original (Fase 1)

Antes de qualquer alteração, a arquitetura de aparência foi auditada ponta a ponta:
- **UI atual:** Seção `appearance` embutida diretamente em `apps/chrome-extension/src/options/App.vue` (~160 linhas) com controles globais simples (`fontFamily`, `fontSize`, `primaryColor`, `secondaryColor`, `backgroundOpacity`, `textOutline`, `textShadow`, `position: 'top' | 'bottom'`, `lineSpacing`) e pré-visualização em `apps/chrome-extension/src/components/SubtitlePreview.vue`.
- **Tipos e validação:** `SubtitleAppearanceSettings` em `packages/shared-types/src/settings.ts` e `validateSettings` em `packages/shared-types/src/settings-validation.ts`.
- **Persistência:** `useSettingsStore` (`apps/chrome-extension/src/stores/settings.store.ts`) via `createSettingsRepository` (`packages/subtitle-storage/src/settings-repository.ts`) gravando em `chrome.storage.local` sob `SETTINGS_STORAGE_KEY` (`subtitleme.settings`) e propagando mudanças para o content script via `chrome.storage.onChanged`.
- **Renderização real:** `OverlayManager` (`apps/chrome-extension/src/content/overlay-manager.ts`) delegando para `createShadowSubtitleRenderer` (`packages/subtitle-renderer/src/shadow-renderer.ts`).
- **Lacuna arquitetural identificada:** `SubtitlePreview.vue` duplicava manualmente as regras de `textShadow`, `backgroundColor` e `fontSize` do `shadow-renderer.ts`, e não havia estilos independentes por idioma (Primary vs. Secondary), presets visuais ou posicionamento fino.

---

## 2. Decisões de UX e arquitetura

1. **Motor de estilo único compartilhado (`style-engine.ts`):** Criado `packages/subtitle-renderer/src/style-engine.ts` (`computeOverlayStyles`, `resolveEffectiveAppearance`, `computeTrackTextShadow`, `hexToRgba`) consumido tanto pelo `createShadowSubtitleRenderer` (`OverlayManager`) quanto pelo `SubtitlePreview.vue`, garantindo fidelidade visual entre o Live Preview e o overlay real nos players OTT.
2. **Hierarquia limpa sem sobrecarga visual:** A seção Appearance foi extraída para `AppearanceEditor.vue` e `TrackStyleEditor.vue` seguindo a ordem:
   1. **Live Preview** (imediato, responsivo, exibindo Primary e Secondary simultaneamente com badges de posição e tamanhos)
   2. **Visual Presets** (`Cinema`, `Minimal`, `High Contrast`, `Classic`, `Custom`)
   3. **Primary Subtitle** (controles essenciais visíveis + painel expansível *Advanced styling* para padding, border-radius, contorno e sombra)
   4. **Secondary Subtitle** (cartão independente com a mesma estrutura)
   5. **Global Positioning & Layout** (Vertical Top/Center/Bottom, Horizontal Left/Center/Right, Max Width, Line Spacing, Subtitle Gap + painel expansível *Fine positioning* para Offset X, Offset Y e Edge Margin)
   6. **Reset Appearance to Defaults** (restaura apenas `appearance`, preservando idiomas, sincronização e arquivos locais)
3. **Fontes 100% locais e de sistema:** 8 famílias locais/sistema sem carregamento remoto (`Inter`, `System Sans`, `Roboto / Arial`, `Segoe UI / Helvetica`, `Trebuchet MS`, `Verdana / Tahoma`, `Georgia Serif`, `JetBrains Mono / Monospace`), com flag `supportsExtraBold` restringindo o peso `800` apenas às famílias compatíveis (com fallback automático para `700`).
4. **Acessibilidade & i18n:** Labels explícitos (`<label for>` e `aria-labelledby`), `role="group"`, `aria-pressed`, `aria-expanded`, sliders com valores numéricos visíveis e suporte completo em inglês (`en`) e português do Brasil (`pt-BR`).

---

## 3. Modelo de configurações (`SubtitleAppearanceSettings`)

Reutilizando o mesmo `SubtitleMeSettings` e `chrome.storage.local` (sem sistema paralelo):
- **Campos espelho v1 preservados:** `fontFamily`, `fontSize`, `primaryColor`, `secondaryColor`, `backgroundOpacity`, `textOutline`, `textShadow`, `position`, `lineSpacing` (mantidos sincronizados automaticamente por `useSettingsStore` para compatibilidade com controles rápidos do Popup e testes existentes).
- **Novos campos estruturados:**
  - `preset: 'cinema' | 'minimal' | 'high-contrast' | 'classic' | 'custom'`
  - `primary: SubtitleTrackStyle` e `secondary: SubtitleTrackStyle` (independentes): `fontFamily`, `fontSize (12–48)`, `fontWeight (400|500|600|700|800)`, `italic`, `textAlign (left|center|right)`, `textColor`, `backgroundEnabled`, `backgroundColor`, `backgroundOpacity (0–1)`, `paddingX (0–32)`, `paddingY (0–24)`, `borderRadius (0–24)`, `outlineEnabled`, `outlineColor`, `outlineWidth (0.5–4)`, `shadowEnabled`, `shadowIntensity (0–1)`, `shadowBlur (0–24)`.
  - `positioning: SubtitlePositioningSettings`: `verticalPosition (top|center|bottom)`, `horizontalPosition (left|center|right)`, `offsetX (-40..40%)`, `offsetY (-40..40%)`, `edgeMargin (0..20%)`, `maxWidth (40..100%)`, `lineSpacing (1.0..2.2)`, `subtitleGap (0..32px)`.

---

## 4. Compatibilidade retroativa e persistência

- Configurações antigas (v1 sem `primary`, `secondary`, `positioning` ou `preset`) são migradas automaticamente dentro de `validateSettings()` em `packages/shared-types/src/settings-validation.ts` com **zero erros de validação**, preservando exatamente fonte, tamanho, cores, opacidade, contorno, sombra, posição e espaçamento do usuário.
- Valores inválidos ou fora dos limites seguros são normalizados/clampados com relato de erro em `validateSettings()`.
- Aplicar presets ou restaurar padrões de aparência nunca altera `general` (idiomas/ordem), `sync` (offsets), `shortcuts` nem os arquivos locais em IndexedDB.

---

## 5. Arquivos criados e modificados

### Criados
- `packages/subtitle-renderer/src/style-engine.ts` — motor compartilhado de estilos e posicionamento.
- `apps/chrome-extension/src/components/TrackStyleEditor.vue` — editor independente de faixa (Primary/Secondary) com seção expansível de estilo avançado.
- `apps/chrome-extension/src/components/AppearanceEditor.vue` — editor completo de aparência com Live Preview, Presets, Primary/Secondary, Posicionamento Global e Reset.
- `tests/unit/advanced-appearance.test.ts` — 7 testes unitários e de integração cobrindo independência, persistência, presets, migração v1, validação/clamp, renderização Shadow DOM/OTT e Live Preview bilíngue.
- `docs/SPRINT_29_6_ADVANCED_APPEARANCE_CUSTOMIZATION.md` — este relatório.

### Modificados
- `packages/shared-types/src/settings.ts` — novos tipos, `SETTINGS_CONSTRAINTS`, `SUBTITLE_FONT_FAMILIES`, `APPEARANCE_PRESETS`, `createAppearanceFromPreset` e `DEFAULT_SETTINGS`.
- `packages/shared-types/src/settings-validation.ts` — validação estrita e migração retroativa v1 -> per-track/positioning.
- `packages/subtitle-renderer/src/index.ts` — exportação do `style-engine.ts`.
- `packages/subtitle-renderer/src/shadow-renderer.ts` — renderização via `computeOverlayStyles` com estilos independentes por slot e posicionamento avançado.
- `apps/chrome-extension/src/stores/settings.store.ts` — ações `updateTrackStyle`, `updatePositioning`, `applyAppearancePreset`, `resetAppearanceToDefaults` e sincronização dos campos espelho.
- `apps/chrome-extension/src/components/SubtitlePreview.vue` — Live Preview alimentado por `computeOverlayStyles`.
- `apps/chrome-extension/src/options/App.vue` — substituição do bloco inline de aparência por `<AppearanceEditor />`.
- `apps/chrome-extension/src/i18n/en.ts` e `apps/chrome-extension/src/i18n/pt-BR.ts` — traduções completas da nova seção Appearance.

---

## 6. Testes executados e resultados

| Verificação | Resultado | Detalhes |
| :--- | :--- | :--- |
| `corepack pnpm -r typecheck` | **PASS** | 9/9 pacotes |
| `corepack pnpm lint` | **PASS** | 0 erros, 0 warnings |
| `corepack pnpm test` | **PASS** | **53/53** arquivos Vitest — **279 passed \| 1 skipped** (+7 novos testes em `advanced-appearance.test.ts`) |
| `corepack pnpm -r build` | **PASS** | 9/9 pacotes + 5 builds Vite da extensão Chrome |
| E2E suites (7 suítes) | **PASS (7/7)** | `qa-lab.mjs`, `qa-lab-shadow.mjs`, `qa-lab-iframes.mjs`, `qa-lab-adapters.mjs`, `chrome-extension.mjs`, `qa-lab-custom-renderer.mjs`, `qa-lab-prime-video.mjs` |

---

## 7. Evidências visuais

Capturas geradas diretamente na extensão compilada (`apps/chrome-extension/dist/options/index.html`) em Chromium real:
- `appearance-en-default.png` — Seção Appearance em inglês com Live Preview, 5 Presets, Primary/Secondary independentes, Global Positioning e Reset.
- `appearance-ptbr-high-contrast.png` — Seção Appearance em português (pt-BR) com preset *Alto Contraste* ativo e painéis expansíveis (*Estilo avançado* e *Ajuste fino de posição*) abertos.

---

## 8. Limitações conhecidas e integridade

- **Limitações:** A fonte `Inter` depende de disponibilidade local do sistema operacional; quando ausente, o navegador usa automaticamente `system-ui, -apple-system, sans-serif` (sem download remoto). O peso `800` é exibido apenas para famílias com suporte declarado e normalizado para `700` nas demais.
- **Integridade dos releases históricos (SHA-256 verificados):**
  - `dist/release/subtitleme-chrome-v1.0.0.zip`: `1AD6F228390B3CE17E77A4A863BABD2655D281F9F4B3A7AEC01D58DDC9DC0F99` (**Intacto**)
  - `dist/release/subtitleme-stremio-v1.0.1.tar.gz`: `AE0C27694B609C9585266AF4A8F72F55A9E1412E78A58A1BE2C6061A08B40E5D` (**Intacto**)
- **Manifest e governança:** `manifest.json` não foi alterado; nenhuma permissão, dependência externa ou backend foi adicionado; nenhum commit, push, merge, tag ou publicação foi executado.
