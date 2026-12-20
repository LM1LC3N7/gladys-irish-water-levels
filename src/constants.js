// -----------------------------------------------------------------------------
// Endpoints, pacing, bounds and the keys users store (manifest keys, device
// type, feature keys): the keys are forever, never rename them.
// -----------------------------------------------------------------------------

import { readFileSync } from 'node:fs';

// The package name is the repository name; the version follows the Release
// workflow (package.json): never written by hand in the code.
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

/**
 * The pre-generated GeoJSON file of waterlevel.ie with the latest reading of
 * every sensor of every station (about 750 KB): the one file the API page of
 * waterlevel.ie asks automated users to read, at most once every 15 minutes.
 */
export const LATEST_URL = 'https://waterlevel.ie/geojson/latest/';

/** An open-data operator looks for this in its logs before blocking a client. */
export const USER_AGENT = `${pkg.name}/${pkg.version} (+https://github.com/LM1LC3N7/${pkg.name})`;

/** One download, body included. */
export const HTTP_TIMEOUT = 30_000;

/** The most the latest file may weigh (about 750 KB in December 2026). */
export const MAX_BODY = 4 * 1024 * 1024;
/** The most of an error answer that is read (then dropped). */
export const MAX_ERROR_BODY = 64 * 1024;
/** The most features of the file that are looked at (about 2 050 in December 2026). */
export const MAX_FEATURES = 20_000;

/**
 * Only the stations numbered 00001 to 41000 may be republished (waterlevel.ie
 * API page); the others need the express permission of the OPW.
 */
export const STATION_MIN = 1;
export const STATION_MAX = 41_000;

/** At most this many stations. */
export const MAX_STATIONS = 20;

/** The station list kept for the search: more entries are dropped. */
export const MAX_LIST_ENTRIES = 2_000;

/** The read interval, in minutes: 15 at least (the API page), 2 hours at most. */
export const MIN_POLL_MINUTES = 15;
export const MAX_POLL_MINUTES = 120;

/** How often the integration checks what is due. */
export const TICK = 60_000;

/**
 * A failed read (429, 5xx, a network failure, an unreadable answer): the next
 * one waits 15 minutes, doubling at each failure in a row, never longer than 6
 * hours; never shorter than a Retry-After either (capped to 6 hours too).
 */
export const PAUSE_BASE = 15 * 60_000;
export const PAUSE_MAX = 6 * 60 * 60_000;

/**
 * A reading older than this is not current: never published (the 2 hours of
 * the rules of these integrations; the OPW map itself counts a reading older
 * than 2 hours as late).
 */
export const STALE_AFTER = 2 * 60 * 60_000;
/**
 * A new reading measured within this is published as a live state (a scene
 * may react to it); an older one, or any value published again (a device just
 * created, a reconnection), carries its measurement date (`created_at`).
 */
export const LIVE_WINDOW = 60 * 60_000;
/** A measurement this far ahead of the clock is aberrant. */
export const ABERRANT_FUTURE = 15 * 60_000;
/** No measurement before this date is believed (a zero epoch, a year 1900...). */
export const OLDEST_BELIEVED = Date.parse('2000-01-01T00:00:00Z');

/** The test and search buttons answer within this. */
export const TEST_DEADLINE = 50_000;

/** The configuration could not be read from Gladys: tried again after 1 minute, doubling up to 30. */
export const CONFIG_RETRY_MIN = 60_000;
export const CONFIG_RETRY_MAX = 30 * 60_000;

/** /data: an unreadable state file is read again after this, one read at a time. */
export const STORE_RETRY = 10_000;
/** /data: a state file larger than this is not read. */
export const MAX_STORE_BYTES = 1024 * 1024;
/** /data: a write is never awaited longer than this. */
export const STORE_WRITE_WAIT = 2_000;

/** The time zone of the Irish users, as the measurement dates are shown. */
export const TIME_ZONE = 'Europe/Dublin';

/** The device type of the external ids (`ext:<selector>:station:<number>`). */
export const DEVICE_TYPE = 'station';

/** Feature keys (part of the external ids: forever). */
export const FEATURES = {
  LEVEL: 'level',
  LEVEL_OD: 'level-od',
  TEMPERATURE: 'temperature',
  MEASURED_AT: 'measured-at',
};

/**
 * The sensors of the file that are read (waterlevel.ie API page): 0001 the
 * water level, OD the level above the Ordnance Datum, 0002 the temperature at
 * the sensor. Battery voltage (0003) and the backup level (0011) are not read.
 */
export const SENSORS = new Map([
  ['0001', FEATURES.LEVEL],
  ['OD', FEATURES.LEVEL_OD],
  ['0002', FEATURES.TEMPERATURE],
]);

/** Manifest `actions` keys. */
export const ACTIONS = {
  TEST: 'test_connection',
  SEARCH: 'search_stations',
};
