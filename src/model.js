// -----------------------------------------------------------------------------
// The latest readings file of waterlevel.ie -> plain readings, and the Gladys
// devices and states built from them. Pure: `now` is a parameter.
//
// Everything read from the network is data, never a key: the station numbers
// are checked (digits only) and every lookup goes through a Map, so a hostile
// "__proto__" or "constructor" never reaches an object prototype.
//
// A station:
//   { id: '01041', name: 'Sandy Mills', sensors: Map(key -> { value, time }) }
//   key a FEATURES value (level, level-od, temperature), value in m or °C,
//   time the measurement instant in ms (UTC on waterlevel.ie).
// -----------------------------------------------------------------------------

import {
  DEVICE_FEATURE_CATEGORIES as CAT,
  DEVICE_FEATURE_TYPES as TYPES,
  DEVICE_FEATURE_UNITS as UNITS,
} from '@gladysassistant/integration-sdk';
import { republishable, searchable, stationNumber } from './config.js';
import {
  ABERRANT_FUTURE,
  DEVICE_TYPE,
  FEATURES,
  MAX_FEATURES,
  OLDEST_BELIEVED,
  SENSORS,
  STALE_AFTER,
  TIME_ZONE,
} from './constants.js';

// --- Plain values ------------------------------------------------------------------

/** A finite number from a plain decimal string ("0.755", "-1.563"), else null. */
export function num(value) {
  if (typeof value === 'string' && /^-?[0-9]{1,6}(\.[0-9]{1,6})?$/.test(value.trim())) {
    return Number(value.trim());
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  return null;
}

/** A printable string: control characters removed, trimmed, bounded. */
export function cleanText(value, max = 60) {
  if (typeof value !== 'string') {
    return '';
  }
  // A control character becomes a space (a tab between two words stays a gap).
  return [...value.slice(0, max * 4)]
    .map((c) => (c.charCodeAt(0) < 0x20 || c.charCodeAt(0) === 0x7f ? ' ' : c))
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

/**
 * The plausible range of each sensor; outside it, a fault, not a measurement.
 * The levels of the file go from about -2 m (tidal quays) to 175 m (OD of an
 * upland station); 250 m leaves room. The temperature is the one of the
 * sensor, not of the water: -5 to 40 °C.
 */
export const RANGES = new Map([
  [FEATURES.LEVEL, { min: -50, max: 250 }],
  [FEATURES.LEVEL_OD, { min: -50, max: 250 }],
  [FEATURES.TEMPERATURE, { min: -5, max: 40 }],
]);

/**
 * A value of a sensor, or null. A temperature of exactly 0 is how a sensor
 * without a temperature probe shows in the file (0.000 at a few stations
 * while all the others read 7 to 10 °C in December): unknown, never 0 °C.
 */
export function sensorValue(key, raw) {
  const value = num(raw);
  const range = RANGES.get(key);
  if (value === null || !range || value < range.min || value > range.max) {
    return null;
  }
  if (key === FEATURES.TEMPERATURE && value === 0) {
    return null;
  }
  return value;
}

// --- Dates -------------------------------------------------------------------------

/**
 * An ISO date with an offset ("2026-12-20T00:30:00Z", waterlevel.ie writes
 * UTC) -> ms. A date without an offset is refused: it would be read in the
 * time zone of the container.
 */
export function parseTime(text) {
  if (
    typeof text !== 'string' ||
    text.length > 40 ||
    !/^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]+(Z|[+-][0-9]{2}:?[0-9]{2})$/.test(text.trim())
  ) {
    return NaN;
  }
  const t = Date.parse(text.trim());
  return Number.isFinite(t) ? t : NaN;
}

/** A measurement date the integration believes: not in the future, not from another era. */
export function believable(time, now) {
  return Number.isFinite(time) && time >= OLDEST_BELIEVED && time <= now + ABERRANT_FUTURE;
}

/** A sensor value recent enough to be published as current. */
export function isFresh(sensor, now) {
  return Boolean(sensor) && believable(sensor.time, now) && now - sensor.time <= STALE_AFTER;
}

const irishClock = new Intl.DateTimeFormat('en-GB', {
  timeZone: TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
  timeZoneName: 'short',
});

/**
 * An instant as an Irish user reads it, whatever the time zone of the
 * container: "2026-12-20 00:30 GMT" (Europe/Dublin, IST in summer), so the
 * hour is never ambiguous on the night summer time ends.
 */
export function irishTime(ms) {
  const parts = Object.fromEntries(
    irishClock.formatToParts(new Date(ms)).map((p) => [p.type, p.value]),
  );
  // ICU names Irish summer time "GMT+1" in en-GB (some versions "IST"): shown as IST.
  const name = parts.timeZoneName;
  const zone = name === 'GMT' ? 'GMT' : name === 'GMT+1' || name === 'IST' ? 'IST' : '';
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}${zone ? ` ${zone}` : ''}`;
}

// --- The latest readings file -------------------------------------------------------

/**
 * The GeoJSON of `/geojson/latest/` -> `{ stations: Map(id -> station),
 * outOfRange }`. Only the stations numbered 00001 to 41000 are kept (the
 * others may not be republished); a sensor value that is not a plain number,
 * out of its range, or without a believable date is dropped. Throws when the
 * file is not a FeatureCollection, or holds no usable reading at all (an
 * empty file is a fault of the source, never "no data").
 */
export function parseLatest(body, now) {
  if (
    !body ||
    typeof body !== 'object' ||
    body.type !== 'FeatureCollection' ||
    !Array.isArray(body.features)
  ) {
    throw new Error('not a FeatureCollection');
  }
  const stations = new Map();
  let readings = 0;
  for (const feature of body.features.slice(0, MAX_FEATURES)) {
    const props = feature && typeof feature === 'object' ? feature.properties : undefined;
    if (!props || typeof props !== 'object') {
      continue;
    }
    const id = stationNumber(props.station_ref);
    if (!id || !republishable(id)) {
      continue;
    }
    let station = stations.get(id);
    if (!station) {
      station = { id, name: '', sensors: new Map() };
      stations.set(id, station);
    }
    const name = cleanText(props.station_name);
    if (name && !station.name) {
      station.name = name;
    }
    const key = typeof props.sensor_ref === 'string' ? SENSORS.get(props.sensor_ref) : undefined;
    if (!key) {
      continue;
    }
    const value = sensorValue(key, props.value);
    const time = parseTime(props.datetime);
    if (value === null || !believable(time, now)) {
      continue;
    }
    const known = station.sensors.get(key);
    if (!known || time > known.time) {
      station.sensors.set(key, { value, time });
      readings += 1;
    }
  }
  if (readings === 0) {
    throw new Error('no usable reading in the file');
  }
  return stations;
}

/** The newest measurement of a station (ms), or NaN. */
export function newestTime(station) {
  let newest = NaN;
  for (const sensor of station?.sensors?.values() ?? []) {
    if (!(sensor.time <= newest)) {
      newest = sensor.time;
    }
  }
  return newest;
}

/**
 * The time shown as "measured at", among the current values only: the
 * level's, else the OD level's, else the newest current one (never the time
 * of a stale level next to a current temperature). NaN when none is current.
 */
export function measuredAt(station, now) {
  const current = (key) => {
    const sensor = station.sensors.get(key);
    return isFresh(sensor, now) ? sensor.time : undefined;
  };
  let newest = NaN;
  for (const key of station.sensors.keys()) {
    const time = current(key);
    if (time !== undefined && !(time <= newest)) {
      newest = time;
    }
  }
  return current(FEATURES.LEVEL) ?? current(FEATURES.LEVEL_OD) ?? newest;
}

// --- Search ------------------------------------------------------------------------------------

/** The stations whose number or name hold every word of the query. */
export function searchStations(list, query) {
  const words = searchable(query).split(' ').filter(Boolean);
  if (words.length === 0) {
    return [];
  }
  return list.filter((s) => {
    const haystack = ` ${searchable(`${s.id} ${Number(s.id)} ${s.name}`)} `;
    return words.every((w) => haystack.includes(w));
  });
}

// --- Gladys devices and states ------------------------------------------------------------------

/**
 * Every feature this integration can publish, by key, in a fixed order. Only
 * the units the core lists for the category (DEVICE_FEATURE_UNITS_BY_CATEGORY
 * of server/utils/constants.js).
 */
export const FEATURE_DEFS = new Map([
  [
    FEATURES.LEVEL,
    {
      name: 'Water level (m)',
      category: CAT.LEVEL_SENSOR,
      type: TYPES.LEVEL_SENSOR.LIQUID_DEPTH,
      unit: UNITS.M,
      min: RANGES.get(FEATURES.LEVEL).min,
      max: RANGES.get(FEATURES.LEVEL).max,
      keep_history: true,
    },
  ],
  [
    FEATURES.LEVEL_OD,
    {
      name: 'Water level (m OD)',
      category: CAT.LEVEL_SENSOR,
      type: TYPES.LEVEL_SENSOR.LIQUID_DEPTH,
      unit: UNITS.M,
      min: RANGES.get(FEATURES.LEVEL_OD).min,
      max: RANGES.get(FEATURES.LEVEL_OD).max,
      keep_history: true,
    },
  ],
  [
    FEATURES.TEMPERATURE,
    {
      name: 'Sensor temperature',
      category: CAT.TEMPERATURE_SENSOR,
      // `probe`: kept out of the room temperature of Gladys.
      type: TYPES.TEMPERATURE_SENSOR.PROBE,
      unit: UNITS.CELSIUS,
      min: RANGES.get(FEATURES.TEMPERATURE).min,
      max: RANGES.get(FEATURES.TEMPERATURE).max,
      keep_history: true,
    },
  ],
  [
    FEATURES.MEASURED_AT,
    {
      name: 'Measured at (Irish time)',
      category: CAT.TEXT,
      type: TYPES.TEXT.TEXT,
      min: 0,
      max: 0,
      keep_history: false,
    },
  ],
]);

/** The name of a station as Gladys shows it: "Sandy Mills (01041)". */
export function labelOf(station) {
  return station.name ? `${station.name} (${station.id})` : `Station ${station.id}`;
}

export const idsOf = (gladys, id) => gladys.externalIds(DEVICE_TYPE, id);

/**
 * The Gladys device of a station. `keys` are the feature keys to declare: the
 * ones it has values for, plus every one declared before (a feature that
 * disappears from a device makes the core mark it changed, and "Update"
 * would delete its history), in the fixed order of FEATURE_DEFS.
 */
export function deviceOf(gladys, station, keys) {
  const ids = idsOf(gladys, station.id);
  return {
    name: labelOf(station),
    external_id: ids.device,
    // The integration reads waterlevel.ie at its own pace: Gladys has nothing to poll.
    should_poll: false,
    features: [...FEATURE_DEFS.entries()]
      .filter(([key]) => keys.has(key))
      .map(([key, def]) => ({
        name: def.name,
        external_id: ids.feature(key),
        category: def.category,
        type: def.type,
        ...(def.unit ? { unit: def.unit } : {}),
        min: def.min,
        max: def.max,
        read_only: true,
        has_feedback: false,
        keep_history: def.keep_history,
      })),
  };
}

/** The feature keys a station has values for (measured-at with any of them). */
export function keysOf(station) {
  const keys = new Set(station.sensors.keys());
  if (keys.size > 0) {
    keys.add(FEATURES.MEASURED_AT);
  }
  return keys;
}

/**
 * The current values of a station: `[key, { state } | { text }, time]` for
 * every fresh sensor, and the measured-at text with the time of the level.
 */
export function valuesOf(station, now) {
  const values = [];
  for (const key of [FEATURES.LEVEL, FEATURES.LEVEL_OD, FEATURES.TEMPERATURE]) {
    const sensor = station.sensors.get(key);
    if (isFresh(sensor, now)) {
      values.push([key, { state: sensor.value }, sensor.time]);
    }
  }
  const at = measuredAt(station, now);
  if (values.length > 0 && Number.isFinite(at)) {
    values.push([FEATURES.MEASURED_AT, { text: irishTime(at) }, at]);
  }
  return values;
}
