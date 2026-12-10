# retroplug-packs

The index of RetroPlug's downloadable packs. RetroPlug fetches `index.json` and its signature
`index.json.sig`, verifies the signature with a public key it carries, and installs from the archives the index names.

Served from GitHub Pages: <https://tommitytom.github.io/retroplug-packs/index.json> (and `.sig` beside it).

## The entry format (schema 1)

One file per pack, `packs/<id>.json`; the id is the file name. An id is 1 to 64 characters of `[a-z0-9-]`, starting
with a letter. A version is `MAJOR.MINOR.PATCH` (at most nine digits a part, no leading zero, no prerelease).

```json
{
  "id": "tsfix", "name": "TS fixture", "description": "A pack of TypeScript only", "license": "MIT",
  "source": "https://github.com/owner/repo",
  "versions": [
    { "version": "1.0.0", "apiLevel": 4,
      "archives": {
        "linux-x64":       { "url": "https://github.com/owner/repo/releases/download/v1.0.0/tsfix-1.0.0.rppack",
                             "sha256": "<64 lowercase hex>", "size": 1234 },
        "linux-arm64":     { "url": "<the same URL>", "sha256": "<the same>", "size": 1234 },
        "macos-universal": { "url": "<the same URL>", "sha256": "<the same>", "size": 1234 },
        "windows-x64":     { "url": "<the same URL>", "sha256": "<the same>", "size": 1234 }
      } }
  ]
}
```

The platforms are `linux-x64`, `linux-arm64`, `macos-universal` and `windows-x64`. A native pack lists one archive
per platform it has a library for (`native/<platform>/<halves.native><.so|.dylib|.dll>` in the archive). A TS-only
pack carries no library, so, as above, it lists the same archive under all four platforms.

### Provides, requires and ROM rules

A version may also carry four optional fields, each equal to the same member of the archive's `pack.json` (absent
means empty), so a client can plan an install without downloading the archive:

Inside `provides` and `requires` every member is optional too (absent reads as empty); an id appears at most once in
a list, and an unknown key is refused.

- `provides`: `{ "platforms": [...] }`, the platform ids the pack supplies (1 to 32 characters of `a-z0-9-`, a letter
  first).
- `requires`: `{ "platforms": [...], "packs": [...] }`, the platforms and the pack ids it needs.
- `romRules`: the rules saying which ROM files are the pack's (at most 32; the grammar is RetroPlug's
  `packages/retroplug/src/packs/resolve/romRules.ts`, copied in `tools/lib/romRules.mjs`). A rule with a `platform`
  must name one of the version's own `provides.platforms`.
- `roms`: `[{ "name": "...", "license": "..." }]`, at most 32, the ROMs the pack carries, so a client can show their
  licences before anything downloads. Equal to the archive's `pack.json` `roms` (a list of `{ file, name, license,
  licenseFile }`) projected to `name` and `license`; `tools/fields.mjs` prints it. The grammar is RetroPlug's
  `packages/retroplug/src/packs/packRoms.ts`, copied in `tools/lib/packRoms.mjs`.

The check also refuses an archive whose `pack.json` has a malformed `romRules` or `roms` (never read as empty). For
`roms` it also refuses a listed file the archive does not hold, an empty one or one over 4 MiB (4194304 bytes), and a
licence file it does not hold. It refuses a new version whose four fields differ from its archive's `pack.json`
(`provides.platforms`, `requires.platforms`, `requires.packs`, `romRules` and `roms`, exact, order kept).
Produce them with `node tools/fields.mjs <archive.rppack>`, which prints the non-empty ones as JSON to paste into the version:

```json
{ "version": "1.0.0", "apiLevel": 4,
  "provides": { "platforms": ["nes"] },
  "requires": { "platforms": [], "packs": ["other-pack"] },
  "romRules": [{ "platform": "nes", "extensions": [".nes"], "bytes": [{ "at": 0, "hex": "4e45531a" }] }],
  "roms": [{ "name": "My cart", "license": "MIT" }],
  "archives": { "linux-x64": { "url": "<the release asset URL>", "sha256": "<64 lowercase hex>", "size": 1234 } } }
```

## Adding a pack or a version

Open a pull request that adds `packs/<id>.json` or a new entry in its `versions`. `check.yml` downloads each new
archive and checks its size and SHA-256, that its `pack.json` names the entry's `id`, `version` and `apiLevel`, and
that it carries the library for each platform it is listed under. Each URL must be exactly
`<source>/releases/download/<tag>/<asset>` (no dot segments, escapes, query or fragment; the release tag must not contain `/`), and an entry holds no keys
beyond the format's. `size` is at most 256 MiB. Run the same checks locally with
`node tools/check.mjs <base-packs-dir> <packs-dir>`.

A pull request that touches `tools/`, `testlib/`, `package.json` or `.github/` is a code review, not an entry review:
the check runs the pull request's own check code.

A published version never changes or goes away: a fix ships as a new version. A pack's `source` never changes once a
version is published.

## Publishing

A merge to `main` runs `publish.yml`: it builds `index.json` (`{ "schema": 1, "sequence": n, "packs": [...] }`, packs
sorted by id), signs its exact bytes with the Ed25519 key in the `INDEX_SIGNING_KEY` secret into `index.json.sig`
(base64 of the 64-byte signature), and deploys both to Pages.

Only the tip of `main` publishes (the workflow refuses a re-run of an older run). Set the `github-pages` environment's
deployment branch rule to `main` only, and keep `INDEX_SIGNING_KEY` an environment secret of `github-pages`, not a
repository secret. The very first publish has no live index to read: set the repository variable `FIRST_PUBLISH` to
`true` for it (it passes `--first`), then delete the variable; with it unset, an unreadable live index fails the build.

The sequence is `max(live sequence + 1, the UTC time in seconds)`, read from the live index at build time, and the
build refuses to go backwards. Clients refuse an index whose sequence is below the one they last verified.

## Tools (Node 20+, no dependencies)

- `node tools/keygen.mjs <file>`: a new keypair; the private key (base64 PKCS#8) goes to `<file>` with mode 0600, and
  only `public <base64>` is printed. That value is a RetroPlug index key.
- `node tools/build-index.mjs --out <dir> [--live <url-or-file>] [--first]`
- `node tools/sign-index.mjs <dir>/index.json`, with `INDEX_SIGNING_KEY` in the environment (read it with `read -rs
  INDEX_SIGNING_KEY; export INDEX_SIGNING_KEY`, not on a command line)
- `node tools/check.mjs <base-dir> <head-dir>`
- `node tools/fields.mjs <archive.rppack>`: the `provides`, `requires` and `romRules` of an archive's `pack.json`, as
  JSON for a version.
- `npm test`

## History

The first publish was an empty index. Mesen 0.1.0 was added by pull request #1.
