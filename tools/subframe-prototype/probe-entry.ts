/**
 * EXPERIMENTAL (Sprint 26.3) — test-only probe. Exposes the production content
 * classes so the prototype can drive them per document. Never shipped.
 */
import { PlayerLifecycleManager } from '../../apps/chrome-extension/src/content/player-lifecycle';
import { detectVideoElements } from '../../apps/chrome-extension/src/content/player-detector';

const KEY = '__sfProbe';

interface ProbeApi {
  lifecycle: PlayerLifecycleManager;
  dispose(): void;
}

/** Starts (idempotently) a lifecycle for `doc`, returns whether it was newly created. */
function start(doc: Document): boolean {
  const win = doc.defaultView as (Window & { [KEY]?: ProbeApi }) | null;
  if (!win) return false;
  if (win[KEY]) return false;
  const lifecycle = new PlayerLifecycleManager({ root: doc });
  lifecycle.start();
  win[KEY] = { lifecycle, dispose: () => lifecycle.dispose() };
  return true;
}

function snapshot(doc: Document): {
  videos: number;
  sessions: number;
  overlays: number;
  report: ReturnType<PlayerLifecycleManager['getCompatibilityReport']>;
} | null {
  const win = doc.defaultView as (Window & { [KEY]?: ProbeApi }) | null;
  const api = win?.[KEY];
  if (!api) return null;
  const count = (root: ParentNode): number => {
    let n = root.querySelectorAll('[data-subtitleme-overlay]').length;
    for (const el of root.querySelectorAll('*')) if (el.shadowRoot) n += count(el.shadowRoot);
    return n;
  };
  return {
    videos: detectVideoElements(doc).length,
    sessions: api.lifecycle.listSessions().length,
    overlays: count(doc),
    report: api.lifecycle.getCompatibilityReport(),
  };
}

/**
 * Same-origin iframe traversal from a parent context. `contentDocument` is
 * `null` for cross-origin or sandboxed (opaque-origin) frames: the browser
 * itself withholds access, and nothing here tries to bypass that.
 */
function reachableFrameDocuments(doc: Document): { reached: Document[]; blocked: number } {
  const reached: Document[] = [];
  let blocked = 0;
  const walk = (d: Document): void => {
    for (const frame of d.querySelectorAll('iframe')) {
      const inner = frame.contentDocument;
      if (inner) {
        reached.push(inner);
        walk(inner);
      } else {
        blocked += 1;
      }
    }
  };
  walk(doc);
  return { reached, blocked };
}

(window as unknown as Record<string, unknown>).__sfApi = { start, snapshot, reachableFrameDocuments };
