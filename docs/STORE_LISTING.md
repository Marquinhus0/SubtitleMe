# Chrome Web Store Listing — SubtitleMe v2.0.0

---

## English (`en`)

### Name
**SubtitleMe**

### Tagline
**Two languages. One experience.**

### Short Description (<= 132 characters)
Display two independent subtitle tracks simultaneously on compatible HTML5 players and opt-in Netflix, Prime Video, and Max.

### Detailed Description
SubtitleMe lets you watch videos with two subtitle tracks displayed simultaneously—built for language learners, bilingual households, and international viewers, with zero developer servers and zero telemetry.

**Key Features**
- **Simultaneous Dual Subtitles:** Display primary and secondary subtitle tracks together with configurable vertical stacking order (`Primary on top` or `Secondary on top`).
- **Opt-In Streaming Integrations (Netflix, Prime Video, Max / HBO Max):** Optionally enable native dual subtitles on `netflix.com`, `primevideo.com`, `max.com`, and `hbomax.com` with explicit one-click permission and one-click revocation (`Disable`).
- **HTML5 & Local `.srt`/`.vtt` Support:** Automatically reads standard HTML5 `TextTrack` subtitles on compatible players, or lets you import your own `.srt` and `.vtt` files locally with pre-save preview.
- **Advanced Appearance Editor:** Customize Primary and Secondary subtitles independently—font family (local/system fonts only), size, weight, italic, alignment, text color, background color/opacity/padding/radius, outline, drop shadow, global positioning (vertical/horizontal, offsets, edge margin, max width, gap), and 5 visual presets (`Cinema`, `Minimal`, `High Contrast`, `Classic`, `Custom`) with an accurate live preview.
- **Independent Timing Offsets:** Adjust timing synchronization in milliseconds independently for each subtitle track.
- **Bilingual Interface:** Full UI in English (`en`) and Portuguese — Brazil (`pt-BR`).
- **Privacy-First Architecture:** Zero accounts, zero developer backend, zero analytics, and zero telemetry.

**Permissions Explained**
- `storage`: Saves your appearance, language, and sync preferences locally in `chrome.storage.local`.
- `activeTab` & `scripting`: Injects the dual-subtitle overlay on demand on compatible HTML5 players and registers/unregisters opt-in streaming scripts when you grant or revoke access.
- `optional_host_permissions` (`netflix.com`, `primevideo.com`, `max.com`, `hbomax.com`): Never requested at install time. Requested only when you explicitly click **Enable** for a platform in the popup, solely to capture native subtitle tracks locally in volatile memory via credential-less HTTPS fetches (`credentials: 'omit'`) directly to that platform's CDN.

**Known Limitations**
- Universal compatibility across all websites is **not** guaranteed.
- **Disney+** and **Apple TV+** are currently **NOT TESTED** and are not officially supported.
- Commercial streaming integrations depend on each platform's web player behavior and may be affected by platform updates; local `.srt`/`.vtt` import remains available as a fallback on compatible containers.
- Players inside cross-origin `<iframe>` elements or closed Shadow DOM cannot be accessed due to browser security boundaries.
- SubtitleMe never bypasses DRM or extracts protected video streams.

---

## Português (Brasil) (`pt-BR`)

### Nome
**SubtitleMe**

### Tagline
**Dois idiomas. Uma experiência.**

### Descrição Curta (<= 132 caracteres)
Exiba duas legendas simultâneas em players HTML5 compatíveis e com opt-in na Netflix, Prime Video e Max.

### Descrição Completa
O SubtitleMe permite assistir a vídeos com duas faixas de legenda exibidas simultaneamente — pensado para quem estuda idiomas, famílias bilíngues e espectadores de conteúdo internacional, sem servidores próprios e sem telemetria.

**Principais Recursos**
- **Legendas Duplas Simultâneas:** Exiba as legendas principal e secundária juntas com ordem vertical configurável.
- **Integrações Opt-in de Streaming (Netflix, Prime Video e Max / HBO Max):** Ative opcionalmente legendas duplas nativas em `netflix.com`, `primevideo.com`, `max.com` e `hbomax.com` com consentimento explícito em um clique e revogação imediata pelo botão **Desativar**.
- **HTML5 e Importação Local (`.srt` / `.vtt`):** Lê faixas `TextTrack` padrão em players HTML5 compatíveis ou permite importar arquivos `.srt` e `.vtt` localmente no IndexedDB com pré-visualização.
- **Editor Avançado de Aparência:** Personalize Principal e Secundária de forma independente — família de fonte (somente fontes locais/sistema), tamanho, peso, itálico, alinhamento, cor do texto, fundo (cor, opacidade, padding e borda), contorno, sombra, posicionamento global (vertical/horizontal, deslocamentos, margem, largura máxima, espaço entre legendas) e 5 presets visuais (`Cinema`, `Minimalista`, `Alto Contraste`, `Clássico`, `Personalizado`) com pré-visualização ao vivo fiel ao player.
- **Sincronização Independente:** Ajuste o deslocamento em milissegundos de forma independente para cada faixa.
- **Interface Bilíngue:** Disponível em Inglês (`en`) e Português (Brasil) (`pt-BR`).
- **Privacidade em Primeiro Lugar:** Sem conta, sem backend próprio, sem analytics e sem telemetria.

**Permissões Explicadas**
- `storage`: Salva suas preferências localmente em `chrome.storage.local`.
- `activeTab` e `scripting`: Injetam o overlay sob demanda em players HTML5 compatíveis e registram/removem os scripts opt-in de streaming conforme seu consentimento.
- `optional_host_permissions` (`netflix.com`, `primevideo.com`, `max.com`, `hbomax.com`): Nunca solicitadas na instalação. Pedidas apenas quando você clica em **Ativar** no popup, exclusivamente para carregar as 2 faixas de legenda escolhidas em memória volátil via requisições HTTPS sem credenciais (`credentials: 'omit'`) diretamente à CDN da própria plataforma.

**Limitações Conhecidas**
- Compatibilidade universal em todos os sites **não** é garantida.
- **Disney+** e **Apple TV+** estão marcados como **NOT TESTED** (não testados) e não são oficialmente suportados.
- Integrações com plataformas comerciais dependem do comportamento do player web de cada serviço e podem ser afetadas por atualizações; a importação local `.srt`/`.vtt` segue disponível em contêineres compatíveis.
- Players em `<iframe>` cross-origin ou Shadow DOM fechado não podem ser acessados por restrições de segurança do navegador.
- O SubtitleMe nunca contorna DRM nem extrai fluxos de vídeo protegidos.
