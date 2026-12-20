# TODO

## Before announcing

- [ ] Run it in a real Gladys 5.3+: the devices of the Discovery tab, their
      values, the status, both buttons. Never done yet (milestone 1 ran in the
      sandbox only, against the real waterlevel.ie).
- [ ] Check the CI (Docker build, Node 22 and 24), then the store validator
      once the image is published.
- [ ] Turn on "Private vulnerability reporting" (SECURITY.md points there).
- [ ] Add the `gladys-assistant-integration` topic to publish in the store.

## To confirm

- [ ] `err_code` of the file: 99 on every one of the 2 049 features read on
      2026-12-20, undocumented. Not used; if the OPW documents it as a quality
      flag, drop the flagged values.
- [ ] A temperature of exactly 0.000 is taken as "no probe" (5 stations on
      2026-12-20, among them one stuck since 2019, while the others read 7 to
      10 °C). A real 0 °C at a sensor in a frost would be lost too.
- [ ] The backup level (`0011`) is not read: since 2025-11-18 waterlevel.ie
      shows the backup value under `0001` after the main sensor anyway.
- [ ] Battery voltage (`0003`) is not read (equipment, not water).
- [ ] Scene triggers of their own ("level above"): not in milestone 1; the
      device triggers of Gladys work on the level features.

## Decisions

- Version 0.1.0 set by hand (package.json, lock, manifest, `docker_image`); the
  User-Agent reads it from package.json.
- Source: the pre-generated `/geojson/latest/` file, the one the API page asks
  automated users to read; one download per interval for every station
  (never one call per station), 15 minutes at least, as the page asks ("Please
  do not take a bulk upload more frequently than once every 15 minutes").
- Stations 00001 to 41000 only (API page): the others are dropped while the
  file is parsed, refused in the configuration and listed in the status, never
  published nor offered by the search.
- Courtesy request of the OPW (e-mail with the IP address and URL of the
  server): a courtesy, not a condition. Decided with Louis (lot 32, default of
  question 4): we send no e-mail; the docs and README quote the request and
  the address for users who wish to write.
- No logo: the OPW logo is a mark of the Irish State (the harp), no right is
  granted by the CC BY licence nor by waterlevel.ie. Generic cover; the mark
  notice is in README, docs/en.md, docs/fr.md and THIRD_PARTY_NOTICES.md. No
  "OPW" in the store name, the device or feature names (a test forbids it);
  the OPW appears only in the attribution and the notice.
- Attribution: the exact text suggested by waterlevel.ie, plus a reference to
  its disclaimer, in the manifest intro, the status, the test button, the
  README, both docs and the notices.
- Publication: a new measurement less than an hour old is a live state (a
  scene may react); anything else (device created, reconnection, late
  measurement, /data not read) is dated with `created_at`. The measurement
  instant of each published value is kept in /data: never twice as new.
- Values older than 3 hours are not published; the status counts the stations
  without a current value.
- No `poll_frequency`: the integration paces itself (`should_poll: false`).
- `keywords`: none. `countries`: `["IE"]` (Gladys >= 5.3.0). Category
  `environment`.
- The test button and the search never download sooner than the interval:
  they show what the last download gave.
