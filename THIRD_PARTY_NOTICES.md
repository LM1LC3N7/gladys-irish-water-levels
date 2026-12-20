# Third-party notices

This integration is licensed under the Apache License 2.0 (see `LICENSE`). It
ports no third-party code: it reads public open data, credited below.

## waterlevel.ie (Office of Public Works, Ireland)

The water levels and sensor temperatures come from the latest readings file
of [waterlevel.ie](https://waterlevel.ie/) (`/geojson/latest/`), read as its
[API page](https://waterlevel.ie/page/api/) describes (checked on 2026-12-20):
at most one full download every 15 minutes, stations 00001 to 41000 only.

Contains Irish Public Sector Information licensed under a Creative Commons Attribution 4.0 International (CC BY 4.0) licence (source http://waterlevel.ie - provided by the Office of Public Works.)

Licence: [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Changes
made: the values of the chosen stations are kept (level `0001`, level above
Ordnance Datum `OD`, sensor temperature `0002`), checked against plausible
ranges, a temperature of exactly 0.000 treated as unknown, values older than
2 hours not shown.

Disclaimer of waterlevel.ie (summary; full text: https://waterlevel.ie/disclaimer/): the
data is provisional, unchecked and not validated; it may be inaccurate or
delayed; the OPW does not guarantee its continuity and is not responsible for
any loss or damage arising from its use.

The name and logo of the OPW are marks of their holder (waterlevel.ie names
no holder for them). This unofficial
integration is neither affiliated with nor endorsed by the OPW, and uses no
logo of the OPW nor of the Irish State (no permission is granted for them).

## gladys-testkit (tests only, not in the image)

`test/kit/` holds files copied from gladys-testkit (fake HTTP server, clocks),
Apache License 2.0.
