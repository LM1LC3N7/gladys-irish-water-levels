// -----------------------------------------------------------------------------
// The one download of this integration: the latest readings file of
// waterlevel.ie. Node 22+ ships `fetch`: no dependency.
//
// Every download carries a timeout (body included), the User-Agent of the
// integration, and a bound on the body: a server sending something huge is
// cut before it fills the container. An error answer is read (bounded) and
// dropped, whatever its Content-Type.
// -----------------------------------------------------------------------------

import {
  HTTP_TIMEOUT,
  LATEST_URL,
  MAX_BODY,
  MAX_ERROR_BODY,
  PAUSE_MAX,
  USER_AGENT,
} from './constants.js';

/**
 * A failed download. `kind`:
 *   limited   429
 *   server    5xx
 *   refused   401 / 403 (the OPW may block a client that loads its servers)
 *   http      another status
 *   answer    a 2xx that is not the expected file (HTML, cut, empty...)
 *   network   DNS, refused, timeout, a body too large...
 * `retryAfterMs`: the Retry-After of the answer, if any.
 */
export class SourceError extends Error {
  constructor(kind, detail = kind, retryAfterMs = undefined) {
    super(`waterlevel.ie: ${detail}`);
    this.name = 'SourceError';
    this.kind = kind;
    this.retryAfterMs = retryAfterMs;
  }
}

/**
 * Retry-After: seconds, or an HTTP date (compared with the Date header of the
 * same answer when it has one, so a server clock ahead is no longer pause).
 * Capped to PAUSE_MAX; undefined when absent or unreadable.
 */
export function retryAfterMs(value, dateHeader, wallNow) {
  if (value === null || value === undefined || String(value).trim() === '') {
    return undefined;
  }
  const text = String(value).trim();
  if (/^[0-9]{1,9}$/.test(text)) {
    return Math.min(PAUSE_MAX, Number(text) * 1000);
  }
  const at = Date.parse(text);
  if (!Number.isFinite(at)) {
    return undefined;
  }
  const served = Date.parse(dateHeader ?? '');
  const reference = Number.isFinite(served) ? served : wallNow;
  return Math.min(PAUSE_MAX, Math.max(0, at - reference));
}

const reasonOf = (err) =>
  err?.name === 'TimeoutError' || err?.name === 'AbortError'
    ? 'timeout'
    : String(err?.cause?.code ?? err?.code ?? 'failed').slice(0, 40);

/** Read at most `maxBytes` of the body; past it, the read stops and fails. */
export async function readBounded(response, maxBytes) {
  const declared = Number(response.headers?.get?.('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel?.().catch(() => {});
    throw new SourceError('network', 'answer too large');
  }
  if (!response.body?.getReader) {
    const text = await response.text();
    if (Buffer.byteLength(text) > maxBytes) {
      throw new SourceError('network', 'answer too large');
    }
    return text;
  }
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new SourceError('network', 'answer too large');
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks).toString('utf8');
}

const kindOf = (status) => {
  if (status === 429) {
    return 'limited';
  }
  if (status >= 500) {
    return 'server';
  }
  if (status === 401 || status === 403) {
    return 'refused';
  }
  return 'http';
};

/**
 * Download and parse the latest readings file. Resolves the parsed JSON;
 * throws a SourceError otherwise. `fetchImpl` is injected (tests).
 */
export async function fetchLatest({
  fetchImpl = globalThis.fetch,
  url = LATEST_URL,
  wallNow = Date.now,
} = {}) {
  let response;
  let text;
  try {
    response = await fetchImpl(url, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(HTTP_TIMEOUT),
    });
    if (response.status < 200 || response.status > 299) {
      // Read (bounded) and dropped, so the connection is freed.
      await readBounded(response, MAX_ERROR_BODY).catch(() => {});
      const retry = retryAfterMs(
        response.headers?.get?.('retry-after'),
        response.headers?.get?.('date'),
        wallNow(),
      );
      throw new SourceError(kindOf(response.status), `http ${response.status}`, retry);
    }
    text = await readBounded(response, MAX_BODY);
  } catch (err) {
    throw err instanceof SourceError ? err : new SourceError('network', reasonOf(err));
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new SourceError('answer', 'not JSON');
  }
}
