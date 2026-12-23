# frank-firmware

The FRANK firmware hub: which firmware there is for the RP2350 boards of the
FRANK family, what it is, what it looks like, and which release file fits
which board. Official page: **[frank.rh1.tech](https://frank.rh1.tech/)**.

A firmware's texts and pictures live in its own repository, in `frank/`. Its
files stay in its GitHub releases: **the hub links to them and never hosts or
republishes a UF2**. Publish a release and the catalogue has it within 15
minutes.

**To list your firmware, see [CONTRIBUTING.md](CONTRIBUTING.md).**

## The catalogue

| URL | What |
|---|---|
| `https://data.frank2350.com/v2/catalog.json` | Every firmware: texts, pictures, and its release's files with board, video, clock, chip, flash range, SHA-256 and GitHub address |
| `https://data.frank2350.com/v2/status.json` | Every firmware's last check: version, warnings, and why a release was refused |
| `https://data.frank2350.com/v1/catalog.json` | The first format, rh1tech firmware only, for older FRANK Boot copies |

In v2, `firmware.<slug>.entries[]` has two maps from board to file name:
`defaults` (the file to flash when nobody chooses) and `launcher` (the file for
frank-kickstart: HDMI, and clear of the launcher's flash).

Used by FRANK Boot, frank-kickstart's releases, frank.rh1.tech and rh1.tech.

## This repository

| Path | What |
|---|---|
| `catalog/<slug>/entry.json` | A registered repository |
| `catalog/<slug>/firmware.json`, pictures | Its manifest, kept here **until the repository has its own `frank/`, which then wins** |
| `catalog/<slug>/i18n.json` | Translations the repository does not have: `{ "ru": { "excerpt": "", "summary": "" } }` |
| `hub.json` | Category names, the order of the list |
| `boards.json` | The boards, made from frank-sdk by `bin/boards.js` |
| `schema/` | The two JSON formats |
| `lib/`, `bin/` | The builder and the checker (Node 20+, no dependencies) |
| `action.yml`, `template/` | The check a firmware repository runs |
| `server/` | data.frank2350.com: cron script, vhost, `install.sh` |
| `data.ts`, `images/` | The old format, until the websites read the catalogue |

```sh
npm test
node bin/check.js --entry frank-nes         # one entry, as the hub sees it
node bin/build.js /tmp/hub/work /tmp/hub/public   # everything (GITHUB_TOKEN set)
```

## How a build works

For each entry the hub reads the manifest and the latest release from the
GitHub API. A UF2 it has not seen is downloaded once to read its chip and
flash range and to check its SHA-256; only those values are kept. When
anything is wrong, the last good version stays in the catalogue and the reason
goes to `status.json`. Nothing from a repository is ever run.

`entry.json` can also hold `pin` (stay on a tag), `hidden` (not built),
`unlisted` (built, only in `status.json`), `tagPattern` (a repository with a
tag series per firmware) and `release` (files kept by hand, for a repository
without usable releases).

## License

MIT.
