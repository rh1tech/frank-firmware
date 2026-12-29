# Listing your firmware

You do this once. After that, every release you publish on GitHub appears in
the catalogue by itself.

## 1. Describe it: `frank/` in your repository

```
frank/firmware.json
frank/screens/1.png …     PNG or JPEG, up to 12, 3 MB each; the first is the thumbnail
frank/cover.png           for the frank-kickstart launcher, about 200x300 (transparency is fine)
```

```json
{
  "$schema": "https://raw.githubusercontent.com/rh1tech/frank-firmware/main/schema/firmware.schema.json",
  "schema": 1,
  "slug": "my-emulator",
  "name": "My Emulator",
  "category": "computer",
  "authors": ["Your Name"],
  "psram": "optional",
  "audio": ["I2S", "PWM"],
  "text": {
    "en": {
      "excerpt": "One line for the list.",
      "summary": "A paragraph or two.",
      "highlights": ["What it can do"]
    }
  },
  "screenshots": ["screens/1.png"],
  "entries": [
    {
      "id": "my-emulator",
      "title": "My Emulator",
      "description": "About 130 characters fit on the launcher's screen.",
      "controls": "F1: menu. About 90 characters.",
      "cover": "cover.png"
    }
  ]
}
```

- `category`: `console`, `computer`, `game` or `os`. Only English is required;
  `ru`, `uk`, `be` and `de` can stand beside `en`.
- `entries` is what the launcher lists: one, or one per machine or edition if
  your releases have a separate UF2 for each.
- `launcher` in an entry: `false` if your firmware writes flash at `0x10FBF000`
  or above, where frank-kickstart lives; `{ "since": "1.10" }` if it did before
  that version.

## 2. Name your release files

```
<board>_<name>_[video]_[clock]_<version>.uf2      m2_my-emulator_hdmi_504_1_02.uf2
```

The order is free. Boards are the frank-sdk codes in [boards.json](boards.json):
`m1`, `m2`, `z0`, `na`, `nb`, `fz`, `fn`, `op`, `af`, `ol`, `pb` and so on
(`m2p2` is the same as `m2`; `m2p1` is an RP2040 build). Video: `hdmi`, `dvi`,
`vga`, `composite`. The version is the release's tag.

If your names are different, describe them; every rule that matches applies:

```json
"files": [
  { "match": "*-universal-*", "boards": ["M1", "M2", "Z0"] },
  { "match": "{board}-emu-deluxe-*.uf2", "entry": "my-emulator-deluxe" },
  { "match": "*-debug*", "skip": true }
]
```

## 3. Add the check

Copy [template/.github/workflows/frank-catalog.yml](template/.github/workflows/frank-catalog.yml)
to `.github/workflows/`. It needs no secrets. On every release it tells you
whether the hub will take it, and which file each board gets. To see that
before you publish, with this repository cloned:

```sh
node bin/check.js ../my-emulator/frank --repo you/my-emulator --uf2 ../my-emulator/release/*.uf2
```

## 4. Register, once

Send a pull request that adds `catalog/my-emulator/entry.json`:

```json
{ "repo": "you/my-emulator", "repoId": 123456789 }
```

`gh api repos/you/my-emulator --jq .id` prints the id. The folder name must be
the manifest's `slug`.

## After that

Publish releases as usual (pre-releases are not listed). If a new version does
not show up in 15 minutes, [status.json](https://data.frank2350.com/v2/status.json)
says why; the previous version stays listed meanwhile. Text and picture changes
are taken from your default branch, without a release.

If your repository keeps its screenshots in a folder of its own, ask for
`"screenshots": ["screenshots/game.png", "screenshots/*"]` in your `entry.json`:
the catalogue then follows that folder.

Your firmware stays yours: the catalogue only links to the files on your
GitHub releases.
