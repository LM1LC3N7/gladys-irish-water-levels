# Changelog

All notable changes to this integration are documented in this file. The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project
uses [semantic versioning](https://semver.org/).

Describe each change under `## [Unreleased]` as you make it. The Release
workflow moves that section under the version it ships, and the section becomes
the notes of the version's GitHub Release.

## [Unreleased]

## [0.1.1] - 2026-12-20

### Added

- First version: water level, level above Ordnance Datum and sensor
  temperature of the chosen Irish stations (waterlevel.ie, OPW open data, CC
  BY 4.0), one download every 15 minutes at least, stations 00001 to 41000
  only; "Test the stations" and "Search stations" buttons.

### Fixed

- "Search stations" with no station chosen downloads the station list once,
  at the usual pace, and gives the real time of that download.
- A restart (or a stop before Gladys answered) no longer empties the readings
  kept in `/data`.
- Values older than 2 hours (was 3) are not published; a download where no
  chosen station has a current value is not shown as connected.
- "Measured at" and the test button use the time of the current values, never
  that of a stale level.
- A station added after a download gets its values at once, without a new
  download; station numbers may be separated by spaces.
- The full disclaimer of waterlevel.ie is linked; the OPW marks are said to be
  those of their holder; a real 0.0 °C reading is documented as hidden too.

[Unreleased]: https://github.com/LM1LC3N7/gladys-irish-water-levels/compare/v0.1.1...HEAD
[0.1.1]: https://github.com/LM1LC3N7/gladys-irish-water-levels/releases/tag/v0.1.1
