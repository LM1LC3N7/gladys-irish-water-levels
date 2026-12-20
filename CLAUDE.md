# CLAUDE.md

Project rules for coding assistants and human contributors.

## What this is

A Gladys Assistant **external integration** (Node 22+, ESM, no build step, own
sandboxed container) built on
[`@gladysassistant/integration-sdk`](https://github.com/GladysAssistant/integration-sdk-js),
its only runtime dependency. It reads the latest readings file of
waterlevel.ie (OPW open data, CC BY 4.0) and publishes the water level, the
level above Ordnance Datum and the sensor temperature of the chosen stations.

## Commands

```bash
npm install
npm test                       # node --test, the built-in runner
npm run lint && npm run format:check
node scripts/mutants.mjs       # mutation check of the guards (one at a time)
npm run cover                  # cover.png, generated, no logo
```

## Architecture

```
index.js            SDK wiring only
src/app.js          pacing, /data, publication, status, buttons (WaterApp)
src/http.js         the one download, bounded, with its errors (SourceError)
src/model.js        file -> readings, devices, features, Irish time
src/store.js        /data: FileStore (async, never trusted), loadState/saveState
src/config.js       configuration normalization (mirrors the manifest defaults)
src/i18n.js         status and answers, English and French, attribution
src/constants.js    URLs, bounds, pacing, feature keys (forever)
test/kit/           copy of gladys-testkit pieces (fake HTTP server, clocks)
```

## Rules

- **Never download more often than every 15 minutes**, whatever happens
  (restart, reconnection, configuration, buttons): monotonic clock for the
  pacing, the attempt written to /data before the download.
- **Stations 00001 to 41000 only**; never publish or list another one.
- **Attribution** (exact waterlevel.ie text + disclaimer reference) wherever
  the data is shown; no OPW nor State mark in a displayed name, no logo.
- An unknown, stale or unreadable value stays unknown: never 0, never "no
  data" on an error. Live states only for new measurements of the hour.
- External ids and feature keys are forever (`station:<5 digits>`).
- Versions belong to the Release workflow; never write one in `src/` or a test.
- Every user-visible change adds a line under `## [Unreleased]` in CHANGELOG.md.
- Texts bilingual (en/fr), docs/en.md and docs/fr.md kept in sync with the code.
