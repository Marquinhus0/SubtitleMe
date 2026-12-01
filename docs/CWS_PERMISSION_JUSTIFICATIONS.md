# Chrome Web Store Permission Justifications — SubtitleMe v2.0.0

**Data:** 2026-12-01  
**Extensão:** SubtitleMe Chrome Extension `v2.0.0` (Manifest V3)  
**Nota de transparência:** Este documento prepara as justificativas técnicas para o painel de revisão da Chrome Web Store. Ele **não** afirma aprovação antecipada pela equipe da Chrome Web Store.

---

## 1. Single Purpose Description
SubtitleMe has a single, narrow purpose: **displaying two independent subtitle tracks simultaneously over compatible HTML5 video players and opt-in streaming players (Netflix, Prime Video, and Max) for language learning and bilingual viewing.** All permissions, UI controls (Popup, Advanced Appearance Editor, Local `.srt`/`.vtt` Importer), and scripts exist exclusively to fulfill this single purpose.

---

## 2. Individual Permission Justifications

### `storage`
Used exclusively to persist the user's local preferences (`chrome.storage.local`, key `subtitleme.settings`): interface language (`en`/`pt-BR`), preferred subtitle languages, stacking order, independent Primary/Secondary appearance settings (typography, colors, backgrounds, presets, positioning), and timing offsets. No personal identifiers or browsing history are stored.

### `activeTab`
Used only when the user clicks the extension icon on a generic HTML5 video page, granting temporary, on-demand access to the currently active tab to inspect compatible `<video>` elements and accessible `TextTrack`s without requesting permanent broad host permissions (`<all_urls>` is never requested).

### `scripting`
Used for two strictly scoped purposes:
1. Injecting `content/index.js` (`ISOLATED` world) on demand into the active tab to detect `<video>` elements and mount the Shadow DOM dual-subtitle overlay.
2. Dynamically registering and unregistering the opt-in platform scripts via `chrome.scripting.registerContentScripts` / `unregisterContentScripts` in `background/service-worker.js` strictly in response to `chrome.permissions.onAdded` and `chrome.permissions.onRemoved` for the four declared `optional_host_permissions` origins.

### `optional_host_permissions`
Declared origins:
- `*://*.netflix.com/*`
- `*://*.primevideo.com/*`
- `*://*.max.com/*`
- `*://*.hbomax.com/*`

**Why optional (not required at install):** Zero streaming host permissions are requested when installing SubtitleMe. Each origin is requested at runtime via `chrome.permissions.request()` **only after an explicit user click** on **Enable** in the extension popup while visiting that platform.

**Why needed:** Commercial streaming players (Netflix, Prime Video, Max) render captions using proprietary DOM/custom renderers rather than exposing standard `HTMLVideoElement.textTracks`. Opt-in host access allows SubtitleMe to register read-only observers on the authorized domain so the user can view two native subtitle languages simultaneously.

### `world: "MAIN"` Execution (Opt-in Only)
Registered dynamically **only** on the specific streaming origin(s) explicitly authorized by the user, with `runAt: "document_start"` and `persistAcrossSessions: true` (automatically unregistered when the user revokes permission):
- **Max / HBO Max (`content/max-main.js`):** Uses standard browser `PerformanceObserver` (`resource` entries) strictly on `/video/watch` routes to detect active DASH `.mpd` manifest URLs and fetches them with `{ credentials: 'omit' }` (2 MB streaming cap) to extract timed-text track URLs and SSAI ad-period offsets. Zero prototype wrapping.
- **Netflix (`content/netflix-main.js`):** Uses `PerformanceObserver` (`resource` entries) strictly on `/watch` routes and reads Netflix's in-page player session (`window.netflix.appContext.state.playerApp.getAPI().videoPlayer`: `getTimedTextTrackList`, `getTimedTextTrack`, and on-demand `setTimedTextTrack`) to list available subtitle languages and observe the active `nflxvideo.net/?o=` timed-text URL. Zero prototype wrapping.
- **Prime Video (`content/prime-video-main.js`):** Instruments `Response.prototype.json`, `Response.prototype.text`, `XMLHttpRequest.prototype.open`, and `XMLHttpRequest.prototype.send` in **strictly read-only mode**, filtered exclusively to playback metadata URLs (`PlaybackResources`, `StartSession`, `UpdateSession`), solely to read the `subtitleUrls` array containing available `.ttml2`/`.vtt` track URLs. Requests, responses, headers, cookies, and DRM/media streams are never modified or exfiltrated.

**Security boundary (`MAIN` → `ISOLATED`):**
- All `MAIN`-world scripts contain **zero** remotely hosted code and have **zero** access to `chrome.*` APIs.
- Data is forwarded to `ISOLATED` bridges via `window.postMessage` with strict origin/source checks, strict schema validation, HTTPS-only URL validation (`<= 4096` chars, pre-fetch and post-redirect), credential-less fetches (`credentials: 'omit'`), streaming size limits (2 MB manifests / 4 MB subtitles), pure non-DOM TTML/VTT parsers (no `DOMParser`/`innerHTML`), bounded 24-entry LRU/FIFO caches in volatile RAM, and `textContent`-only rendering inside Shadow DOM.

---

## 3. Limited Use Policy Compliance
- SubtitleMe collects **zero** user data for developer servers, analytics, advertising, or third parties.
- All user preferences (`chrome.storage.local`) and voluntarily imported `.srt`/`.vtt` files (`IndexedDB`) remain strictly on the user's device.
- Credential-less HTTPS fetches (`credentials: 'omit'`) occur solely on user-authorized streaming domains directly against that platform's CDN to display the user's two chosen subtitle tracks in volatile memory, and are discarded upon closing the player or tab.

---

## 4. Explicit Consent & Revocation Flow
1. **Default state on install:** All streaming integrations are disabled; zero host permissions are granted.
2. **Consent:** When the user opens the popup on Netflix, Prime Video, or Max, an explicit opt-in card explains the local-only behavior and requires clicking **Enable**, which triggers Chrome's native permission prompt.
3. **Revocation:** The user can click **Disable** in the popup at any time (calling `chrome.permissions.remove()`) or revoke access in `chrome://extensions` → **SubtitleMe** → **Site access**. `background/service-worker.js` listens to `chrome.permissions.onRemoved` and immediately unregisters both `MAIN` and `ISOLATED` scripts for that platform.
