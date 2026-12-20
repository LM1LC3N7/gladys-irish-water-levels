// -----------------------------------------------------------------------------
// The state that must survive a restart of the container, in one JSON file
// under /data (the one writable volume): the instant of the last download
// (a restart loop never reads faster than the interval), the pause after a
// failure, the last readings of the chosen stations, the station list of the
// search, the measurement instant of every value already given to Gladys (a
// value is never published twice as new) and the features each device ever
// declared.
//
// The file is data from a previous run, not trusted: every id is checked,
// every number bounded, and nothing of it is ever used as an object key
// (Maps only).
// -----------------------------------------------------------------------------

import * as fsPromises from 'node:fs/promises';
import { dirname } from 'node:path';
import { republishable } from './config.js';
import {
  FEATURES,
  MAX_LIST_ENTRIES,
  MAX_STORE_BYTES,
  PAUSE_MAX,
  STORE_WRITE_WAIT,
} from './constants.js';
import { RANGES, cleanText } from './model.js';

/**
 * The JSON file, read and written asynchronously.
 *
 * `load()` resolves `{ status, value?, code? }`, never throws:
 *   ok          the file was read: `value` is its JSON
 *   missing     no file (a first start)
 *   corrupt     a file that is not JSON (cut), or larger than 1 MB
 *   unreadable  the file is there but cannot be read now (EACCES, EIO, a
 *               directory...): never taken for an empty state
 *
 * `save(value)` writes atomically (a .tmp file, then a rename), one write at a
 * time, the last value wins; it resolves true once written, false on a failure
 * or when the write takes longer than STORE_WRITE_WAIT (it goes on behind).
 */
export class FileStore {
  constructor(path, { fs = fsPromises, logger, timers = globalThis } = {}) {
    this.path = path;
    this.fs = fs;
    this.logger = logger;
    this.timers = timers;
    this.queue = Promise.resolve();
    this.pending = undefined;
    this.warned = new Set();
  }

  warnOnce(kind, text) {
    if (!this.warned.has(kind)) {
      this.warned.add(kind);
      this.logger?.warn?.(text);
    }
  }

  async load() {
    try {
      const stat = await this.fs.stat(this.path);
      if (stat.isDirectory()) {
        return this.unreadable('EISDIR');
      }
      if (stat.size > MAX_STORE_BYTES) {
        this.warnOnce('corrupt', 'State file larger than 1 MB: not read');
        return { status: 'corrupt' };
      }
      const text = await this.fs.readFile(this.path, 'utf8');
      if (Buffer.byteLength(text) > MAX_STORE_BYTES) {
        this.warnOnce('corrupt', 'State file larger than 1 MB: not read');
        return { status: 'corrupt' };
      }
      try {
        return { status: 'ok', value: JSON.parse(text) };
      } catch {
        this.warnOnce('corrupt', 'State file corrupt (not JSON): starting from an empty state');
        return { status: 'corrupt' };
      }
    } catch (err) {
      if (err?.code === 'ENOENT') {
        return { status: 'missing' };
      }
      return this.unreadable(err?.code);
    }
  }

  unreadable(code) {
    const safe = /^[A-Z0-9_]{1,20}$/.test(String(code ?? '')) ? code : 'error';
    this.warnOnce(`read-${safe}`, `State file unreadable (${safe}): read again later`);
    return { status: 'unreadable', code: safe };
  }

  save(value) {
    this.pending = value;
    const write = this.queue.then(async () => {
      if (this.pending === undefined) {
        return true;
      }
      const next = this.pending;
      this.pending = undefined;
      try {
        await this.fs.mkdir(dirname(this.path), { recursive: true });
        const tmp = `${this.path}.tmp`;
        await this.fs.writeFile(tmp, JSON.stringify(next));
        await this.fs.rename(tmp, this.path);
        return true;
      } catch (err) {
        this.warnOnce('write', `State file not written (${err?.code ?? 'error'}): kept in memory`);
        return false;
      }
    });
    this.queue = write.catch(() => false);
    return bounded(write, STORE_WRITE_WAIT, this.timers);
  }

  /** Waits for the writes in progress, never longer than STORE_WRITE_WAIT. */
  flush() {
    return bounded(this.queue, STORE_WRITE_WAIT, this.timers);
  }
}

/** `promise`, or false once `ms` passed. */
function bounded(promise, ms, timers) {
  let timer;
  const late = new Promise((resolve) => {
    timer = timers.setTimeout(() => resolve(false), ms);
  });
  return Promise.race([promise, late]).finally(() => timers.clearTimeout(timer));
}

/** A storage in memory (tests): the same interface as FileStore. */
export function memoryStore(initial, { status } = {}) {
  let value = initial;
  return {
    writes: 0,
    get value() {
      return value;
    },
    async load() {
      if (status) {
        return { status };
      }
      return value === undefined ? { status: 'missing' } : { status: 'ok', value };
    },
    async save(next) {
      this.writes += 1;
      value = JSON.parse(JSON.stringify(next));
      return true;
    },
    async flush() {
      return true;
    },
  };
}

// --- The state, checked -------------------------------------------------------------

const finite = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const time = (v) => (finite(v) !== null && v > 0 ? v : 0);
const list = (v) => (Array.isArray(v) ? v : []);
const SENSOR_KEYS = [FEATURES.LEVEL, FEATURES.LEVEL_OD, FEATURES.TEMPERATURE];
const ALL_KEYS = Object.values(FEATURES);

/** A station id kept in /data: five digits, in the republishable range. */
const validId = (v) => (republishable(v) ? v : null);

const station = (s) => {
  const id = validId(s?.id);
  if (!id) {
    return null;
  }
  const sensors = new Map();
  for (const entry of list(s.sensors).slice(0, SENSOR_KEYS.length)) {
    const [key, value, at] = Array.isArray(entry) ? entry : [];
    const range = RANGES.get(key);
    const v = finite(value);
    if (
      SENSOR_KEYS.includes(key) &&
      range &&
      v !== null &&
      v >= range.min &&
      v <= range.max &&
      time(at) > 0
    ) {
      sensors.set(key, { value: v, time: at });
    }
  }
  return { id, name: cleanText(s.name), sensors };
};

/** An empty state. */
export function emptyState() {
  return {
    lastAttemptAt: 0,
    pause: null,
    readings: new Map(),
    list: { at: 0, stations: [] },
    published: new Map(),
    known: new Map(),
  };
}

/**
 * A persisted state -> the state, every untrusted part checked. Dates are
 * wall clock (ms): a date in the future (a clock set back, an edited file)
 * is brought to now, so it never shortens a wait.
 */
export function loadState(raw, now) {
  const state = emptyState();
  if (!raw || typeof raw !== 'object' || raw.v !== 1) {
    return state;
  }
  state.lastAttemptAt = time(raw.lastAttemptAt) > 0 ? Math.min(raw.lastAttemptAt, now) : 0;
  const until = time(raw.pause?.until);
  if (until > now) {
    state.pause = {
      // A pause read back is never longer than a fresh one.
      until: Math.min(until, now + PAUSE_MAX),
      streak: Math.min(20, Math.max(1, Math.round(finite(raw.pause.streak) ?? 1))),
    };
  }
  for (const r of list(raw.readings).slice(0, MAX_LIST_ENTRIES)) {
    const value = station(r);
    if (value) {
      state.readings.set(value.id, value);
    }
  }
  state.list.at = Math.min(time(raw.list?.at), now);
  for (const entry of list(raw.list?.stations).slice(0, MAX_LIST_ENTRIES)) {
    const id = validId(Array.isArray(entry) ? entry[0] : null);
    if (id) {
      state.list.stations.push({ id, name: cleanText(entry[1]) });
    }
  }
  for (const entry of list(raw.published).slice(0, MAX_LIST_ENTRIES * ALL_KEYS.length)) {
    const [fid, at] = Array.isArray(entry) ? entry : [];
    if (
      typeof fid === 'string' &&
      /^ext:[a-z0-9-]{1,60}:station:[0-9]{5}:[a-z-]{1,20}$/.test(fid)
    ) {
      if (time(at) > 0) {
        state.published.set(fid, at);
      }
    }
  }
  for (const entry of list(raw.known).slice(0, MAX_LIST_ENTRIES)) {
    const id = validId(Array.isArray(entry) ? entry[0] : null);
    if (id) {
      state.known.set(id, new Set(list(entry[1]).filter((k) => ALL_KEYS.includes(k))));
    }
  }
  return state;
}

/** The state -> plain JSON. */
export function saveState(state) {
  return {
    v: 1,
    lastAttemptAt: state.lastAttemptAt,
    pause: state.pause,
    readings: [...state.readings.values()].map((s) => ({
      id: s.id,
      name: s.name,
      sensors: [...s.sensors.entries()].map(([key, v]) => [key, v.value, v.time]),
    })),
    list: { at: state.list.at, stations: state.list.stations.map((s) => [s.id, s.name]) },
    published: [...state.published.entries()],
    known: [...state.known.entries()].map(([id, keys]) => [id, [...keys]]),
  };
}
