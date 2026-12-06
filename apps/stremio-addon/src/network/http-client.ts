import { decodeSubtitleBytes, type DecodedSubtitleText } from '@subtitleme/subtitle-parser';
import { MAX_SOURCE_SUBTITLE_BYTES } from '../delivery/subtitle-file-service';

export type HttpNetworkErrorCode =
  | 'PAYLOAD_TOO_LARGE'
  | 'HTTP_TIMEOUT'
  | 'HTTP_CANCELLED'
  | 'HTTP_CONNECTION_ERROR';

export class PayloadTooLargeError extends Error {
  public readonly code = 'PAYLOAD_TOO_LARGE' as const;
  public readonly maxBytes: number;
  public readonly receivedBytes: number;

  public constructor(maxBytes: number, receivedBytes: number) {
    super(
      `HTTP response payload exceeded maximum permitted size (${receivedBytes} > ${maxBytes} bytes).`,
    );
    this.name = 'PayloadTooLargeError';
    this.maxBytes = maxBytes;
    this.receivedBytes = receivedBytes;
  }
}

export class HttpTimeoutError extends Error {
  public readonly code = 'HTTP_TIMEOUT' as const;
  public readonly timeoutMs: number;

  public constructor(timeoutMs: number) {
    super(`HTTP request timed out after ${timeoutMs}ms.`);
    this.name = 'HttpTimeoutError';
    this.timeoutMs = timeoutMs;
  }
}

export class HttpCancelledError extends Error {
  public readonly code = 'HTTP_CANCELLED' as const;

  public constructor(message = 'HTTP request was cancelled by caller.') {
    super(message);
    this.name = 'HttpCancelledError';
  }
}

export class HttpConnectionError extends Error {
  public readonly code = 'HTTP_CONNECTION_ERROR' as const;
  public override readonly cause?: unknown;

  public constructor(message: string, cause?: unknown) {
    super(message);
    this.name = 'HttpConnectionError';
    this.cause = cause;
  }
}

export interface FetchWithTimeoutOptions {
  timeoutMs: number;
  signal?: AbortSignal;
}

/**
 * Executes an HTTP request with a per-request timeout and optional external AbortSignal.
 * Always cleans up timers and abort listeners, and classifies timeout vs external
 * cancellation vs connection failure into distinct typed errors.
 */
export async function fetchWithTimeout(
  fetchFn: typeof fetch,
  url: string,
  init: RequestInit,
  options: FetchWithTimeoutOptions,
): Promise<Response> {
  const { timeoutMs, signal: externalSignal } = options;

  if (externalSignal?.aborted) {
    throw new HttpCancelledError();
  }

  const controller = new AbortController();
  let timedOut = false;
  let cancelled = false;

  const onExternalAbort = () => {
    cancelled = true;
    controller.abort();
  };

  if (externalSignal) {
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    return await fetchFn(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (cancelled || externalSignal?.aborted) {
      throw new HttpCancelledError();
    }
    if (timedOut || (err instanceof Error && err.name === 'AbortError')) {
      throw new HttpTimeoutError(timeoutMs);
    }
    const detail = err instanceof Error ? err.message : String(err);
    throw new HttpConnectionError(`HTTP connection failed: ${detail}`, err);
  } finally {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

export interface ReadBytesLimitOptions {
  maxBytes?: number;
  signal?: AbortSignal;
}

/**
 * Reads an HTTP response body incrementally into a `Uint8Array` while enforcing `maxBytes`
 * (defaults to 5 MB). Does NOT trust `Content-Length` alone: cancels the underlying stream
 * immediately if actual bytes exceed `maxBytes` or if `signal` aborts.
 */
export async function readResponseBytesWithLimit(
  response: Response,
  options: ReadBytesLimitOptions = {},
): Promise<Uint8Array> {
  const maxBytes = options.maxBytes ?? MAX_SOURCE_SUBTITLE_BYTES;
  const signal = options.signal;

  if (signal?.aborted) {
    await response.body?.cancel().catch(() => {});
    throw new HttpCancelledError();
  }

  // Fast-fail if Content-Length header already declares an oversized payload
  const contentLengthHeader = response.headers?.get?.('content-length');
  if (contentLengthHeader !== null && contentLengthHeader !== undefined) {
    const declared = Number(contentLengthHeader.trim());
    if (Number.isFinite(declared) && declared > maxBytes) {
      await response.body?.cancel().catch(() => {});
      throw new PayloadTooLargeError(maxBytes, Math.trunc(declared));
    }
  }

  // Prefer streaming incremental reads when ReadableStream body is present
  if (response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;

    const onAbort = () => {
      void reader.cancel().catch(() => {});
    };
    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    try {
      while (true) {
        if (signal?.aborted) {
          await reader.cancel().catch(() => {});
          throw new HttpCancelledError();
        }

        const { done, value } = await reader.read();
        if (signal?.aborted) {
          await reader.cancel().catch(() => {});
          throw new HttpCancelledError();
        }
        if (done) break;

        if (value && value.byteLength > 0) {
          totalBytes += value.byteLength;
          if (totalBytes > maxBytes) {
            await reader.cancel().catch(() => {});
            throw new PayloadTooLargeError(maxBytes, totalBytes);
          }
          chunks.push(value);
        }
      }
    } catch (err) {
      if (err instanceof PayloadTooLargeError || err instanceof HttpCancelledError) {
        throw err;
      }
      if (signal?.aborted) {
        throw new HttpCancelledError();
      }
      const detail = err instanceof Error ? err.message : String(err);
      throw new HttpConnectionError(`Stream read failed: ${detail}`, err);
    } finally {
      if (signal) {
        signal.removeEventListener('abort', onAbort);
      }
      try {
        reader.releaseLock();
      } catch {
        // Reader may already be released after cancel
      }
    }

    const merged = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return merged;
  }

  // Fallback for synthetic/non-streaming Response objects (e.g. unit test stubs)
  let bytes: Uint8Array;
  if (typeof response.arrayBuffer === 'function') {
    const buf = await response.arrayBuffer();
    bytes = new Uint8Array(buf);
  } else {
    const text = await response.text();
    bytes = new Uint8Array(Buffer.from(text, 'utf-8'));
  }

  if (signal?.aborted) {
    throw new HttpCancelledError();
  }
  if (bytes.byteLength > maxBytes) {
    throw new PayloadTooLargeError(maxBytes, bytes.byteLength);
  }
  return bytes;
}

/**
 * Reads an HTTP subtitle response with byte-limit enforcement and decodes raw bytes
 * using `@subtitleme/subtitle-parser`'s `decodeSubtitleBytes` (UTF-8, UTF-8 BOM,
 * UTF-16LE/BE, Windows-1252 fallback).
 */
export async function readDecodedSubtitleResponse(
  response: Response,
  options: ReadBytesLimitOptions = {},
): Promise<DecodedSubtitleText> {
  const bytes = await readResponseBytesWithLimit(response, options);
  return decodeSubtitleBytes(bytes);
}

/**
 * Builds a deterministic, URL-encoded query string with keys sorted lexicographically
 * (ASCII code-unit order) while preserving insertion order for repeated keys.
 */
export function buildSortedQueryString(
  entries: ReadonlyArray<readonly [string, string]>,
): string {
  const indexed = entries.map((entry, idx) => ({ key: entry[0], value: entry[1], idx }));
  indexed.sort((a, b) => {
    if (a.key < b.key) return -1;
    if (a.key > b.key) return 1;
    return a.idx - b.idx;
  });

  const params = new URLSearchParams();
  for (const item of indexed) {
    params.append(item.key, item.value);
  }
  return params.toString();
}
