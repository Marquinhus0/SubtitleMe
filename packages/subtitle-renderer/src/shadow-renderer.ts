import type {
  ActiveCueSnapshot,
  SubtitleAppearanceSettings,
  SubtitleOrder,
} from '@subtitleme/shared-types';
import { computeOverlayStyles, type ComputedTrackCss } from './style-engine';

export interface RenderOptions {
  appearance: SubtitleAppearanceSettings;
  order: SubtitleOrder;
  visible: boolean;
  primaryVisible?: boolean;
  secondaryVisible?: boolean;
}

export interface SubtitleOverlayRenderer {
  mount(container: HTMLElement): void;
  render(snapshot: ActiveCueSnapshot, options: RenderOptions): void;
  clear(): void;
  unmount(): void;
  isMounted(): boolean;
  getHostElement(): HTMLElement | null;
}

export interface ShadowRendererOptions {
  shadowMode?: ShadowRootMode;
  playerId?: string;
}

const OVERLAY_BASE_CSS = `
:host {
  position: absolute;
  inset: 0;
  z-index: 2147483647;
  pointer-events: none;
  overflow: hidden;
  display: block;
  transform: translateZ(0);
  will-change: transform;
  isolation: isolate;
}

.sm-stage {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: flex-end;
  padding: 5% 5%;
  box-sizing: border-box;
  pointer-events: none;
}

.sm-box {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  max-width: 90%;
  pointer-events: none;
  box-sizing: border-box;
}

.sm-line {
  margin: 0;
  white-space: pre-line;
  word-break: break-word;
  max-width: 100%;
  box-sizing: border-box;
}

.sm-hidden {
  display: none !important;
}
`;

function applyTrackStyles(el: HTMLParagraphElement, css: ComputedTrackCss): void {
  el.style.fontFamily = css.fontFamily;
  el.style.fontSize = css.fontSize;
  el.style.fontWeight = css.fontWeight;
  el.style.fontStyle = css.fontStyle;
  el.style.textAlign = css.textAlign;
  el.style.lineHeight = css.lineHeight;
  el.style.color = css.color;
  el.style.backgroundColor = css.backgroundColor;
  el.style.padding = css.padding;
  el.style.borderRadius = css.borderRadius;
  el.style.textShadow = css.textShadow;
}

function buildStyleSignature(
  options: RenderOptions,
  scaleFactor: number,
  isFullscreen: boolean,
): string {
  return JSON.stringify([
    options.visible,
    options.primaryVisible ?? true,
    options.secondaryVisible ?? true,
    options.order,
    options.appearance,
    scaleFactor.toFixed(2),
    isFullscreen,
  ]);
}

/**
 * Shadow DOM dual-subtitle overlay renderer.
 * - Isolates extension styling from host page CSS via Shadow DOM.
 * - Uses the shared `computeOverlayStyles` engine so live preview and real rendering match.
 * - Renders strictly via `textContent` (never `innerHTML`) for XSS safety.
 * - Reuses DOM nodes and caches text/style signatures to avoid unnecessary updates.
 */
export function createShadowSubtitleRenderer(
  rendererOptions: ShadowRendererOptions = {},
): SubtitleOverlayRenderer {
  const shadowMode: ShadowRootMode = rendererOptions.shadowMode ?? 'open';
  const playerId = rendererOptions.playerId ?? 'default';

  let containerEl: HTMLElement | null = null;
  let hostEl: HTMLElement | null = null;
  let stageEl: HTMLElement | null = null;
  let boxEl: HTMLElement | null = null;
  let primaryEl: HTMLParagraphElement | null = null;
  let secondaryEl: HTMLParagraphElement | null = null;
  let resizeObserver: ResizeObserver | null = null;

  let lastPrimaryText = '';
  let lastSecondaryText = '';
  let lastStyleSignature = '';
  let lastBoxHidden = true;
  let scaleFactor = 1;
  let isFullscreen = false;

  const updateContainerMetrics = (): void => {
    if (!containerEl || !stageEl) return;
    const width = containerEl.clientWidth;
    isFullscreen = Boolean(containerEl.ownerDocument?.fullscreenElement);
    if (width > 0) {
      scaleFactor = width < 480 ? Math.max(0.7, width / 480) : 1;
    }
  };

  const onFullscreenChange = (): void => {
    updateContainerMetrics();
    lastStyleSignature = '';
  };

  function cleanupObservers(): void {
    if (resizeObserver) {
      resizeObserver.disconnect();
      resizeObserver = null;
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('fullscreenchange', onFullscreenChange);
    }
  }

  return {
    mount(container: HTMLElement): void {
      if (hostEl && containerEl === container && hostEl.parentElement === container) {
        return;
      }

      if (hostEl) {
        this.unmount();
      }

      const doc = container.ownerDocument;
      const host = doc.createElement('div');
      host.setAttribute('data-subtitleme-overlay', playerId);
      host.setAttribute('aria-live', 'off');

      const shadow = host.attachShadow({ mode: shadowMode });

      const styleEl = doc.createElement('style');
      styleEl.textContent = OVERLAY_BASE_CSS;

      const stage = doc.createElement('div');
      stage.className = 'sm-stage';
      stage.setAttribute('data-position', 'bottom');

      const box = doc.createElement('div');
      box.className = 'sm-box sm-hidden';
      box.setAttribute('data-order', 'primary-top');

      const primary = doc.createElement('p');
      primary.className = 'sm-line sm-hidden';
      primary.setAttribute('data-slot', 'primary');

      const secondary = doc.createElement('p');
      secondary.className = 'sm-line sm-hidden';
      secondary.setAttribute('data-slot', 'secondary');

      box.appendChild(primary);
      box.appendChild(secondary);
      stage.appendChild(box);
      shadow.appendChild(styleEl);
      shadow.appendChild(stage);

      container.appendChild(host);

      containerEl = container;
      hostEl = host;
      stageEl = stage;
      boxEl = box;
      primaryEl = primary;
      secondaryEl = secondary;
      lastPrimaryText = '';
      lastSecondaryText = '';
      lastStyleSignature = '';
      lastBoxHidden = true;

      updateContainerMetrics();

      if (typeof ResizeObserver !== 'undefined') {
        resizeObserver = new ResizeObserver(() => {
          updateContainerMetrics();
          lastStyleSignature = '';
        });
        resizeObserver.observe(container);
      }

      if (typeof document !== 'undefined') {
        document.addEventListener('fullscreenchange', onFullscreenChange);
      }
    },

    render(snapshot: ActiveCueSnapshot, options: RenderOptions): void {
      if (!stageEl || !boxEl || !primaryEl || !secondaryEl) {
        return;
      }

      const primaryVisible = options.visible && (options.primaryVisible ?? true);
      const secondaryVisible = options.visible && (options.secondaryVisible ?? true);

      const nextPrimaryText = primaryVisible && snapshot.primary ? snapshot.primary.text : '';
      const nextSecondaryText =
        secondaryVisible && snapshot.secondary ? snapshot.secondary.text : '';

      const styleSignature = buildStyleSignature(options, scaleFactor, isFullscreen);
      if (styleSignature !== lastStyleSignature) {
        lastStyleSignature = styleSignature;
        const computed = computeOverlayStyles(options.appearance, options.order, {
          scaleFactor,
          isFullscreen,
        });

        stageEl.setAttribute('data-position', computed.resolved.positioning.verticalPosition);
        stageEl.setAttribute(
          'data-horizontal-position',
          computed.resolved.positioning.horizontalPosition,
        );
        stageEl.style.justifyContent = computed.stage.justifyContent;
        stageEl.style.alignItems = computed.stage.alignItems;
        stageEl.style.padding = computed.stage.padding;

        boxEl.setAttribute('data-order', options.order);
        boxEl.style.flexDirection = computed.box.flexDirection;
        boxEl.style.alignItems = computed.box.alignItems;
        boxEl.style.gap = computed.box.gap;
        boxEl.style.maxWidth = computed.box.maxWidth;
        boxEl.style.transform = computed.box.transform;

        applyTrackStyles(primaryEl, computed.primary);
        applyTrackStyles(secondaryEl, computed.secondary);
      }

      if (nextPrimaryText !== lastPrimaryText) {
        lastPrimaryText = nextPrimaryText;
        primaryEl.textContent = nextPrimaryText;
        primaryEl.classList.toggle('sm-hidden', nextPrimaryText.length === 0);
      }

      if (nextSecondaryText !== lastSecondaryText) {
        lastSecondaryText = nextSecondaryText;
        secondaryEl.textContent = nextSecondaryText;
        secondaryEl.classList.toggle('sm-hidden', nextSecondaryText.length === 0);
      }

      const shouldHideBox = nextPrimaryText.length === 0 && nextSecondaryText.length === 0;
      if (shouldHideBox !== lastBoxHidden) {
        lastBoxHidden = shouldHideBox;
        boxEl.classList.toggle('sm-hidden', shouldHideBox);
      }
    },

    clear(): void {
      if (!boxEl || !primaryEl || !secondaryEl) return;
      if (lastPrimaryText !== '') {
        lastPrimaryText = '';
        primaryEl.textContent = '';
        primaryEl.classList.add('sm-hidden');
      }
      if (lastSecondaryText !== '') {
        lastSecondaryText = '';
        secondaryEl.textContent = '';
        secondaryEl.classList.add('sm-hidden');
      }
      if (!lastBoxHidden) {
        lastBoxHidden = true;
        boxEl.classList.add('sm-hidden');
      }
    },

    unmount(): void {
      cleanupObservers();
      if (hostEl && hostEl.parentElement) {
        hostEl.parentElement.removeChild(hostEl);
      }
      containerEl = null;
      hostEl = null;
      stageEl = null;
      boxEl = null;
      primaryEl = null;
      secondaryEl = null;
      lastPrimaryText = '';
      lastSecondaryText = '';
      lastStyleSignature = '';
      lastBoxHidden = true;
    },

    isMounted(): boolean {
      return hostEl !== null && hostEl.parentElement !== null;
    },

    getHostElement(): HTMLElement | null {
      return hostEl;
    },
  };
}
