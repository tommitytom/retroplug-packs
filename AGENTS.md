# Agent guide

- The signing key (`INDEX_SIGNING_KEY`, and any file `keygen` writes) is a secret: never echo, log, print or commit
  it. The tools print the public half only, and the tests assert that.
- Node built-ins only, no npm dependencies, and no Python in any form. The floor is Node 20.
- Commits carry no `Co-Authored-By` trailer and no attribution of any kind.
- The entry format is also read by RetroPlug's `packages/retroplug/src/packs/index/indexFormat.ts` (and its id and
  version grammar by `packVersion.ts`, mirroring native's `isPackId` and `isPackVersion`). A format change lands in
  both repos together.
- The ROM rule grammar (`tools/lib/romRules.mjs`) is also RetroPlug's
  `packages/retroplug/src/packs/resolve/romRules.ts`, held to one case file in both repos
  (`test/fixtures/rom-rules-cases.json` here, `tools/fixtures/rom-rules/cases.json` there, byte copies). Change them
  together. So is the pack ROMs grammar (`tools/lib/packRoms.mjs`, RetroPlug's
  `packages/retroplug/src/packs/packRoms.ts`): `test/fixtures/pack-roms-cases.json` here,
  `tools/fixtures/pack-roms/cases.json` there.
- A published version and a pack's `source` never change; the checks enforce it.
- No em dash characters; wrap comments and docs at 120 columns.
- Tests run with `npm test` (`node --test`, no path argument). Fixtures are built by the tests; no binaries are
  committed.
- A pull request touching `tools/`, `testlib/`, `package.json` or `.github/` is a code review: the check runs its own
  code. `INDEX_SIGNING_KEY` is an environment secret of `github-pages`, not a repository secret.
- packs-ci (`.github/workflows/packs-ci.yml`, `packs-ci-entry.yml`, `tools/packs-ci.mjs`) builds every entry's
  `source` against a RetroPlug SDK. Its order and hand-off come from the entries' `provides` and `requires`, never a
  list of ids, and the live job's versions from the live index, never pinned tags. README's packs-ci section says what
  a pack repo keeps for it.
- The token packs-ci reads RetroPlug's artifacts with (`RETROPLUG_SDK_TOKEN`, else the run's own) is set on its
  download steps alone, never job-wide (a pack's own scripts run without it), and is never echoed.
- `feature/modularize` is packs-ci's default RetroPlug branch (the input's default and its fallback, both in
  `packs-ci.yml`) until RetroPlug's active line is `main` again.
