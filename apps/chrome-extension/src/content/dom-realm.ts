const HTML_NAMESPACE = 'http://www.w3.org/1999/xhtml';

/**
 * Cross-realm safe DOM guards.
 *
 * Elements originating from same-origin iframes belong to a different JS realm
 * (different Window/prototypes), so `el instanceof HTMLVideoElement` against
 * the main window's constructor returns `false`. These helpers validate node
 * types, namespaces, local names, and required capabilities without relying on
 * global constructors from the main window.
 */

export function isNodeLike(value: unknown): value is Node {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as Node).nodeType === 'number' &&
    typeof (value as Node).nodeName === 'string'
  );
}

export function isElementNode(value: unknown): value is Element {
  return (
    isNodeLike(value) &&
    value.nodeType === 1 &&
    typeof (value as Element).localName === 'string' &&
    typeof (value as Element).querySelectorAll === 'function'
  );
}

export function isHtmlElement(value: unknown): value is HTMLElement {
  if (!isElementNode(value)) return false;
  const ns = value.namespaceURI;
  if (ns !== null && ns !== HTML_NAMESPACE) return false;
  return (
    'style' in value &&
    typeof (value as HTMLElement).getBoundingClientRect === 'function'
  );
}

export function isShadowRootNode(value: unknown): value is ShadowRoot {
  if (!isNodeLike(value) || value.nodeType !== 11) return false;
  const candidate = value as ShadowRoot;
  return 'host' in candidate && isElementNode(candidate.host);
}

export function isDocumentNode(value: unknown): value is Document {
  return (
    isNodeLike(value) &&
    value.nodeType === 9 &&
    typeof (value as Document).querySelectorAll === 'function'
  );
}

/**
 * Recognizes genuine HTML <video> elements across same-origin realms without
 * accepting arbitrary plain objects or non-HTML elements.
 */
export function isHtmlVideoElement(value: unknown): value is HTMLVideoElement {
  if (!isHtmlElement(value)) return false;
  if (value.localName !== 'video') return false;
  const candidate = value as Partial<HTMLVideoElement>;
  return (
    typeof candidate.play === 'function' &&
    typeof candidate.pause === 'function' &&
    'readyState' in candidate &&
    'textTracks' in candidate
  );
}

export function isIframeElement(value: unknown): value is HTMLIFrameElement {
  return (
    isHtmlElement(value) &&
    value.localName === 'iframe' &&
    'contentDocument' in value
  );
}

/**
 * Safely returns the inner Document of an iframe only when the browser permits
 * same-origin access. Cross-origin and sandboxed (opaque-origin) iframes return
 * `null` without attempting any bypass.
 */
export function tryGetAccessibleIframeDocument(iframe: HTMLIFrameElement): Document | null {
  try {
    const doc = iframe.contentDocument;
    if (!doc || !isDocumentNode(doc)) return null;
    if (!doc.defaultView) return null;
    // Accessing a property on the document verifies same-origin readability.
    void doc.readyState;
    return doc;
  } catch {
    return null;
  }
}

export function isDocumentTopFrame(doc: Document | null | undefined): boolean {
  if (!doc) return false;
  try {
    const view = doc.defaultView;
    if (!view) return false;
    return view.top === view;
  } catch {
    return false;
  }
}
