# gladys-irish-water-levels

Unofficial [Gladys Assistant](https://gladysassistant.com) external integration:
the water level, the level above Ordnance Datum and the sensor temperature of
the Irish hydrometric stations you choose, from the open data of
[waterlevel.ie](https://waterlevel.ie/).

**Not a flood warning system**: follow the official warnings. Not affiliated
with nor endorsed by the Office of Public Works (OPW). Never tested by a real
Gladys installation yet.

- User guide: [English](docs/en.md), [français](docs/fr.md).
- One download of the latest readings file (about 750 KB) per interval, 15
  minutes at least, as the [API page](https://waterlevel.ie/page/api/) of
  waterlevel.ie asks; stations 00001 to 41000 only (the others may not be
  republished without the permission of the OPW).
- No account, no key, no logo.

## Attribution

Contains Irish Public Sector Information licensed under a Creative Commons Attribution 4.0 International (CC BY 4.0) licence (source http://waterlevel.ie - provided by the Office of Public Works.)

The data is provisional and unchecked: read the [disclaimer of waterlevel.ie](https://waterlevel.ie/disclaimer/), and
pass it on with the data. The name and logo of the OPW are marks of their
holder; this unofficial integration is neither affiliated with nor endorsed by
the OPW.

As a courtesy, the OPW asks automated users to tell it of their access, with
the IP address and URL of their server: waterlevel@opw.ie. Each Gladys
downloads the file itself; the integration sends nothing on your behalf (see
the guide).

## Development

```bash
npm install
npm test                    # node --test, against the SDK's fake Gladys
npm run lint && npm run format:check
npm run cover               # regenerates cover.png (no logo)
node scripts/mutants.mjs    # mutation check of the guards (not in the CI)
```

Architecture, rules and decisions: [CLAUDE.md](CLAUDE.md), [TODO.md](TODO.md).
Licence: Apache-2.0 ([LICENSE](LICENSE), [notices](THIRD_PARTY_NOTICES.md)).
