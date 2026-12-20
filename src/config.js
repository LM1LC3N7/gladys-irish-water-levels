// -----------------------------------------------------------------------------
// The configuration the user fills (manifest `config_schema`), normalized so
// the rest of the code never deals with strings or `undefined`.
// -----------------------------------------------------------------------------

import {
  MAX_POLL_MINUTES,
  MAX_STATIONS,
  MIN_POLL_MINUTES,
  STATION_MAX,
  STATION_MIN,
} from './constants.js';

// Defaults: they MUST match the `default` values of the manifest
// (test/manifest.test.js checks it).
export const DEFAULT_CONFIG = {
  stations: '',
  poll_interval: 15,
};

/**
 * A waterlevel.ie station number, as five digits ("1041", "01041" and the
 * "0000001041" of the file all give "01041"), whatever its range; null when it
 * is not a number from 1 to 99999.
 */
export function stationNumber(value) {
  const text = String(value ?? '').trim();
  if (!/^[0-9]{1,10}$/.test(text)) {
    return null;
  }
  const n = Number(text);
  return n >= 1 && n <= 99_999 ? String(n).padStart(5, '0') : null;
}

/** A station number the OPW allows to republish (00001 to 41000). */
export function republishable(id) {
  const n = Number(id);
  return typeof id === 'string' && /^[0-9]{5}$/.test(id) && n >= STATION_MIN && n <= STATION_MAX;
}

/** "Sandy Mills" -> "sandy mills": lower case, no accents, words only. */
export function searchable(text) {
  return String(text ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * "01041, 25017; Ballybofey" -> the station numbers (in range), the numbers
 * refused (over 41000), and the names to look up in the station list.
 * Separated by `,`, `;` or a line break; an entry made only of numbers
 * separated by spaces ("25017 07012") is several numbers.
 */
export function parseStations(text) {
  const ids = [];
  const refused = [];
  const names = [];
  for (const entry of String(text ?? '')
    .split(/[,;\n]+/)
    .flatMap((entry) =>
      /^\s*\d{1,10}(\s+\d{1,10})+\s*$/.test(entry) ? entry.trim().split(/\s+/) : [entry],
    )
    .slice(0, 200)) {
    const value = entry.trim().slice(0, 80);
    if (!value) {
      continue;
    }
    const id = stationNumber(value);
    if (id && republishable(id)) {
      if (!ids.includes(id)) {
        ids.push(id);
      }
    } else if (id) {
      if (!refused.includes(id)) {
        refused.push(id);
      }
    } else if (searchable(value) && !names.includes(value)) {
      names.push(value);
    }
  }
  return { ids, refused, names: names.slice(0, MAX_STATIONS) };
}

export function normalizeConfig(raw = {}) {
  const { ids, refused, names } = parseStations(raw?.stations ?? DEFAULT_CONFIG.stations);
  const value = raw?.poll_interval;
  const n = Number(value);
  const pollMinutes =
    value !== '' && value !== null && value !== undefined && Number.isFinite(n)
      ? Math.min(MAX_POLL_MINUTES, Math.max(MIN_POLL_MINUTES, Math.round(n)))
      : DEFAULT_CONFIG.poll_interval;
  return { ids, refused, names, pollMinutes };
}
