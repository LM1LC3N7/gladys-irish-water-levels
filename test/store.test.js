// -----------------------------------------------------------------------------
// /data: the file store (missing, corrupt, too large, unreadable, a directory,
// a failed or slow write) and the checks of what it gives back.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FileStore, emptyState, loadState, saveState } from '../src/store.js';
import { PAUSE_MAX } from '../src/constants.js';
import { T0, until } from './helpers/fixtures.js';
import { testClock } from './kit/index.mjs';

async function tempDir(t) {
  const dir = await mkdtemp(join(tmpdir(), 'irish-water-levels-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

const failing = (code, method = 'readFile') => ({
  ...fs,
  [method]: async () => {
    throw Object.assign(new Error(code), { code });
  },
});

test('missing, written, read back', async (t) => {
  const dir = await tempDir(t);
  const store = new FileStore(join(dir, 'sub', 'state.json'));
  assert.deepEqual(await store.load(), { status: 'missing' });
  assert.equal(await store.save({ v: 1, a: 1 }), true);
  assert.deepEqual(await store.load(), { status: 'ok', value: { v: 1, a: 1 } });
});

test('a cut JSON, or a file over 1 MB: corrupt (an empty state may be written over it)', async (t) => {
  const dir = await tempDir(t);
  const path = join(dir, 'state.json');
  await fs.writeFile(path, '{"v":1,"lastAt');
  assert.equal((await new FileStore(path).load()).status, 'corrupt');
  await fs.writeFile(path, `{"v":1,"x":"${'a'.repeat(1024 * 1024)}"}`);
  assert.equal((await new FileStore(path).load()).status, 'corrupt');
});

test('unreadable now (EACCES, EIO, a directory): never taken for an empty state', async (t) => {
  const dir = await tempDir(t);
  const path = join(dir, 'state.json');
  await fs.writeFile(path, '{"v":1}');
  for (const code of ['EACCES', 'EIO']) {
    const result = await new FileStore(path, { fs: failing(code) }).load();
    assert.deepEqual(result, { status: 'unreadable', code });
  }
  assert.equal(
    (await new FileStore(path, { fs: failing('EIO', 'stat') }).load()).status,
    'unreadable',
  );
  await fs.mkdir(join(dir, 'adir'));
  assert.deepEqual(await new FileStore(join(dir, 'adir')).load(), {
    status: 'unreadable',
    code: 'EISDIR',
  });
  // An odd error code is never echoed as is.
  const odd = await new FileStore(path, { fs: failing('bad code\nwith a line') }).load();
  assert.equal(odd.code, 'error');
});

test('a failed write resolves false; a slow one false after 2 s, and goes on behind', async (t) => {
  const dir = await tempDir(t);
  const path = join(dir, 'state.json');
  assert.equal(
    await new FileStore(path, { fs: failing('ENOSPC', 'writeFile') }).save({ v: 1 }),
    false,
  );
  const clock = testClock();
  let release;
  const slow = {
    ...fs,
    writeFile: (...args) =>
      new Promise((resolve) => {
        release = () => resolve(fs.writeFile(...args));
      }),
  };
  const store = new FileStore(path, { fs: slow, timers: clock.timers });
  const saved = store.save({ v: 1, n: 1 });
  store.save({ v: 1, n: 2 });
  await until(() => release !== undefined);
  await clock.advance(2_000);
  assert.equal(await saved, false);
  // Both values were queued before the write started: one write, the last value.
  release();
  await store.flush();
  assert.deepEqual(
    JSON.parse(await fs.readFile(path, 'utf8')),
    { v: 1, n: 2 },
    'the last value wins',
  );
});

test('the state read back is checked: dates, pause, ids, keys', () => {
  const state = loadState(
    {
      v: 1,
      lastAttemptAt: T0 + 3_600_000,
      pause: { until: T0 + 48 * 3_600_000, streak: 99 },
      readings: [
        {
          id: '01041',
          name: 'A',
          sensors: [
            ['level', 1.2, T0],
            ['level', 'x', T0],
            ['nope', 1, T0],
          ],
        },
        { id: '41001', name: 'Over', sensors: [] },
        { id: '__proto__', name: 'x', sensors: [] },
        { id: '02000', name: 'B', sensors: [['temperature', 99, T0]] },
      ],
      list: {
        at: T0 + 1,
        stations: [
          ['01041', 'A'],
          ['x', 'B'],
          ['99103', 'Far'],
        ],
      },
      published: [
        ['ext:irish-water-levels:station:01041:level', T0],
        ['ext:irish-water-levels:station:01041:level\nx', T0],
        ['__proto__', T0],
      ],
      known: [['01041', ['level', 'constructor']]],
    },
    T0,
  );
  assert.equal(state.lastAttemptAt, T0, 'a date in the future is brought to now');
  assert.equal(state.pause.until, T0 + PAUSE_MAX);
  assert.equal(state.pause.streak, 20);
  assert.deepEqual([...state.readings.keys()], ['01041', '02000']);
  assert.deepEqual([...state.readings.get('01041').sensors.keys()], ['level']);
  assert.equal(state.readings.get('02000').sensors.size, 0, 'out of range');
  assert.deepEqual(state.list.stations, [{ id: '01041', name: 'A' }]);
  assert.equal(state.list.at, T0);
  assert.deepEqual([...state.published.keys()], ['ext:irish-water-levels:station:01041:level']);
  assert.deepEqual([...state.known.get('01041')], ['level']);
  assert.deepEqual(loadState({ v: 2 }, T0), emptyState());
  assert.deepEqual(loadState(null, T0), emptyState());
  // A pause already over is dropped.
  assert.equal(loadState({ v: 1, pause: { until: T0 - 1, streak: 2 } }, T0).pause, null);
});

test('saveState and loadState agree', () => {
  const state = emptyState();
  state.lastAttemptAt = T0;
  state.readings.set('01041', {
    id: '01041',
    name: 'A',
    sensors: new Map([['level', { value: 1, time: T0 }]]),
  });
  state.published.set('ext:irish-water-levels:station:01041:level', T0);
  state.known.set('01041', new Set(['level']));
  state.list = { at: T0, stations: [{ id: '01041', name: 'A' }] };
  const back = loadState(JSON.parse(JSON.stringify(saveState(state))), T0 + 1);
  assert.deepEqual(back, state);
});
