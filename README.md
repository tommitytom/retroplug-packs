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

The pull request also runs packs-ci (below), which builds the pack's `source` against a RetroPlug SDK: its repo keeps
what packs-ci needs.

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

## packs-ci: every entry built against a RetroPlug SDK

RetroPlug's own CI builds no real pack. `.github/workflows/packs-ci.yml` proves that the packs this index lists still
build and pass their own tests against a RetroPlug SDK, and that the live index installs and runs. It runs daily
(04:23 UTC), by hand (`workflow_dispatch`), on a pull request that touches `packs/` or packs-ci's own files, and on a
push that changes packs-ci's own files.

- **The SDK** is the `retroplug-sdk-<platform>` artifacts of a green `build.yml` run of tommitytom/RetroPlug (kept 90
  days). By hand, `retroplug_commit` names the commit; otherwise it is the newest green run on `retroplug_branch`
  (default `feature/modularize`, RetroPlug's active line) whose artifacts have not expired. A pull_request run of
  `build.yml` builds a merge commit, not the commit itself, so only push and workflow_dispatch runs count: to test a
  RetroPlug branch, dispatch its `build.yml` first.
- **The plan** (`node tools/packs-ci.mjs plan`) orders the entries from their newest version's `provides` and
  `requires`: an entry needs each other entry whose newest version provides a platform it requires, and each pack it
  requires by id. A platform no entry provides is RetroPlug's own and needs nothing. An entry that needs nothing is
  level 0, any other one above the highest it needs; packs-ci has jobs for levels 0 and 1, and the plan refuses a
  cycle or a third level.
- **Each entry** (`packs-ci-entry.yml`, on linux-x64, the target the goldens are exact on) is its `source` at its
  default branch, or at the ref the `source_refs` input names (`<id>=<ref>` items, for a run by hand against, say, a
  cart branch re-recorded for a RetroPlug change). Its `tools/fetch-sdk.sh <dir> linux-x64` runs with
  `RETROPLUG_SDK_ARCHIVE` set, then `tools/ci.sh <sdk dir> <build dir>` with `RP_PARITY_REQUIRE_TARGET`,
  `RP_RENDER_GOLDEN_REQUIRE_TARGET` and `RP_KIT_GOLDEN_REQUIRE_TARGET` all `1`. Each pack it needs (directly or
  through another) is the one the level before built in the same run, unpacked as a version folder named by
  `RETROPLUG_<ID>_PACK` (`<ID>` is the id in upper case, `-` as `_`): smsggdj and risa get `RETROPLUG_MESEN_PACK`.
- **The live index** (the `live` job, on all four platforms, never on a pull request) is what a user does, with the
  chosen run's CLI, fresh pack roots and the built-in index and key: `pack for-rom`, `pack install <cart> --yes`,
  then Mesen's `app-play-nes` test and each cart's `roles` test on the installed packs. Each repo is checked out at
  the release tag of the version a client at the SDK's API level installs (`node tools/packs-ci.mjs live`), so an API
  level no published Mesen matches fails it until Mesen republishes.

### What a pack repo keeps for packs-ci

- `pack.json`'s `id` equal to the entry's.
- `tools/fetch-sdk.sh <out dir> <platform>`, which unpacks `RETROPLUG_SDK_ARCHIVE` when it is set.
- `tools/ci.sh <sdk dir> <build dir>`, which builds and tests the pack and leaves
  `<build dir>/packs/<id>-<version>.rppack`.
- For each pack it needs, `RETROPLUG_<ID>_PACK` read as that pack's version folder, in place of a released one.

### The token

Reading RetroPlug's artifacts takes a token: the run's own, or `RETROPLUG_SDK_TOKEN` (a read-only token for
tommitytom/RetroPlug) when the repository sets one, as the pack repos' CI does. It is set on the download steps alone,
so no pack's own scripts see it, and it is never printed.

## Tools (Node 20+, no dependencies)

- `node tools/keygen.mjs <file>`: a new keypair; the private key (base64 PKCS#8) goes to `<file>` with mode 0600, and
  only `public <base64>` is printed. That value is a RetroPlug index key.
- `node tools/build-index.mjs --out <dir> [--live <url-or-file>] [--first]`
- `node tools/sign-index.mjs <dir>/index.json`, with `INDEX_SIGNING_KEY` in the environment (read it with `read -rs
  INDEX_SIGNING_KEY; export INDEX_SIGNING_KEY`, not on a command line)
- `node tools/check.mjs <base-dir> <head-dir>`
- `node tools/fields.mjs <archive.rppack>`: the `provides`, `requires` and `romRules` of an archive's `pack.json`, as
  JSON for a version.
- `node tools/packs-ci.mjs plan --packs <dir> [--refs "<id>=<ref> ..."]`: packs-ci's levels, as GITHUB_OUTPUT lines.
- `node tools/packs-ci.mjs live --index <index.json> --api-level <n> --platform <platform> <id>...`: the version,
  release tag and repository of each pack a client at that API level installs, as GITHUB_ENV lines.
- `npm test`
