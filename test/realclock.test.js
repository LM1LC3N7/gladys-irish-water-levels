// -----------------------------------------------------------------------------
// The real clock, sped up 5 000 times: the downloads come one interval apart
// (15 minutes), never sooner, and the app leaves no timer behind once stopped.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { WaterApp } from '../src/app.js';
import { memoryStore } from '../src/store.js';
import { measurePeriod, realClock, spyOn } from './kit/index.mjs';
import { defaultFile, fakeFetch, json, quiet } from './helpers/fixtures.js';

test('real clock: one download per interval', async (t) => {
  const clock = realClock({ speed: 5_000 });
  const net = fakeFetch(() => json(defaultFile(clock.now() - 300_000)));
  const gladys = createFakeGladys({ selector: 'irish-water-levels' });
  await gladys.connect();
  const app = new WaterApp({
    gladys,
    logger: quiet,
    now: clock.now,
    monotonic: clock.monotonic,
    timers: clock.timers,
    store: memoryStore(),
    fetchImpl: net.fetchImpl,
  });
  t.after(async () => {
    await app.shutdown();
    clock.close();
  });
  const spy = spyOn(app, 'read', clock);
  await app.init();
  await app.start({ stations: '01041' });
  // The checks run every minute: a download comes 15 to 16 minutes after the
  // previous one, never sooner; a loaded machine only makes it later (a real
  // millisecond late is 5 simulated seconds: the upper bound has room).
  const gaps = await measurePeriod(spy, {
    count: 4,
    period: 900_000,
    min: 900_000,
    max: 1_350_000,
  });
  assert.equal(gaps.length, 3);
  assert.equal(net.calls.length, spy.calls.length);
});
