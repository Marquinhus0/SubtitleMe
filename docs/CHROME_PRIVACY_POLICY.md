# Privacy Policy — SubtitleMe Chrome Extension

**Last Updated:** 2026-12-01  
**Applies to:** SubtitleMe Chrome Extension `v2.0.0` (Manifest V3)

---

## English (`en`)

### 1. Zero Telemetry & Zero Developer Servers
SubtitleMe is designed to operate **100% locally inside your browser**:
- SubtitleMe has **no developer backend, no cloud accounts, no analytics, no telemetry, and no advertising SDKs**.
- We do **not** collect, transmit to our own or third-party servers, store remotely, sell, or share any personal data, browsing history, viewing history, or subtitle files.

### 2. Optional Streaming Integrations & Direct Platform CDN Requests
By default, SubtitleMe operates exclusively on standard HTML5 `<video>` players (`TextTrack`) and locally imported `.srt`/`.vtt` files without making network requests.

Only if you **explicitly opt in** by granting optional host permissions for a supported streaming platform (`*://*.netflix.com/*`, `*://*.primevideo.com/*`, `*://*.max.com/*`, or `*://*.hbomax.com/*`):
- Chrome dynamically registers read-only platform scripts in the page's `MAIN` execution world and the extension's `ISOLATED` world solely on the domain(s) you authorized.
- When you select two native subtitle languages during playback, the extension performs **credential-less HTTPS `fetch` requests (`credentials: 'omit'`) directly to the streaming platform's own CDN** to retrieve only the selected subtitle files (`.vtt` / `.ttml`) and, on Max, the active DASH `.mpd` manifest.
- These requests are **not** sent to SubtitleMe or any third-party server, never include cookies or authentication headers, enforce strict HTTPS validation (including post-redirect checks), and enforce strict streaming size limits (**2 MB** for DASH manifests, **4 MB** for subtitle tracks).
- Captured streaming subtitles are processed and cached **strictly in volatile RAM** (bounded LRU cache of up to 24 entries) and are discarded when you close the player or tab. They are never saved to disk or transmitted externally.

### 3. Local Storage on Your Device
All persistent user data stays strictly on your device:
- **Preferences (`chrome.storage.local`):** interface language, preferred subtitle languages, visual appearance settings (including independent Primary/Secondary styles, presets, and positioning), and timing offsets.
- **Imported Subtitles (`IndexedDB`):** `.srt` and `.vtt` files voluntarily selected by you are parsed and stored exclusively inside your browser's local `IndexedDB` (`subtitleme-local-subtitles`) and are never uploaded externally.
- You can delete all locally stored preferences and subtitles at any time via **Settings → Privacy → Clear All Data**.

### 4. Permissions & Revocation
SubtitleMe uses least-privilege Manifest V3 permissions:
- `storage`: saves your local preferences in `chrome.storage.local`.
- `activeTab` and `scripting`: inject the content script on demand in the active tab to detect compatible HTML5 `<video>` players, read accessible tracks, render the dual-subtitle Shadow DOM overlay, and register/unregister optional streaming scripts when you opt in or revoke access.
- `optional_host_permissions` (`*://*.netflix.com/*`, `*://*.primevideo.com/*`, `*://*.max.com/*`, `*://*.hbomax.com/*`): requested **only** when you click **Enable** for a specific platform in the popup.
- **How to revoke access:** Click **Disable** in the SubtitleMe popup while on the platform, or remove site access anytime in Chrome at `chrome://extensions` → **SubtitleMe** → **Site access**. Revoking permission immediately unregisters the platform's scripts.
- SubtitleMe never reads cookies, passwords, payment details, form inputs, or unrelated browsing data, and never bypasses DRM.

---

## Português (Brasil) (`pt-BR`)

### 1. Zero Telemetria e Sem Servidores Próprios
O SubtitleMe foi projetado para funcionar **100% localmente no seu navegador**:
- O SubtitleMe **não possui backend próprio, contas na nuvem, analytics, telemetria ou SDKs de anúncios**.
- Não coletamos, não enviamos para servidores próprios ou de terceiros, não armazenamos remotamente, não vendemos e não compartilhamos dados pessoais, histórico de navegação, histórico de vídeos ou arquivos de legenda.

### 2. Integrações Opcionais de Streaming e Requisições Diretas às CDNs
Por padrão, o SubtitleMe opera apenas em players HTML5 padrão (`TextTrack`) e arquivos `.srt`/`.vtt` importados localmente, sem realizar requisições de rede.

Somente se você **ativar explicitamente (opt-in)** concedendo permissões opcionais para um domínio de streaming suportado (`*://*.netflix.com/*`, `*://*.primevideo.com/*`, `*://*.max.com/*` ou `*://*.hbomax.com/*`):
- O Chrome registra dinamicamente scripts da plataforma no contexto `MAIN` e no contexto `ISOLATED` apenas nos domínios autorizados por você.
- Quando você escolhe dois idiomas nativos durante a reprodução, a extensão realiza **requisições HTTPS sem credenciais (`credentials: 'omit'`) diretamente para a CDN da própria plataforma de streaming** para baixar exclusivamente as faixas de legenda selecionadas (`.vtt` / `.ttml`) e, na Max, o manifesto DASH `.mpd` ativo.
- Essas requisições **não** são enviadas para servidores do SubtitleMe nem de terceiros, nunca enviam cookies ou credenciais, validam HTTPS estrito (inclusive pós-redirecionamento) e impõem limites de tamanho em streaming (**2 MB** para manifestos `.mpd` e **4 MB** para faixas de legenda).
- As legendas capturadas de plataformas OTT são processadas e mantidas **exclusivamente em memória volátil (RAM)** (cache LRU limitado a 24 entradas) e descartadas ao fechar o player ou a aba — nunca são salvas em disco nem enviadas externamente.

### 3. Armazenamento Local no Seu Dispositivo
Todos os dados persistentes permanecem exclusivamente no seu dispositivo:
- **Preferências (`chrome.storage.local`):** idioma da interface, idiomas padrão, personalização visual avançada (estilos independentes Principal/Secundária, presets e posicionamento) e deslocamentos de sincronização.
- **Legendas Importadas (`IndexedDB`):** arquivos `.srt` e `.vtt` selecionados voluntariamente por você são processados e salvos exclusivamente no `IndexedDB` local (`subtitleme-local-subtitles`), nunca enviados para servidores externos.
- Você pode apagar todos os dados a qualquer momento em **Configurações → Privacidade → Limpar Todos os Dados**.

### 4. Permissões e Revogação
O SubtitleMe utiliza permissões de privilégio mínimo do Manifest V3:
- `storage`: salva suas preferências locais em `chrome.storage.local`.
- `activeTab` e `scripting`: injetam o content script sob demanda na aba ativa para detectar vídeos HTML5 compatíveis, ler faixas acessíveis, renderizar o overlay em Shadow DOM e registrar/remover os scripts opcionais de streaming conforme seu consentimento.
- `optional_host_permissions` (`*://*.netflix.com/*`, `*://*.primevideo.com/*`, `*://*.max.com/*`, `*://*.hbomax.com/*`): solicitadas **somente** quando você clica em **Ativar** no popup para aquela plataforma.
- **Como revogar o acesso:** Clique em **Desativar** no popup do SubtitleMe na aba da plataforma ou remova o acesso em `chrome://extensions` → **SubtitleMe** → **Acesso ao site**. A revogação desregistra imediatamente os scripts daquela plataforma.
- O SubtitleMe não lê cookies, senhas, dados de pagamento, formulários ou navegação não relacionada, e nunca contorna DRM.
