// -----------------------------------------------------------------------------
// The integration against the SDK's fake Gladys, a fake waterlevel.ie and a
// virtual clock: pacing, pauses, restarts, /data, publication rules, status.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { memoryStore } from '../src/store.js';
import { TICK } from '../src/constants.js';
import {
  MIN,
  T0,
  collection,
  createAll,
  defaultFile,
  json,
  setup,
  station,
} from './helpers/fixtures.js';
import { testClock } from './kit/index.mjs';

const LEVEL = 'ext:irish-water-levels:station:01041:level';
const OD = 'ext:irish-water-levels:station:01041:level-od';
const TEMP = 'ext:irish-water-levels:station:01041:temperature';
const AT = 'ext:irish-water-levels:station:01041:measured-at';
const RIVERBEND = 'ext:irish-water-levels:station:25017:level';
const COLD_TEMP = 'ext:irish-water-levels:station:12008:temperature';

const status = (gladys) => gladys.fake.connectionStatus;
const statesOf = (gladys, fid) =>
  gladys.fake.states.filter((s) => s.device_feature_external_id === fid);

/** Started, devices created by the user, then the clock advanced past the first download. */
async function ready(options = {}) {
  const ctx = await setup(options);
  await ctx.app.start(ctx.config);
  await createAll(ctx.gladys);
  return ctx;
}

test('the first start downloads once, then the user creates the devices: values dated', async () => {
  const { app, gladys, net, config } = await setup();
  await app.start(config);
  assert.equal(net.calls.length, 1);
  const [call] = net.calls;
  assert.match(
    call.init.headers['User-Agent'],
    /^gladys-irish-water-levels\/\d+\.\d+\.\d+ \(\+https:\/\/github\.com\/LM1LC3N7\/gladys-irish-water-levels\)$/,
  );
  const devices = gladys.fake.discoveredDevices;
  assert.deepEqual(
    devices.map((d) => d.name),
    ['Testford Mills (01041)', 'Riverbend (25017)'],
  );
  assert.deepEqual(
    devices[0].features.map((f) => f.external_id),
    [LEVEL, OD, TEMP, AT],
  );
  await createAll(gladys);
  // Created after the download: the values are published dated, never as new,
  // once each (a device created publishes its own features only).
  const level = statesOf(gladys, LEVEL);
  assert.equal(level.length, 1);
  assert.equal(statesOf(gladys, RIVERBEND).length, 1);
  assert.equal(level[0].state, 0.755);
  assert.equal(level[0].created_at, '2026-12-20T00:30:00.000Z');
  assert.equal(statesOf(gladys, AT)[0].text, '2026-12-20 00:30 GMT');
  assert.equal(status(gladys).connected, true);
  assert.match(status(gladys).message.en, /2 station\(s\), 2 with a current value/);
  assert.match(status(gladys).message.en, /Creative Commons Attribution 4\.0/);
  assert.match(status(gladys).message.fr, /Office of Public Works/);
});

test('a new measurement of a download is published live; the same one never again', async () => {
  let at = T0 - 10 * MIN;
  const { app, gladys, clock, net } = await ready({ file: () => defaultFile(at) });
  const before = gladys.fake.states.length;
  at = T0 + 5 * MIN;
  await clock.advance(15 * MIN + TICK);
  assert.equal(net.calls.length, 2);
  const live = statesOf(gladys, LEVEL).at(-1);
  assert.equal(live.created_at, undefined, 'a fresh measurement is live');
  const count = gladys.fake.states.length;
  assert.ok(count > before);
  // The next file still holds the same measurement: nothing published.
  await clock.advance(15 * MIN + TICK);
  assert.equal(net.calls.length, 3);
  assert.equal(gladys.fake.states.length, count);
  app.stop();
});

test('never two downloads within the interval: ticks, test button, search, new configuration', async () => {
  const { app, clock, net, config } = await ready();
  assert.equal(net.calls.length, 1);
  await clock.advance(14 * MIN);
  await app.testConnection();
  await app.search({ query: 'river' });
  await app.start({ ...config, stations: '01041, 25017, 12008' });
  await app.start(config);
  assert.equal(net.calls.length, 1);
  await clock.advance(1 * MIN + TICK);
  assert.equal(net.calls.length, 2);
  app.stop();
});

test('a configuration of 20 minutes reads every 20 minutes; 5 is raised to 15', async () => {
  const { app, clock, net } = await ready({ config: { stations: '01041', poll_interval: 20 } });
  await clock.advance(19 * MIN);
  assert.equal(net.calls.length, 1);
  await clock.advance(1 * MIN + TICK);
  assert.equal(net.calls.length, 2);
  await app.start({ stations: '01041', poll_interval: 5 });
  await clock.advance(14 * MIN);
  assert.equal(net.calls.length, 2);
  await clock.advance(1 * MIN + TICK);
  assert.equal(net.calls.length, 3);
  app.stop();
});

test('a restart never downloads sooner than the interval (instant kept in /data)', async () => {
  const store = memoryStore();
  const first = await ready({ store });
  assert.equal(first.net.calls.length, 1);
  first.app.stop();
  const clock = testClock({ start: T0 + 5 * MIN });
  const second = await setup({ store, clock });
  await second.app.start(second.config);
  assert.equal(second.net.calls.length, 0);
  await clock.advance(9 * MIN);
  assert.equal(second.net.calls.length, 0);
  await clock.advance(1 * MIN + TICK);
  assert.equal(second.net.calls.length, 1);
  second.app.stop();
});

test('the instant goes to /data before the download starts', async () => {
  const store = memoryStore();
  let seen;
  const { app, config } = await setup({
    store,
    file: () => {
      seen = store.value?.lastAttemptAt;
      return defaultFile();
    },
  });
  await app.start(config);
  assert.ok(seen > 0, 'written before the download');
  app.stop();
});

test('/data unreadable: no download for an interval, nothing live, nothing written over it', async () => {
  const store = memoryStore(undefined, { status: 'unreadable' });
  const { app, gladys, clock, net, config } = await setup({ store });
  await app.start(config);
  assert.equal(net.calls.length, 0);
  assert.match(status(gladys).message.en, /\/data folder cannot be read/);
  await clock.advance(10_000);
  await clock.advance(14 * MIN);
  assert.equal(net.calls.length, 0);
  await clock.advance(1 * MIN + TICK);
  assert.equal(net.calls.length, 1);
  assert.equal(store.writes, 0, 'never written while unreadable');
  await createAll(gladys);
  // A later download while /data is still unreadable: dated only.
  await clock.advance(15 * MIN + TICK);
  assert.equal(net.calls.length, 2);
  for (const s of gladys.fake.states) {
    assert.ok(s.created_at, `${s.device_feature_external_id} carries its date`);
  }
  app.stop();
  await app.shutdown();
});

test('/data unreadable then readable: what it kept is merged, the longer wait wins', async () => {
  const kept = memoryStore();
  const first = await ready({ store: kept });
  first.app.stop();
  // The same file, unreadable for the first two reads.
  let reads = 0;
  const flaky = {
    ...kept,
    writes: 0,
    async load() {
      reads += 1;
      return reads <= 2 ? { status: 'unreadable' } : kept.load();
    },
    save: (v) => kept.save(v),
    flush: async () => true,
  };
  const clock = testClock({ start: T0 + 1 * MIN });
  const second = await setup({ store: flaky, clock });
  await second.app.start(second.config);
  await clock.advance(10_000);
  assert.equal(reads, 2, 'read again after 10 s, one read at a time');
  await clock.advance(10_000);
  assert.equal(reads, 3);
  assert.equal(second.app.storeStatus, 'ok');
  // The last download was at T0: the next one at T0 + 15 min.
  await clock.advance(12 * MIN);
  assert.equal(second.net.calls.length, 0);
  await clock.advance(2 * MIN + TICK);
  assert.equal(second.net.calls.length, 1);
  second.app.stop();
});

test('the download instant cannot be written: a young process does not download', async () => {
  const store = memoryStore();
  store.save = async () => false;
  const { app, net, clock, config } = await setup({ store });
  await app.start(config);
  assert.equal(net.calls.length, 0);
  await clock.advance(15 * MIN + TICK);
  assert.equal(net.calls.length, 1, 'an older process goes on');
  app.stop();
});

test('a 429 with Retry-After pauses until then; a 5xx streak doubles; a success resets', async () => {
  let answer = () => json({ error: 'slow down' }, 429, { 'retry-after': '7200' });
  const { app, gladys, clock, net, config } = await setup({ file: () => answer() });
  await app.start(config);
  assert.equal(net.calls.length, 1);
  assert.equal(status(gladys).connected, false);
  assert.match(status(gladys).message.en, /too many requests/);
  await clock.advance(119 * MIN);
  assert.equal(net.calls.length, 1);
  answer = () => json({ error: 'down' }, 503);
  await clock.advance(1 * MIN + TICK);
  assert.equal(net.calls.length, 2);
  // Second failure in a row: 30 minutes.
  await clock.advance(29 * MIN);
  assert.equal(net.calls.length, 2);
  await clock.advance(1 * MIN + TICK);
  assert.equal(net.calls.length, 3);
  // Third: 60 minutes.
  await clock.advance(59 * MIN);
  assert.equal(net.calls.length, 3);
  answer = () => defaultFile(clock.now() - 5 * MIN);
  await clock.advance(1 * MIN + TICK);
  assert.equal(net.calls.length, 4);
  assert.equal(status(gladys).connected, true);
  await clock.advance(15 * MIN);
  assert.equal(net.calls.length, 5, 'back to the interval');
  app.stop();
});

test('a pause is kept through a restart, and never longer than 6 hours', async () => {
  const store = memoryStore();
  const first = await setup({
    store,
    file: () => json({}, 429, { 'retry-after': String(48 * 3600) }),
  });
  await first.app.start(first.config);
  first.app.stop();
  assert.ok(store.value.pause.until <= T0 + 6 * 60 * MIN + 1000);
  const clock = testClock({ start: T0 + 1 * MIN });
  const second = await setup({ store, clock });
  await second.app.start(second.config);
  await clock.advance(5 * 60 * MIN);
  assert.equal(second.net.calls.length, 0);
  await clock.advance(60 * MIN + TICK);
  assert.equal(second.net.calls.length, 1);
  second.app.stop();
});

test('an HTML page, an empty file or a cut file is an error, never "no data"', async () => {
  for (const body of [
    () =>
      new Response('<html>maintenance</html>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      }),
    () => collection([]),
    () => new Response('{"type":"FeatureCollection","features":[', { status: 200 }),
  ]) {
    const { app, gladys, config } = await setup({ file: body });
    await app.start(config);
    assert.equal(status(gladys).connected, false);
    assert.match(status(gladys).message.en, /unreadable answer/);
    assert.equal(gladys.fake.discoveredDevices.length, 0);
    app.stop();
  }
});

test('a failure keeps the current values without publishing them again', async () => {
  let fail = false;
  const clock = testClock({ start: T0 });
  const { app, gladys } = await ready({
    clock,
    file: () => (fail ? json({}, 500) : defaultFile(clock.now() - 5 * MIN)),
  });
  await clock.advance(15 * MIN + TICK);
  const count = gladys.fake.states.length;
  fail = true;
  await clock.advance(15 * MIN + TICK);
  assert.equal(gladys.fake.states.length, count);
  assert.equal(status(gladys).connected, true, 'values still current');
  assert.match(status(gladys).message.en, /Last download failed \(service unavailable\)/);
  app.stop();
});

test('a value older than 2 hours is never published; all stale: not connected', async () => {
  const old = T0 - 150 * MIN;
  const { app, gladys } = await ready({ file: () => defaultFile(old) });
  assert.equal(statesOf(gladys, LEVEL).length, 0);
  assert.match(status(gladys).message.en, /2 station\(s\) without a reading of the last 2 hours/);
  assert.equal(status(gladys).connected, false, 'a good download, but no current value');
  const answer = await app.testConnection();
  assert.match(answer.en, /too old: not published/);
  app.stop();
});

test('a new measurement over an hour old is published dated, not live', async () => {
  let at = T0 - 2 * 60 * MIN;
  const { app, gladys, clock } = await ready({ file: () => defaultFile(at) });
  at = T0 - 70 * MIN; // newer than the first one, but late
  await clock.advance(15 * MIN + TICK);
  const last = statesOf(gladys, LEVEL).at(-1);
  assert.equal(last.created_at, new Date(at).toISOString());
  app.stop();
});

test('a reconnection publishes the status, the Discovery tab and the values again, dated', async () => {
  const { app, gladys, net, config } = await ready();
  const before = gladys.fake.states.length;
  const statuses = gladys.fake.connectionStatuses.length;
  await app.connect(async () => config);
  assert.equal(net.calls.length, 1, 'no download');
  assert.equal(gladys.fake.connectionStatuses.length, statuses + 1);
  const again = gladys.fake.states.slice(before);
  assert.ok(again.length > 0);
  for (const s of again) {
    assert.ok(s.created_at, 'dated');
  }
  app.stop();
});

test('a configuration Gladys does not give: error status, a new try after 1 minute', async () => {
  const { app, gladys, clock, net, config } = await setup();
  let fails = 1;
  await app.connect(async () => {
    if (fails-- > 0) {
      throw new Error('Gladys down');
    }
    return config;
  });
  assert.equal(status(gladys).connected, false);
  assert.match(status(gladys).message.en, /configuration could not be read/);
  assert.equal(net.calls.length, 0);
  await clock.advance(1 * MIN);
  assert.equal(net.calls.length, 1);
  assert.equal(status(gladys).connected, true);
  app.stop();
});

test('stations over 41000 are never read nor published; names are found in the list', async () => {
  const { app, gladys, config } = await setup({
    config: { stations: '41001, 99103, Riverbend, Nowhere, 1041' },
  });
  await app.start(config);
  const names = gladys.fake.discoveredDevices.map((d) => d.name);
  assert.deepEqual(names, ['Testford Mills (01041)', 'Riverbend (25017)']);
  const text = status(gladys).message.en;
  assert.match(text, /Not read: 41001, 99103\. Only the stations 00001 to 41000/);
  assert.match(text, /Not found or ambiguous, use the station number: Nowhere/);
  assert.ok(!JSON.stringify(gladys.fake.discoveredDevices).includes('41001'));
  app.stop();
});

test('a temperature of exactly 0 is unknown, never 0 °C', async () => {
  const { app, gladys } = await ready({ config: { stations: '12008' } });
  const [device] = gladys.fake.discoveredDevices;
  assert.ok(!device.features.some((f) => f.external_id === COLD_TEMP));
  assert.equal(statesOf(gladys, COLD_TEMP).length, 0);
  app.stop();
});

test('a station absent from the file is said, never published as 0', async () => {
  let file = defaultFile();
  const { app, gladys, clock } = await ready({ file: () => file });
  const count = statesOf(gladys, RIVERBEND).length;
  assert.ok(count > 0);
  file = collection(station('01041', 'Testford Mills', { at: T0 + 5 * MIN }));
  await clock.advance(15 * MIN + TICK);
  assert.match(
    status(gladys).message.en,
    /Not in the latest readings \(unknown number, or out of service\): 25017/,
  );
  assert.equal(statesOf(gladys, RIVERBEND).length, count, 'nothing published for it');
  app.stop();
});

test('a wall clock set back or forward changes nothing to the pacing', async () => {
  let offset = 0;
  const base = testClock({ start: T0 });
  const clock = { ...base, now: () => base.now() + offset, advance: (ms) => base.advance(ms) };
  const { app, net, config } = await setup({ clock });
  await app.start(config);
  offset = -3 * 60 * MIN;
  await base.advance(5 * MIN);
  offset = 5 * 60 * MIN;
  await base.advance(5 * MIN);
  assert.equal(net.calls.length, 1);
  await base.advance(5 * MIN + TICK);
  assert.equal(net.calls.length, 2);
  app.stop();
});

test('stop: no timer left, no download after it', async () => {
  const { app, clock, net } = await ready();
  app.stop();
  await app.shutdown();
  await clock.advance(5 * 60 * MIN);
  assert.equal(net.calls.length, 1);
  assert.equal(clock.pending, 0);
});

test('search: from the last file, numbers first, no download', async () => {
  const { app, net } = await ready();
  const answer = await app.search({ query: 'testford' });
  assert.match(answer.en, /- 01041: Testford Mills/);
  assert.doesNotMatch(answer.en, /41001/, 'never a station that may not be republished');
  assert.match((await app.search({ query: 'nothing' })).fr, /Aucune station/);
  assert.match((await app.search({ query: '' })).en, /Type a few letters/);
  assert.equal(net.calls.length, 1);
  app.stop();
});

test('the test button shows every station, the status and the attribution', async () => {
  const { app } = await ready();
  const answer = await app.testConnection();
  assert.match(
    answer.en,
    /- Testford Mills \(01041\): level 0\.755 m, 65\.120 m OD, sensor 7\.8 °C, measured 2026-12-20 00:30 GMT/,
  );
  assert.match(answer.fr, /niveau 0,755 m/);
  assert.match(answer.en, /CC BY 4\.0/);
  app.stop();
});

test('no station: an explicit status, no download', async () => {
  const { app, gladys, net } = await setup({ config: { stations: '' } });
  await app.start({ stations: '' });
  assert.equal(net.calls.length, 0);
  assert.equal(status(gladys).connected, false);
  assert.match(status(gladys).message.en, /No station chosen/);
  app.stop();
});

test('a restart: the values again, dated; the same measurement never again as new', async () => {
  const store = memoryStore();
  const first = await ready({ store });
  const devices = first.gladys.fake.devices;
  first.app.stop();
  const clock = testClock({ start: T0 + 16 * MIN });
  const second = await setup({ store, clock, devices });
  await second.app.start(second.config);
  // Read at once: the last download was 16 minutes ago, the file unchanged.
  assert.equal(second.net.calls.length, 1);
  const states = second.gladys.fake.states;
  assert.ok(states.length > 0);
  for (const s of states) {
    assert.ok(s.created_at, `${s.device_feature_external_id}: dated after a restart`);
  }
  second.app.stop();
});

test('a corrupt /data: started afresh, written over, but nothing live in this run', async () => {
  const store = memoryStore(undefined, { status: 'corrupt' });
  let at = T0 - 10 * MIN;
  const { app, gladys, clock, net, config } = await setup({ store, file: () => defaultFile(at) });
  await app.start(config);
  assert.equal(net.calls.length, 0, 'the first download waits an interval');
  await clock.advance(15 * MIN + TICK);
  assert.equal(net.calls.length, 1);
  assert.ok(store.writes > 0, 'a corrupt file may be written over');
  await createAll(gladys);
  at = T0 + 20 * MIN;
  await clock.advance(15 * MIN + TICK);
  assert.equal(net.calls.length, 2);
  for (const s of gladys.fake.states) {
    assert.ok(s.created_at, 'dated');
  }
  app.stop();
});

test('a measurement older than the one kept never replaces it', async () => {
  let at = T0 - 10 * MIN;
  const { app, gladys, clock, net } = await ready({ file: () => defaultFile(at) });
  const count = gladys.fake.states.length;
  at = T0 - 40 * MIN;
  await clock.advance(15 * MIN + TICK);
  assert.equal(net.calls.length, 2);
  assert.equal(gladys.fake.states.length, count);
  assert.match((await app.testConnection()).en, /measured 2026-12-20 00:30 GMT/);
  app.stop();
});

test('a pause is capped to 6 hours at every use', async () => {
  const { app } = await ready();
  const mono = app.monotonic();
  app.pause = { due: mono + 100 * 60 * MIN, streak: 3 };
  assert.ok(app.dueAt(mono) <= mono + 6 * 60 * MIN);
  app.stop();
});

test('after a success, a new failure waits 15 minutes again (the streak restarts)', async () => {
  let fail = true;
  const clock = testClock({ start: T0 });
  const { app, net, config } = await setup({
    clock,
    file: () => (fail ? json({}, 503) : defaultFile(clock.now() - 5 * MIN)),
  });
  await app.start(config);
  await clock.advance(15 * MIN + TICK); // second failure: 30 minutes
  await clock.advance(30 * MIN + TICK); // third failure: 60 minutes
  assert.equal(net.calls.length, 3);
  fail = false;
  await clock.advance(60 * MIN + TICK);
  assert.equal(net.calls.length, 4);
  fail = true;
  await clock.advance(15 * MIN + TICK);
  assert.equal(net.calls.length, 5);
  await clock.advance(15 * MIN + TICK);
  assert.equal(net.calls.length, 6, 'a first failure again: 15 minutes');
  app.stop();
});

// --- Review r1 -----------------------------------------------------------------------

test('no station chosen: "Search stations" downloads the list once, paced, kept for a restart', async () => {
  const store = memoryStore();
  let fail = true;
  const clock = testClock({ start: T0 });
  const { app, gladys, net } = await setup({
    store,
    clock,
    config: { stations: '' },
    file: () => (fail ? json({}, 503) : defaultFile()),
  });
  await app.start({ stations: '' });
  assert.equal(net.calls.length, 0, 'nothing to read at start');
  // First click: one download (it fails here), the true time of the next one.
  let answer = await app.search({ query: 'Testford' });
  assert.equal(net.calls.length, 1);
  assert.equal(
    answer.en,
    'The station list comes with the readings file: next download at 2026-12-20 00:55 GMT.',
  );
  // A second click within the pause: no download, the same time.
  await clock.advance(5 * MIN);
  answer = await app.search({ query: 'Testford' });
  assert.equal(net.calls.length, 1);
  assert.match(answer.en, /next download at 2026-12-20 00:55 GMT\./);
  assert.match(status(gladys).message.en, /No station chosen/);
  // The announced time comes: the tick downloads it.
  fail = false;
  await clock.advance(10 * MIN + TICK);
  assert.equal(net.calls.length, 2);
  answer = await app.search({ query: 'Testford' });
  assert.match(answer.en, /- 01041: Testford Mills/);
  await clock.advance(60 * MIN);
  assert.equal(net.calls.length, 2, 'the list known: no more download');
  await app.shutdown();
  // A restart: the list from /data, no download.
  const second = await setup({ store, config: { stations: '' }, start: T0 + 80 * MIN });
  await second.app.start({ stations: '' });
  assert.match((await second.app.search({ query: 'river' })).en, /- 25017: Riverbend/);
  await second.clock.advance(60 * MIN);
  assert.equal(second.net.calls.length, 0);
  second.app.stop();
});

test('/data keeps its readings until the configuration is known (restarts, stop before start)', async () => {
  const store = memoryStore();
  const first = await ready({ store });
  const devices = first.gladys.fake.devices;
  await first.app.shutdown();
  const ids = () => store.value.readings.map((r) => r.id).sort();
  assert.deepEqual(ids(), ['01041', '25017']);
  // init() alone (Gladys not answered yet), then a stop: nothing erased.
  const lone = await setup({ store, devices, start: T0 + 2 * MIN });
  assert.deepEqual(ids(), ['01041', '25017'], 'init alone');
  await lone.app.shutdown();
  assert.deepEqual(ids(), ['01041', '25017'], 'shutdown without start');
  // Two restarts 2 minutes apart: devices and dated values, no download.
  for (const start of [T0 + 4 * MIN, T0 + 6 * MIN]) {
    const next = await setup({ store, devices, start });
    await next.app.start(next.config);
    assert.equal(next.net.calls.length, 0);
    assert.deepEqual(
      next.gladys.fake.discoveredDevices.map((d) => d.name),
      ['Testford Mills (01041)', 'Riverbend (25017)'],
    );
    const level = statesOf(next.gladys, LEVEL);
    assert.equal(level.length, 1);
    assert.equal(level[0].created_at, '2026-12-20T00:30:00.000Z');
    await next.app.shutdown();
    assert.deepEqual(ids(), ['01041', '25017']);
  }
});

test("a stale level next to a current temperature: measured-at is the temperature's", async () => {
  const file = () =>
    collection(
      station('01041', 'Testford Mills', { at: T0 - 5 * 60 * MIN, tempAt: T0 - 10 * MIN }),
    );
  const { app, gladys } = await ready({ config: { stations: '01041' }, file });
  assert.equal(statesOf(gladys, LEVEL).length, 0);
  assert.equal(statesOf(gladys, TEMP).length, 1);
  assert.equal(statesOf(gladys, AT)[0]?.text, '2026-12-20 00:30 GMT');
  const answer = await app.testConnection();
  assert.match(
    answer.en,
    /- Testford Mills \(01041\): sensor 7\.8 °C, measured 2026-12-20 00:30 GMT/,
  );
  app.stop();
});

test('a station added just after a download: its values at once, no download', async () => {
  const { app, gladys, clock, net } = await ready();
  await clock.advance(3 * MIN);
  await app.start({ stations: '01041, 25017, 12008' });
  assert.equal(net.calls.length, 1);
  assert.ok(gladys.fake.discoveredDevices.some((d) => d.name === 'Coldwell (12008)'));
  const answer = await app.testConnection();
  assert.match(answer.en, /- Coldwell \(12008\): level 0\.755 m/);
  assert.equal(net.calls.length, 1);
  app.stop();
});

test('21 stations: the first 20 are read, the status says so', async () => {
  const numbers = Array.from({ length: 21 }, (_, i) => String(i + 1).padStart(5, '0'));
  const { app, gladys } = await ready({ config: { stations: numbers.join(', ') } });
  const text = status(gladys).message.en;
  assert.match(text, /^(.* )?20 station\(s\), /);
  assert.match(text, /Only the first 20 stations are read\./);
  assert.equal(app.stations.length, 20);
  assert.ok(!app.stations.includes('00021'));
  app.stop();
});
