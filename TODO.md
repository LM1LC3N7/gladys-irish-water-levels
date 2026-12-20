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
      10 °C). A real 0 °C at a sensor in a frost is lost too: kept so (review
      r1), and said in both docs.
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
- Values older than 2 hours are not published (review r1, M1: the 2 hours
  of the rules, which the OPW map also uses for "late readings"; 3 hours
  before); the status counts the stations without a current value. A good
  download where no chosen station has a current value (all stale or absent)
  is not "connected" (M3); before any download, with no failure, it is.
- No `poll_frequency`: the integration paces itself (`should_poll: false`).
- `keywords`: none. `countries`: `["IE"]` (Gladys >= 5.3.0). Category
  `environment`.
- The test button and the search never download sooner than the interval:
  they show what the last download gave. With no station chosen and no
  station list known, the search asks for one download (review r1, I1): the
  same pacing (interval after the last download, kept in /data; pauses), in
  memory only (a restart does not ask again; the list itself is in /data),
  and its answer gives the real time of the next download, which the ticks
  then keep.
- /data keeps every reading it holds until start() gave the configuration
  (review r1, I2): init() and a stop before Gladys answered never prune it;
  pruned to the chosen stations once they are known.
- "Measured at" and the test button take the time of the current values only
  (the level's if current, else the OD level's, else the newest current
  one): never the time of a stale level next to a current temperature
  (review r1, M2).
- The stations of the last good file stay in memory (not in /data, about 470
  stations): a station added to the configuration gets its values at once,
  dated, without a download (review r1, M4).
- Station numbers separated by spaces ("25017 07012") are split when the
  entry holds numbers only; a name with a number ("Ballina 2") stays a name
  (review r1, M5).
- Marks: neither /page/api/, /disclaimer/ nor the home page of waterlevel.ie
  (read 2026-12-20) names the holder of the OPW name and logo (the home page
  only shows the image "OPW_Mark_Std_Colour.png", alt "Office of Public Works
  logo"): the docs say "marks of their holder" (review r1, M6). The full
  disclaimer (https://waterlevel.ie/disclaimer/, with its condition on
  passing the data on) is linked from the docs, the notices, the manifest
  links, the status and the test button.

## Next patch

Next patch: interval max 90 min or freshness max(2 h, interval + 30 min) (r2 N1); tests for the two surviving r2 mutants (N2).
