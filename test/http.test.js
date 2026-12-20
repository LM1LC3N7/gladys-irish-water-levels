// -----------------------------------------------------------------------------
// The download against a real local HTTP server (gladys-testkit): headers,
// statuses, Retry-After, bounded bodies, a server that never answers.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SourceError, fetchLatest, retryAfterMs } from '../src/http.js';
import { MAX_BODY, PAUSE_MAX, USER_AGENT } from '../src/constants.js';
import { blackhole, httpServer, reply } from './kit/index.mjs';
import { T0, defaultFile } from './helpers/fixtures.js';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

async function server(t, routes, options = {}) {
  const srv = await httpServer({ routes, ...options });
  t.after(() => srv.close());
  return srv;
}

const fails = async (promise, kind) => {
  await assert.rejects(promise, (err) => err instanceof SourceError && err.kind === kind);
};

test('the file, with the User-Agent of the integration (version read from package.json)', async (t) => {
  const srv = await server(t, { 'GET /geojson/latest/': defaultFile() });
  const body = await fetchLatest({ url: `${srv.url}/geojson/latest/` });
  assert.equal(body.type, 'FeatureCollection');
  const [request] = srv.requests;
  assert.equal(request.headers['user-agent'], USER_AGENT);
  assert.equal(USER_AGENT, `${pkg.name}/${pkg.version} (+https://github.com/LM1LC3N7/${pkg.name})`);
  assert.equal(request.headers.accept, 'application/json');
});

test('statuses: 429 with Retry-After, 5xx, 403, 404, an HTML page, a redirect', async (t) => {
  const srv = await server(t, {
    '/limited': reply(429, 'slow down', { 'retry-after': '120' }),
    '/down': reply(503, '<html>down</html>', { 'content-type': 'text/html' }),
    '/blocked': reply(403, { detail: 'blocked' }),
    '/gone': reply(404, 'not found'),
    '/html': reply(200, '<html>maintenance</html>', { 'content-type': 'text/html' }),
    '/moved': reply(301, '', { location: '/html' }),
  });
  const at = (path) => fetchLatest({ url: `${srv.url}${path}` });
  await assert.rejects(
    at('/limited'),
    (err) => err.kind === 'limited' && err.retryAfterMs === 120_000,
  );
  await fails(at('/down'), 'server');
  await fails(at('/blocked'), 'refused');
  await fails(at('/gone'), 'http');
  await fails(at('/html'), 'answer');
  await fails(at('/moved'), 'network');
});

test('a body over the bound is cut, announced or not', async (t) => {
  const big = { type: 'FeatureCollection', features: [], pad: 'x'.repeat(MAX_BODY) };
  const srv = await server(t, { '/big': big });
  await assert.rejects(fetchLatest({ url: `${srv.url}/big` }), /answer too large/);
  const chunked = await server(t, {
    '/stream': () => reply(200, JSON.stringify(big), { 'transfer-encoding': 'chunked' }),
  });
  await assert.rejects(fetchLatest({ url: `${chunked.url}/stream` }), /answer too large/);
});

test('a big error body is read bounded and dropped', async (t) => {
  const srv = await server(t, { '/err': reply(500, 'e'.repeat(2 * MAX_BODY)) });
  await fails(fetchLatest({ url: `${srv.url}/err` }), 'server');
});

test('a server that never answers: a network error at the timeout, never a hang', async (t) => {
  const hole = await blackhole();
  t.after(() => hole.close());
  const fetchImpl = (url, init) =>
    globalThis.fetch(url, {
      ...init,
      signal: AbortSignal.any([init.signal, AbortSignal.timeout(300)]),
    });
  await fails(fetchLatest({ url: `http://127.0.0.1:${hole.port}/`, fetchImpl }), 'network');
});

test('Retry-After: seconds, an HTTP date against the Date header, capped to 6 hours', () => {
  assert.equal(retryAfterMs('60', undefined, T0), 60_000);
  assert.equal(retryAfterMs('', undefined, T0), undefined);
  assert.equal(retryAfterMs('soon', undefined, T0), undefined);
  assert.equal(retryAfterMs('999999', undefined, T0), PAUSE_MAX);
  const date = new Date(T0).toUTCString();
  const later = new Date(T0 + 600_000).toUTCString();
  // The server clock is an hour behind ours: its own Date header is the reference.
  assert.equal(retryAfterMs(later, date, T0 + 3_600_000), 600_000);
  assert.equal(retryAfterMs(later, undefined, T0), 600_000);
});

test('a body announced over the bound is refused before it is read', async () => {
  let read = false;
  const fetchImpl = async () => ({
    status: 200,
    headers: new Headers({ 'content-length': String(MAX_BODY + 1) }),
    body: {
      getReader: () => ({
        read: async () => {
          read = true;
          return { done: true };
        },
        cancel: async () => {},
      }),
      cancel: async () => {},
    },
  });
  await assert.rejects(fetchLatest({ fetchImpl }), /answer too large/);
  assert.equal(read, false);
});
