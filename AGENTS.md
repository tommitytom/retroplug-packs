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
