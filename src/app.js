// -----------------------------------------------------------------------------
// The integration itself: the stations to read, when the latest readings file
// is downloaded, the Gladys devices and states built from it, the connection
// status and the two buttons. index.js only wires the SDK handlers to it.
//
// Pacing: one download of the whole file per interval (15 minutes at least,
// as the waterlevel.ie API page asks), whatever happens. A failure pauses the
// next download (15 minutes, doubling up to 6 hours, never shorter than a
// Retry-After); a restart never reads sooner (the instant of the download is
// written to /data before it starts); a reconnection to Gladys, a new
// configuration, the test and search buttons never read sooner either.
//
// Two clocks: `now` (wall clock) dates the measurements and what /data keeps;
// `monotonic` paces the downloads and the pauses, so that a wall clock set
// back or forward never stops nor hurries them.
// -----------------------------------------------------------------------------

import { createLogger } from '@gladysassistant/integration-sdk';
import { normalizeConfig, searchable } from './config.js';
import {
  CONFIG_RETRY_MAX,
  CONFIG_RETRY_MIN,
  FEATURES,
  LIVE_WINDOW,
  MAX_LIST_ENTRIES,
  MAX_STATIONS,
  PAUSE_BASE,
  PAUSE_MAX,
  STORE_RETRY,
  TEST_DEADLINE,
  TICK,
} from './constants.js';
import { SourceError, fetchLatest } from './http.js';
import { ATTRIBUTION, T, reason } from './i18n.js';
import {
  FEATURE_DEFS,
  deviceOf,
  idsOf,
  irishTime,
  isFresh,
  keysOf,
  labelOf,
  measuredAt,
  newestTime,
  parseLatest,
  searchStations,
  valuesOf,
} from './model.js';
import { emptyState, loadState, memoryStore, saveState } from './store.js';

const defaultTimers = { setInterval, clearInterval, setTimeout, clearTimeout };

/** A status or an answer is never longer than this (per language). */
const MAX_TEXT = 3000;

/** 12.345 -> "12.35"; "12,35" in French. */
const numberText = (value, lang, digits) => {
  const text = value.toFixed(digits);
  return lang === 'fr' ? text.replace('.', ',') : text;
};

export class WaterApp {
  constructor({
    gladys,
    logger = createLogger({ name: 'irish-water-levels' }),
    now = Date.now,
    monotonic = () => performance.now(),
    timers = defaultTimers,
    store = memoryStore(),
    fetchImpl = (...args) => globalThis.fetch(...args),
  }) {
    this.gladys = gladys;
    this.logger = logger;
    this.now = now;
    this.monotonic = monotonic;
    this.timers = timers;
    this.store = store;
    this.fetchImpl = fetchImpl;
    this.state = emptyState();
    /** pending (not read yet) | ok (read, or no file) | corrupt | unreadable. */
    this.storeStatus = 'pending';
    this.storeLoading = false;
    this.storeTimer = undefined;
    this.bornMono = monotonic();
    /** Monotonic instant of the last download started (undefined: none known). */
    this.lastAttemptMono = undefined;
    /** `{ due (monotonic), streak }` after a failure; streak = failures in a row. */
    this.pause = null;
    this.streak = 0;
    this.lastError = undefined;
    this.lastOkAt = 0;
    this.config = normalizeConfig();
    this.stations = [];
    /** False until start() gave the configuration: /data keeps every reading till then. */
    this.configured = false;
    /** The search asked for the station list (no station chosen): one download, paced. */
    this.listWanted = false;
    /** The stations of the last good file, in memory only (a station added: no download). */
    this.lastFile = undefined;
    this.unresolved = [];
    this.dropped = 0;
    this.missing = new Set();
    this.generation = 0;
    this.interval = undefined;
    this.retryTimer = undefined;
    this.retryDelay = 0;
    this.chain = Promise.resolve();
    this.queuedTick = undefined;
    this.lastStatus = undefined;
    this.lastDiscovered = undefined;
    this.closed = false;
  }

  intervalMs() {
    return this.config.pollMinutes * 60_000;
  }

  // --- /data ---------------------------------------------------------------------

  /**
   * Read the state file. A file that cannot be read now (not a missing one)
   * is read again 10 s later, one read at a time, and is never taken for an
   * empty state: nothing is written over it meanwhile.
   */
  async loadStore() {
    if (this.storeLoading || this.closed || this.storeStatus === 'ok') {
      return;
    }
    this.storeLoading = true;
    let result;
    try {
      result = await this.store.load();
    } catch {
      result = { status: 'unreadable' };
    } finally {
      this.storeLoading = false;
    }
    if (this.closed) {
      return;
    }
    if (result.status === 'ok' || result.status === 'missing') {
      this.merge(result.status === 'ok' ? loadState(result.value, this.now()) : emptyState());
      this.storeStatus = 'ok';
      this.resolveStations();
      void this.persist();
      void this.enqueue(async (generation) => {
        if (generation === 0) {
          // Not started yet (no configuration): start() does the rest.
          return;
        }
        await this.publishDiscovered(generation);
        await this.publishStates(generation, { live: false });
        await this.readIfDue(generation);
        await this.refreshStatus(generation);
      });
    } else if (result.status === 'corrupt') {
      // Not JSON, or too large: nothing to keep, it may be written over.
      this.storeStatus = 'corrupt';
    } else {
      this.storeStatus = 'unreadable';
      this.storeTimer = this.timers.setTimeout(() => {
        this.storeTimer = undefined;
        void this.loadStore();
      }, STORE_RETRY);
    }
  }

  /** The state read late from /data, merged into what this run already did. */
  merge(kept) {
    const wall = this.now();
    const mono = this.monotonic();
    if (kept.lastAttemptAt > 0) {
      const at = mono - (wall - kept.lastAttemptAt);
      if (this.lastAttemptMono === undefined || at > this.lastAttemptMono) {
        this.lastAttemptMono = at;
        this.state.lastAttemptAt = kept.lastAttemptAt;
      }
    }
    if (kept.pause) {
      const due = mono + Math.min(PAUSE_MAX, kept.pause.until - wall);
      if (!this.pause || due > this.pause.due) {
        this.pause = { due, streak: Math.max(kept.pause.streak, this.pause?.streak ?? 0) };
        this.streak = Math.max(this.streak, this.pause.streak);
      }
    }
    for (const [id, station] of kept.readings) {
      if (!this.state.readings.has(id)) {
        this.state.readings.set(id, station);
      }
    }
    if (kept.list.at > this.state.list.at) {
      this.state.list = kept.list;
    }
    for (const [fid, at] of kept.published) {
      if (!(this.state.published.get(fid) >= at)) {
        this.state.published.set(fid, at);
      }
    }
    for (const [id, keys] of kept.known) {
      this.state.known.set(id, new Set([...keys, ...(this.state.known.get(id) ?? [])]));
    }
  }

  /** The state as /data keeps it (wall clock dates). */
  snapshot() {
    const wall = this.now();
    const mono = this.monotonic();
    // Before start() the configuration is not known: what /data kept stays
    // (a restart, or a stop before Gladys answered, never wipes it).
    const kept = new Map(
      [...this.state.readings]
        .filter(([id]) => !this.configured || this.stations.includes(id))
        .slice(0, MAX_STATIONS),
    );
    return saveState({
      ...this.state,
      readings: kept,
      pause:
        this.pause && this.pause.due > mono
          ? { until: wall + Math.min(PAUSE_MAX, this.pause.due - mono), streak: this.pause.streak }
          : null,
    });
  }

  /** Write /data: resolves true once written. Never over a file not read yet. */
  async persist() {
    if (this.storeStatus !== 'ok' && this.storeStatus !== 'corrupt') {
      return false;
    }
    try {
      return await this.store.save(this.snapshot());
    } catch {
      return false;
    }
  }

  // --- Lifecycle -------------------------------------------------------------

  /** Once per process, before the first connection. */
  init() {
    return this.loadStore();
  }

  /**
   * A (re)connection to Gladys: read the configuration, then start. When
   * Gladys does not give it, an error status, and a new try after 1 minute,
   * then 2, 4... up to 30 minutes (never a dead integration).
   */
  async connect(loadConfig) {
    this.cancelRetry();
    let config;
    try {
      config = await loadConfig();
    } catch (err) {
      this.logger.warn(`Configuration not read: ${String(err?.message).slice(0, 200)}`);
      this.retryDelay = this.retryDelay
        ? Math.min(this.retryDelay * 2, CONFIG_RETRY_MAX)
        : CONFIG_RETRY_MIN;
      this.lastStatus = undefined;
      await this.setStatus(false, T.configFailed(this.now() + this.retryDelay));
      this.retryTimer = this.timers.setTimeout(() => {
        this.retryTimer = undefined;
        return this.connect(loadConfig).catch((e) =>
          this.logger.warn(`Retry failed: ${String(e?.message).slice(0, 200)}`),
        );
      }, this.retryDelay);
      return;
    }
    this.retryDelay = 0;
    await this.start(config);
  }

  cancelRetry() {
    if (this.retryTimer !== undefined) {
      this.timers.clearTimeout(this.retryTimer);
      this.retryTimer = undefined;
    }
  }

  /**
   * Start with a configuration. Gladys keeps the status and the Discovery list
   * in memory only, and a reconnection may follow a restart of the core: both
   * are published again, and the current values too, dated (never as new).
   */
  async start(raw = {}) {
    this.stop();
    const generation = this.generation;
    this.config = normalizeConfig(raw);
    this.configured = true;
    this.lastStatus = undefined;
    this.lastDiscovered = undefined;
    this.resolveStations();
    if (this.lastFile) {
      // A station just added: its values from the file read last, no download.
      this.absorb(this.lastFile);
    }
    this.interval = this.timers.setInterval(() => {
      void this.tick().catch((err) => this.logger.warn(`Refresh failed: ${err.message}`));
    }, TICK);
    await this.enqueue(async (gen) => {
      await this.publishDiscovered(gen);
      await this.publishStates(gen, { live: false });
      await this.readIfDue(gen);
      await this.refreshStatus(gen);
    });
    return generation;
  }

  stop() {
    this.generation += 1;
    this.cancelRetry();
    if (this.interval !== undefined) {
      this.timers.clearInterval(this.interval);
      this.interval = undefined;
    }
  }

  /** The process ends: timers cleared, the last write awaited (bounded). */
  async shutdown() {
    this.stop();
    this.closed = true;
    if (this.storeTimer !== undefined) {
      this.timers.clearTimeout(this.storeTimer);
      this.storeTimer = undefined;
    }
    await this.persist();
    await this.store.flush?.();
  }

  // --- The stations ----------------------------------------------------------------

  /** The station numbers of the configuration, plus the names found in the station list. */
  resolveStations() {
    const ids = [...this.config.ids];
    const unresolved = [];
    for (const name of this.config.names) {
      let matches = searchStations(this.state.list.stations, name);
      if (matches.length > 1) {
        // "Ballina" matches several: an exact name wins.
        matches = matches.filter((s) => searchable(s.name) === searchable(name));
      }
      if (matches.length === 1) {
        if (!ids.includes(matches[0].id)) {
          ids.push(matches[0].id);
        }
      } else {
        unresolved.push(name);
      }
    }
    this.dropped = Math.max(0, ids.length - MAX_STATIONS);
    this.stations = ids.slice(0, MAX_STATIONS);
    this.unresolved = unresolved;
  }

  /** A station, or a name to find in the list, in the configuration. */
  hasStations() {
    return this.stations.length > 0 || this.unresolved.length > 0;
  }

  /** Anything to download for: a station, a name, or the list the search asked for. */
  wantsRead() {
    return this.hasStations() || (this.listWanted && this.state.list.stations.length === 0);
  }

  // --- Pacing ------------------------------------------------------------------------

  /**
   * The monotonic instant from which the next download may start: the
   * interval after the last one, the end of a pause (its rest capped to 6
   * hours at every use), and, until /data has been read, one interval after
   * the start of the process (a restart loop must not read at every start).
   */
  dueAt(mono) {
    let due =
      this.lastAttemptMono === undefined ? -Infinity : this.lastAttemptMono + this.intervalMs();
    if (this.pause) {
      due = Math.max(due, Math.min(this.pause.due, mono + PAUSE_MAX));
    }
    if (this.storeStatus !== 'ok') {
      due = Math.max(due, this.bornMono + this.intervalMs());
    }
    return due;
  }

  /** The wall clock instant of a monotonic one, for the user. */
  wallOf(mono, nowMono = this.monotonic()) {
    return this.now() + Math.max(0, mono - nowMono);
  }

  /** Run `work(generation)` after what is running, never alongside it. */
  enqueue(work) {
    const generation = this.generation;
    const run = this.chain.catch(() => {}).then(() => work(generation));
    this.chain = run.catch(() => {});
    return run;
  }

  /** A tick: download if due. Two ticks never queue up. */
  tick() {
    if (this.queuedTick) {
      return this.queuedTick;
    }
    const run = this.enqueue(async (generation) => {
      this.queuedTick = undefined;
      const read = await this.readIfDue(generation);
      if (read) {
        await this.refreshStatus(generation);
      }
    });
    this.queuedTick = run;
    return run;
  }

  /** Download now if due; resolves true when a download was tried. */
  async readIfDue(generation) {
    if (generation !== this.generation || this.closed || !this.wantsRead()) {
      return false;
    }
    const mono = this.monotonic();
    if (mono < this.dueAt(mono)) {
      return false;
    }
    await this.read(generation, mono);
    return true;
  }

  // --- Reading -----------------------------------------------------------------------

  async read(generation, mono) {
    this.lastAttemptMono = mono;
    this.state.lastAttemptAt = this.now();
    // The instant goes to /data before the download: a restart never reads
    // sooner. When it cannot be written, a process younger than an interval
    // does not read (it may be a restart loop); an older one goes on.
    const saved = await this.persist();
    if (!saved && this.monotonic() < this.bornMono + this.intervalMs()) {
      this.logger.warn('The download instant could not be written to /data: download postponed');
      return;
    }
    let stations;
    try {
      const body = await fetchLatest({ fetchImpl: this.fetchImpl, wallNow: this.now });
      try {
        stations = parseLatest(body, this.now());
      } catch (err) {
        throw new SourceError('answer', err.message);
      }
    } catch (err) {
      const failure = err instanceof SourceError ? err : new SourceError('answer', 'unexpected');
      this.fail(failure);
      await this.persist();
      return;
    }
    this.succeed(stations);
    await this.persist();
    if (generation === this.generation) {
      await this.publishDiscovered(generation);
      await this.publishStates(generation, { live: true });
    }
  }

  /** A failed download: the next one waits 15 min, doubling, at least the Retry-After. */
  fail(error) {
    this.lastError = error;
    this.streak = Math.min(20, this.streak + 1);
    const growing = Math.min(PAUSE_MAX, PAUSE_BASE * 2 ** (this.streak - 1));
    const length = Math.min(PAUSE_MAX, Math.max(growing, error.retryAfterMs ?? 0));
    this.pause = { due: this.monotonic() + length, streak: this.streak };
    this.logger.warn(
      `Download failed (${error.message}): next try in ${Math.round(length / 60_000)} min`,
    );
  }

  /** A good file: the readings of the chosen stations, the station list. */
  succeed(stations) {
    this.lastError = undefined;
    this.pause = null;
    this.streak = 0;
    const wall = this.now();
    this.lastOkAt = wall;
    this.state.list = {
      at: wall,
      stations: [...stations.values()]
        .map((s) => ({ id: s.id, name: s.name }))
        .sort((a, b) => (a.id < b.id ? -1 : 1))
        .slice(0, MAX_LIST_ENTRIES),
    };
    this.lastFile = stations;
    this.resolveStations();
    this.absorb(stations);
  }

  /** The readings of the chosen stations from a parsed file (never back in time). */
  absorb(stations) {
    this.missing = new Set(this.stations.filter((id) => !stations.has(id)));
    for (const id of this.stations) {
      const fresh = stations.get(id);
      if (!fresh) {
        continue;
      }
      const kept = this.state.readings.get(id);
      const sensors = new Map(kept?.sensors ?? []);
      for (const [key, sensor] of fresh.sensors) {
        // A value never goes back in time (a station replaying an older one).
        if (!(sensors.get(key)?.time > sensor.time)) {
          sensors.set(key, sensor);
        }
      }
      const station = { id, name: fresh.name || kept?.name || '', sensors };
      this.state.readings.set(id, station);
      const known = this.state.known.get(id) ?? new Set();
      for (const key of keysOf(station)) {
        known.add(key);
      }
      this.state.known.set(id, known);
    }
  }

  // --- Gladys devices and states --------------------------------------------------

  /** The feature external ids of the devices the user created. */
  createdFeatures() {
    const created = new Set();
    for (const device of this.gladys.devices ?? []) {
      for (const feature of device.features ?? []) {
        created.add(feature.external_id);
      }
    }
    return created;
  }

  /** The devices of the chosen stations already read. */
  devices() {
    const created = this.createdFeatures();
    const devices = [];
    for (const id of this.stations) {
      const station = this.state.readings.get(id);
      if (!station) {
        continue;
      }
      const ids = idsOf(this.gladys, id);
      const keys = new Set([
        ...(this.state.known.get(id) ?? []),
        ...keysOf(station),
        ...[...FEATURE_DEFS.keys()].filter((key) => created.has(ids.feature(key))),
      ]);
      const device = deviceOf(this.gladys, station, keys);
      if (device.features.length > 0) {
        devices.push(device);
      }
    }
    return devices;
  }

  /** The Discovery tab, published again only when it changed (or on demand). */
  async publishDiscovered(generation, { force = false } = {}) {
    if (generation !== this.generation) {
      return;
    }
    const devices = this.devices();
    const key = JSON.stringify(devices);
    if (!force && key === this.lastDiscovered) {
      return;
    }
    try {
      await this.gladys.publishDiscoveredDevices(devices);
      this.lastDiscovered = key;
    } catch (err) {
      this.logger.warn(`publishDiscoveredDevices failed: ${err.message}`);
    }
  }

  /**
   * The values of the created features. After a download (`live`), only the
   * measurements newer than the ones Gladys already has; one measured within
   * the hour is published as a live state (a scene may react to it), an older
   * one carries its measurement date. Otherwise (a connection, a device just
   * created) the current values are published again, always dated: never a
   * stale value presented as new. While /data is not read, nothing is live.
   */
  async publishStates(generation, { live, device }) {
    if (generation !== this.generation) {
      return;
    }
    const created = this.createdFeatures();
    if (device !== undefined) {
      // A device just created: its own features only.
      for (const fid of created) {
        if (!fid.startsWith(`${device}:`)) {
          created.delete(fid);
        }
      }
    }
    if (created.size === 0) {
      return;
    }
    const wall = this.now();
    const states = [];
    const marks = [];
    for (const id of this.stations) {
      const station = this.state.readings.get(id);
      if (!station) {
        continue;
      }
      const ids = idsOf(this.gladys, id);
      for (const [key, value, time] of valuesOf(station, wall)) {
        const fid = ids.feature(key);
        if (!created.has(fid)) {
          continue;
        }
        const previous = this.state.published.get(fid);
        const isNew = previous === undefined || time > previous;
        if (!isNew && (live || time < previous)) {
          continue;
        }
        const asLive = live && isNew && this.storeStatus === 'ok' && wall - time <= LIVE_WINDOW;
        states.push({
          device_feature_external_id: fid,
          ...value,
          ...(asLive ? {} : { created_at: new Date(time).toISOString() }),
        });
        marks.push([fid, time]);
      }
    }
    if (states.length === 0) {
      return;
    }
    try {
      await this.gladys.publishStates(states);
    } catch (err) {
      this.logger.warn(`Publishing the states failed: ${err.message}`);
      return;
    }
    for (const [fid, time] of marks) {
      if (!(this.state.published.get(fid) >= time)) {
        this.state.published.set(fid, time);
      }
    }
    await this.persist();
  }

  /** A device was created: its values now, dated. */
  deviceCreated(device) {
    const externalId = typeof device?.external_id === 'string' ? device.external_id : undefined;
    return this.enqueue(async (generation) => {
      await this.publishDiscovered(generation);
      await this.publishStates(generation, { live: false, device: externalId });
    });
  }

  /** "Scan": the Discovery tab again, from what was read (no download). */
  scan() {
    return this.enqueue((generation) => this.publishDiscovered(generation, { force: true }));
  }

  // --- Status ------------------------------------------------------------------------

  async setStatus(connected, message) {
    const bounded = { en: message.en.slice(0, MAX_TEXT), fr: message.fr.slice(0, MAX_TEXT) };
    const key = JSON.stringify([connected, bounded]);
    if (key === this.lastStatus) {
      return;
    }
    this.lastStatus = key;
    await this.gladys
      .setConnectionStatus(connected, bounded)
      .catch((err) => this.logger.warn(`setConnectionStatus failed: ${err.message}`));
  }

  freshStations() {
    const wall = this.now();
    return this.stations.filter(
      (id) => valuesOf(this.state.readings.get(id) ?? { sensors: new Map() }, wall).length > 0,
    );
  }

  notes() {
    const notes = [];
    if (this.config.refused.length > 0) {
      notes.push(T.refused(this.config.refused.slice(0, MAX_STATIONS)));
    }
    if (this.unresolved.length > 0) {
      notes.push(T.unresolved(this.unresolved));
    }
    if (this.dropped > 0) {
      notes.push(T.tooMany(MAX_STATIONS));
    }
    const missing = this.stations.filter((id) => this.missing.has(id));
    if (missing.length > 0) {
      notes.push(T.notInFile(missing));
    }
    const fresh = this.freshStations();
    const stale = this.stations.filter(
      (id) => !fresh.includes(id) && !this.missing.has(id) && this.state.readings.has(id),
    );
    if (stale.length > 0) {
      notes.push(T.stale(stale.length));
    }
    if (this.storeStatus === 'unreadable') {
      notes.push(T.storeUnreadable);
    }
    return notes;
  }

  join(texts) {
    return {
      en: texts.map((t) => t.en).join(' '),
      fr: texts.map((t) => t.fr).join(' '),
    };
  }

  /** The status texts and whether the integration counts as connected. */
  statusOf() {
    if (!this.hasStations()) {
      return { connected: false, texts: [...this.notes(), T.noStation] };
    }
    const mono = this.monotonic();
    const next = this.wallOf(this.dueAt(mono), mono);
    const fresh = this.freshStations().length;
    const texts = [];
    if (this.lastError) {
      texts.push(T.failed(reason(this.lastError.kind), next));
    } else if (this.lastOkAt === 0 && fresh === 0) {
      texts.push(T.notReadYet(Math.max(next, this.now())));
    }
    texts.push(T.ok({ stations: this.stations.length, interval: this.config.pollMinutes, fresh }));
    if (this.lastOkAt > 0) {
      texts.push(T.lastRead(this.lastOkAt));
    }
    texts.push(...this.notes(), ATTRIBUTION);
    // Connected: a current value, or nothing read yet and no failure. A good
    // download where every chosen station is stale or absent is not.
    const read = this.stations.some((id) => this.state.readings.has(id));
    const waiting = !this.lastError && this.lastOkAt === 0 && !read;
    return { connected: fresh > 0 || waiting, texts };
  }

  async refreshStatus(generation) {
    if (generation !== this.generation) {
      return;
    }
    const { connected, texts } = this.statusOf();
    await this.setStatus(connected, this.join(texts));
  }

  // --- The configuration screen buttons -------------------------------------------------

  line(id, lang) {
    const station = this.state.readings.get(id);
    const colon = lang === 'fr' ? ' :' : ':';
    if (!station) {
      const why = this.missing.has(id)
        ? lang === 'fr'
          ? 'absente des derniers relevés'
          : 'not in the latest readings'
        : lang === 'fr'
          ? 'pas encore lue'
          : 'not read yet';
      return `- ${id}${colon} ${why}`;
    }
    const wall = this.now();
    const parts = [];
    const value = (key, text) => {
      const sensor = station.sensors.get(key);
      if (isFresh(sensor, wall)) {
        parts.push(text(sensor.value));
      }
    };
    value(
      FEATURES.LEVEL,
      (v) => `${lang === 'fr' ? 'niveau' : 'level'} ${numberText(v, lang, 3)} m`,
    );
    value(FEATURES.LEVEL_OD, (v) => `${numberText(v, lang, 3)} m OD`);
    value(
      FEATURES.TEMPERATURE,
      (v) => `${lang === 'fr' ? 'capteur' : 'sensor'} ${numberText(v, lang, 1)} °C`,
    );
    const at = parts.length > 0 ? measuredAt(station, wall) : newestTime(station);
    if (parts.length > 0) {
      parts.push(lang === 'fr' ? `mesure du ${irishTime(at)}` : `measured ${irishTime(at)}`);
    } else if (Number.isFinite(at)) {
      parts.push(
        lang === 'fr'
          ? `dernière mesure le ${irishTime(at)}, trop ancienne : non publiée`
          : `last measured ${irishTime(at)}, too old: not published`,
      );
    } else {
      parts.push(lang === 'fr' ? 'aucune valeur utilisable' : 'no usable value');
    }
    return `- ${labelOf(station)}${colon} ${parts.join(', ')}`;
  }

  /** Run `work`, but stop waiting at `deadline` (monotonic). */
  async before(deadline, work) {
    const left = deadline - this.monotonic();
    if (left <= 0) {
      return;
    }
    let timer;
    const timeout = new Promise((resolve) => {
      timer = this.timers.setTimeout(resolve, left);
    });
    try {
      await Promise.race([work(), timeout]);
    } finally {
      this.timers.clearTimeout(timer);
    }
  }

  /** "Test": a download only if one is due; every station, the status, the attribution. */
  async testConnection() {
    await this.before(this.monotonic() + TEST_DEADLINE, () => this.tick());
    const { texts } = this.statusOf();
    const en = [this.join(texts).en];
    const fr = [this.join(texts).fr];
    if (this.stations.length > 0) {
      en.push('', 'Stations:');
      fr.push('', 'Stations :');
      for (const id of this.stations) {
        en.push(this.line(id, 'en'));
        fr.push(this.line(id, 'fr'));
      }
    }
    return { en: en.join('\n').slice(0, MAX_TEXT), fr: fr.join('\n').slice(0, MAX_TEXT) };
  }

  /**
   * "Search stations": from the station list of the last download. With no
   * list yet (no station chosen), it asks for one download, at the pace of
   * the others (never sooner than the interval after the last one).
   */
  async search(fields = {}) {
    const query = String(fields?.query ?? '')
      .trim()
      .slice(0, 80);
    if (!searchable(query)) {
      return {
        en: 'Type a few letters of a station name, a river or a town, or a station number.',
        fr: "Tapez quelques lettres d'un nom de station, d'une rivière ou d'une ville, ou un numéro de station.",
      };
    }
    if (this.state.list.stations.length === 0) {
      this.listWanted = true;
      await this.before(this.monotonic() + TEST_DEADLINE, () => this.tick());
    }
    const list = this.state.list.stations;
    if (list.length === 0) {
      const mono = this.monotonic();
      const next = Math.max(this.wallOf(this.dueAt(mono), mono), this.now());
      return {
        en: `The station list comes with the readings file: next download at ${irishTime(next)}.`,
        fr: `La liste des stations vient avec le fichier des relevés : prochain téléchargement à ${irishTime(next)}.`,
      };
    }
    const matches = searchStations(list, query);
    if (matches.length === 0) {
      return {
        en: `No station matches "${query}".`,
        fr: `Aucune station ne correspond à « ${query} ».`,
      };
    }
    const shown = matches.slice(0, 15);
    const more = matches.length - shown.length;
    const lines = (lang) => [
      ...shown.map((s) => `- ${s.id}: ${s.name || '?'}`),
      ...(more > 0 ? [lang === 'fr' ? `… et ${more} de plus.` : `… and ${more} more.`] : []),
    ];
    return {
      en: [`Copy the number into "Stations":`, ...lines('en')].join('\n'),
      fr: ['Copiez le numéro dans « Stations » :', ...lines('fr')].join('\n'),
    };
  }
}
