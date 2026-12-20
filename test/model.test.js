// -----------------------------------------------------------------------------
// The latest file -> readings, the configuration, the dates, the search.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeConfig, parseStations, stationNumber } from '../src/config.js';
import { FEATURES } from '../src/constants.js';
import {
  cleanText,
  irishTime,
  num,
  parseLatest,
  parseTime,
  searchStations,
  sensorValue,
  valuesOf,
} from '../src/model.js';
import { MIN, T0, collection, defaultFile, feature, station } from './helpers/fixtures.js';

test('the file: only stations 00001 to 41000, only the level, OD level and temperature', () => {
  const stations = parseLatest(defaultFile(), T0);
  assert.deepEqual([...stations.keys()], ['01041', '25017', '12008']);
  const mills = stations.get('01041');
  assert.equal(mills.name, 'Testford Mills');
  assert.deepEqual(
    [...mills.sensors.keys()],
    [FEATURES.LEVEL, FEATURES.LEVEL_OD, FEATURES.TEMPERATURE],
  );
  assert.deepEqual(mills.sensors.get(FEATURES.LEVEL), { value: 0.755, time: T0 - 10 * MIN });
  // 0.000 °C: no temperature probe, unknown.
  assert.equal(stations.get('12008').sensors.has(FEATURES.TEMPERATURE), false);
});

test('the edges of the republishable range', () => {
  const file = collection([
    ...station('00001', 'First'),
    ...station('41000', 'Last'),
    ...station('41001', 'Over'),
    feature('99999', 'Far', '0001', '1.0', T0),
  ]);
  assert.deepEqual([...parseLatest(file, T0).keys()], ['00001', '41000']);
});

test('a value that is not a plain number, out of range, or badly dated is dropped', () => {
  const at = T0 - 5 * MIN;
  const file = collection([
    feature('01041', 'A', '0001', '', at),
    feature('01041', 'A', 'OD', ' ', at),
    feature('01041', 'A', '0002', '1e3', at),
    feature('02000', 'B', '0001', '300', at),
    feature('02000', 'B', '0002', '-9', at),
    feature('03000', 'C', '0001', '1.5', '2026-12-20T00:30:00'),
    feature('03000', 'C', 'OD', '1.5', '1899-12-30T00:00:00Z'),
    feature('03000', 'C', '0002', '5.5', T0 + 60 * MIN),
    feature('04000', 'D', '0001', 1.25, at),
    feature('04000', 'D', '0011', '9.9', at),
  ]);
  const stations = parseLatest(file, T0);
  assert.equal(stations.get('01041').sensors.size, 0);
  assert.equal(stations.get('02000').sensors.size, 0);
  assert.equal(stations.get('03000').sensors.size, 0, 'no offset, another era, the future');
  assert.deepEqual([...stations.get('04000').sensors.keys()], [FEATURES.LEVEL]);
});

test('not a FeatureCollection, or no usable reading: an error, never an empty result', () => {
  for (const body of [
    null,
    'x',
    [],
    { type: 'Feature' },
    { type: 'FeatureCollection' },
    collection([]),
  ]) {
    assert.throws(() => parseLatest(body, T0));
  }
  assert.throws(() => parseLatest(collection(station('41001', 'Over')), T0));
  assert.throws(() => parseLatest(collection([{ properties: null }, 7, null]), T0));
});

test('hostile keys and names stay data', () => {
  const file = collection([
    feature('01041', '__proto__', '0001', '1.0', T0),
    {
      properties: {
        station_ref: '__proto__',
        sensor_ref: '0001',
        value: '1',
        datetime: '2026-12-20T00:00:00Z',
      },
    },
    feature('01042', 'Bad\u0000Name\u001b[31m', 'constructor', '1.0', T0),
  ]);
  const stations = parseLatest(file, T0);
  assert.equal(stations.get('01041').name, '__proto__');
  assert.equal(stations.get('01042').name, 'Bad Name [31m');
  assert.equal({}.polluted, undefined);
});

test('a duplicate sensor keeps the newest measurement', () => {
  const file = collection([
    feature('01041', 'A', '0001', '1.0', T0 - 20 * MIN),
    feature('01041', 'A', '0001', '2.0', T0 - 5 * MIN),
    feature('01041', 'A', '0001', '3.0', T0 - 40 * MIN),
  ]);
  assert.equal(parseLatest(file, T0).get('01041').sensors.get(FEATURES.LEVEL).value, 2);
});

test('numbers are strict', () => {
  assert.equal(num(''), null);
  assert.equal(num(' '), null);
  assert.equal(num(null), null);
  assert.equal(num('0x10'), null);
  assert.equal(num('1,5'), null);
  assert.equal(num('-1.563'), -1.563);
  assert.equal(sensorValue(FEATURES.TEMPERATURE, '0.000'), null);
  assert.equal(sensorValue(FEATURES.LEVEL, '0.000'), 0, 'a level of 0 m is a level');
  assert.equal(sensorValue(FEATURES.LEVEL, 'NaN'), null);
});

test('dates: UTC with an offset only; Irish time with GMT and IST, across the clock change', () => {
  assert.ok(Number.isNaN(parseTime('2026-12-20 00:30')));
  assert.equal(parseTime('2026-12-20T00:30:00Z'), Date.parse('2026-12-20T00:30:00Z'));
  assert.equal(irishTime(Date.parse('2026-12-20T00:30:00Z')), '2026-12-20 00:30 GMT');
  assert.equal(irishTime(Date.parse('2026-07-01T12:00:00Z')), '2026-07-01 13:00 IST');
  // The night summer time ends (25 October 2026): 01:30 twice, told apart.
  assert.equal(irishTime(Date.parse('2026-10-25T00:30:00Z')), '2026-10-25 01:30 IST');
  assert.equal(irishTime(Date.parse('2026-10-25T01:30:00Z')), '2026-10-25 01:30 GMT');
  // Midnight: the Irish date, whatever the zone of the container.
  assert.equal(irishTime(Date.parse('2026-06-30T23:30:00Z')), '2026-07-01 00:30 IST');
});

test('only fresh values are published, the measured-at text with them', () => {
  const [mills] = parseLatest(
    collection(station('01041', 'A', { at: T0 - 10 * MIN })),
    T0,
  ).values();
  assert.deepEqual(
    valuesOf(mills, T0).map(([key]) => key),
    ['level', 'level-od', 'temperature', 'measured-at'],
  );
  assert.deepEqual(valuesOf(mills, T0 + 4 * 60 * MIN), []);
});

test('station numbers: five digits, the range checked, names kept for the search', () => {
  assert.equal(stationNumber('1041'), '01041');
  assert.equal(stationNumber('0000001041'), '01041');
  assert.equal(stationNumber('0'), null);
  assert.equal(stationNumber('100000'), null);
  assert.equal(stationNumber('1.5'), null);
  assert.deepEqual(parseStations('1041; 01041\n25017, 41001, 99103, Ballybofey, ,'), {
    ids: ['01041', '25017'],
    refused: ['41001', '99103'],
    names: ['Ballybofey'],
  });
});

test('numbers separated by spaces are several numbers; a name with a number stays a name', () => {
  assert.deepEqual(parseStations('25017 07012'), {
    ids: ['25017', '07012'],
    refused: [],
    names: [],
  });
  assert.deepEqual(parseStations(' 1041  25017\n41001 99103'), {
    ids: ['01041', '25017'],
    refused: ['41001', '99103'],
    names: [],
  });
  assert.deepEqual(parseStations('Ballina 2'), { ids: [], refused: [], names: ['Ballina 2'] });
});

test('the interval: 15 to 120 minutes, the default when empty', () => {
  assert.equal(normalizeConfig({ poll_interval: '' }).pollMinutes, 15);
  assert.equal(normalizeConfig({ poll_interval: 5 }).pollMinutes, 15);
  assert.equal(normalizeConfig({ poll_interval: '30' }).pollMinutes, 30);
  assert.equal(normalizeConfig({ poll_interval: 999 }).pollMinutes, 120);
  assert.equal(normalizeConfig({ poll_interval: 'abc' }).pollMinutes, 15);
  assert.equal(normalizeConfig(undefined).pollMinutes, 15);
});

test('search by number or words, accents ignored', () => {
  const list = [
    { id: '01043', name: 'Ballybofey' },
    { id: '19020', name: 'Ballyedmond' },
    { id: '07012', name: 'Slane Castle' },
  ];
  assert.deepEqual(
    searchStations(list, 'bally').map((s) => s.id),
    ['01043', '19020'],
  );
  assert.deepEqual(
    searchStations(list, '7012').map((s) => s.id),
    ['07012'],
  );
  assert.deepEqual(
    searchStations(list, 'SLÁNE castle').map((s) => s.id),
    ['07012'],
  );
  assert.deepEqual(searchStations(list, '  '), []);
  assert.equal(cleanText('  a\tb  '), 'a b');
});
