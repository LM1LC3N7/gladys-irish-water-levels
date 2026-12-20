// -----------------------------------------------------------------------------
// Synthetic waterlevel.ie files (no real answer is redistributed), a fake
// fetch that records every call and fails loudly on an unexpected one, and
// the app on a virtual clock and the SDK's fake Gladys. No test touches the
// network nor /data.
// -----------------------------------------------------------------------------

import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { WaterApp } from '../../src/app.js';
import { memoryStore } from '../../src/store.js';
import { testClock } from '../kit/index.mjs';

/** 2026-12-20 00:40 UTC (GMT in Ireland). */
export const T0 = Date.parse('2026-12-20T00:40:00Z');
export const MIN = 60_000;

export const iso = (ms) => new Date(ms).toISOString().replace(/\.000Z$/, 'Z');

/** One feature of the latest file (the shape of /geojson/latest/). */
export function feature(station, name, sensor, value, at) {
  return {
    type: 'Feature',
    id: Number(station) * 10 + sensor.length,
    properties: {
      station_ref: `00000${station}`,
      station_name: name,
      sensor_ref: sensor,
      region_id: 3,
      datetime: typeof at === 'number' ? iso(at) : at,
      value,
      err_code: 99,
      url: `/00000${station}/${sensor}/`,
      csv_file: `/data/month/${station}_${sensor}.csv`,
    },
    geometry: { type: 'Point', coordinates: [-7.5, 54.8] },
  };
}

/** A whole station: level, OD level, temperature (and battery, never read). */
export function station(
  id,
  name,
  { level = '0.755', od = '65.120', temp = '7.800', at = T0 - 10 * MIN, tempAt } = {},
) {
  return [
    ...(level === null ? [] : [feature(id, name, '0001', level, at)]),
    ...(od === null ? [] : [feature(id, name, 'OD', od, at)]),
    ...(temp === null ? [] : [feature(id, name, '0002', temp, tempAt ?? at)]),
    feature(id, name, '0003', '12.900', at),
  ];
}

export const collection = (features) => ({
  type: 'FeatureCollection',
  crs: { type: 'name', properties: { name: 'EPSG:4326' } },
  features,
});

/** The default file: two allowed stations, one over 41000 (never read). */
export const defaultFile = (at = T0 - 10 * MIN) =>
  collection([
    ...station('01041', 'Testford Mills', { at }),
    ...station('25017', 'Riverbend', { level: '1.204', od: '33.900', temp: '6.400', at }),
    ...station('41001', 'Private Weir', { at }),
    ...station('12008', 'Coldwell', { temp: '0.000', at }),
  ]);

export const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });

/** A fake fetch: `answer(call)` gives the Response; every call recorded. */
export function fakeFetch(answer) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url, init });
    if (url !== 'https://waterlevel.ie/geojson/latest/') {
      throw new Error(`Unexpected network call in a test: ${url}`);
    }
    return answer({ url, init, n: calls.length });
  };
  return { calls, fetchImpl };
}

export const quiet = {
  info() {},
  warn: (...a) => process.env.DEBUG_TEST && console.error(...a),
  error() {},
  debug() {},
};

/** The created device of a discovered one (the user clicked "Add"). */
export const created = (device) => ({ ...device, id: `id-${device.external_id}` });

/**
 * The app on a virtual clock. `file(call)` gives the latest file (a body, or
 * a Response); `devices`: the devices already created.
 */
export async function setup({
  config = { stations: '01041, 25017' },
  store = memoryStore(),
  start = T0,
  file = () => defaultFile(),
  devices = [],
  init = true,
  clock = testClock({ start }),
} = {}) {
  const net = fakeFetch((call) => {
    const body = file(call);
    return body instanceof Response ? body : json(body);
  });
  const gladys = createFakeGladys({ selector: 'irish-water-levels', config, devices });
  const app = new WaterApp({
    gladys,
    logger: quiet,
    now: clock.now,
    monotonic: clock.monotonic,
    timers: clock.timers,
    store,
    fetchImpl: net.fetchImpl,
  });
  gladys.onDeviceCreated((device) => app.deviceCreated(device));
  gladys.onScanRequest(() => app.scan());
  await gladys.connect();
  if (init) {
    await app.init();
  }
  return { app, gladys, clock, net, store, config };
}

/** Every device of the Discovery tab, created by the user. */
export async function createAll(gladys) {
  for (const device of gladys.fake.discoveredDevices) {
    await gladys.fake.deviceCreated(created(device));
  }
}

/**
 * Waits until `check()` is true: event-loop turns, for 5 s of real time at
 * most (a file operation on a loaded machine may take many turns).
 */
export async function until(check, ms = 5_000) {
  const deadline = performance.now() + ms;
  while (!check()) {
    if (performance.now() > deadline) {
      throw new Error('condition never met');
    }
    await new Promise((resolve) => setImmediate(resolve));
  }
}
