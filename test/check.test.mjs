import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { download } from "../tools/lib/archive.mjs";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { join } from "node:path";
import { check } from "../tools/check.mjs";
import { ROOT, describeFile, goodEntry, makeArchive, scratch, serve, writeEntry } from "../testlib/helpers.mjs";

const PLATFORMS = ["linux-x64", "linux-arm64", "macos-universal", "windows-x64"];
const manifest = (over = {}) => ({ id: "tsfix", version: "1.0.0", apiLevel: 4, ...over });

// A TS-only entry whose one archive is served under every platform; `fix` overrides the described values.
async function setup(t, { archiveManifest = manifest(), files = [], platforms = PLATFORMS, fix = {}, chunked = false } = {}) {
  const dir = scratch(t);
  const file = makeArchive(dir, "a", archiveManifest, files);
  const info = describeFile(file);
  const bytes = readFileSync(file);
  const srv = await serve({ "/a.rppack": chunked ? { chunked: bytes } : bytes });
  t.after(() => srv.close());
  const entry = goodEntry();
  entry.versions[0].archives = {};
  for (const p of platforms) entry.versions[0].archives[p] = { url: srv.url("/a.rppack"), ...info, ...fix };
  return { srv, entry };
}

function run(t, base, head, opts = {}) {
  const dir = scratch(t);
  if (base) for (const e of base) writeEntry(join(dir, "base"), e);
  for (const e of head) writeEntry(join(dir, "head"), e);
  return check(join(dir, "base"), join(dir, "head"), { allowLocal: true, ...opts });
}

test("a new version with a right archive passes, and a missing base folder checks every entry as new", async (t) => {
  const { entry } = await setup(t);
  assert.deepEqual(await run(t, null, [entry]), []);
});

test("a chunked response with no content-length passes within the cap and fails past it", async (t) => {
  const { entry } = await setup(t, { chunked: true });
  assert.deepEqual(await run(t, null, [entry]), []);
  const errs = await run(t, null, [entry], { maxBytes: 20 });
  assert.ok(errs.some((e) => /larger than the 20 byte cap/.test(e)), errs.join("\n"));
});

test("a hash mismatch fails", async (t) => {
  const { entry } = await setup(t, { fix: { sha256: "b".repeat(64) } });
  const errs = await run(t, null, [entry]);
  assert.ok(errs.some((e) => /sha256 is [0-9a-f]{64}, the entry says b{64}/.test(e)), errs.join("\n"));
});

test("a size mismatch fails, whichever way it is wrong", async (t) => {
  const real = describeFile(makeArchive(scratch(t), "probe", manifest())).size;
  const big = await setup(t, { fix: { size: real + 50 } });
  let errs = await run(t, null, [big.entry]);
  assert.ok(errs.some((e) => new RegExp(`size is ${real}, the entry says ${real + 50}`).test(e)), errs.join("\n"));
  const small = await setup(t, { fix: { size: 7 } });
  errs = await run(t, null, [small.entry]);
  assert.ok(errs.some((e) => /larger than the 8 byte cap/.test(e)), errs.join("\n"));
});

test("a pack.json naming another id fails", async (t) => {
  const { entry } = await setup(t, { archiveManifest: manifest({ id: "other" }) });
  const errs = await run(t, null, [entry]);
  assert.ok(errs.some((e) => /pack\.json names id "other", not tsfix/.test(e)), errs.join("\n"));
});

test("pack.json naming another version or apiLevel fails", async (t) => {
  const { entry } = await setup(t, { archiveManifest: manifest({ version: "1.0.1", apiLevel: 3 }) });
  const errs = await run(t, null, [entry]);
  assert.ok(errs.some((e) => /names version "1\.0\.1", not 1\.0\.0/.test(e)));
  assert.ok(errs.some((e) => /names apiLevel 3, not 4/.test(e)));
});

test("a native archive lacking its platform's library fails; having it passes", async (t) => {
  const native = manifest({ halves: { native: "rp-tsfix" } });
  const bad = await setup(t, { archiveManifest: native, platforms: ["linux-x64"], files: ["native/linux-arm64/rp-tsfix.so"] });
  const errs = await run(t, null, [bad.entry]);
  assert.ok(errs.some((e) => /no native library for linux-x64 \(native\/linux-x64\/rp-tsfix\.so\)/.test(e)), errs.join("\n"));
  const good = await setup(t, { archiveManifest: native, platforms: ["linux-x64"], files: ["native/linux-x64/rp-tsfix.so"] });
  assert.deepEqual(await run(t, null, [good.entry]), []);
});

test("library file naming follows the platform", async (t) => {
  const native = manifest({ halves: { native: "rp-tsfix" } });
  const s = await setup(t, {
    archiveManifest: native,
    platforms: ["macos-universal"],
    files: ["native/macos-universal/rp-tsfix.dylib"],
  });
  assert.deepEqual(await run(t, null, [s.entry]), []);
  const w = await setup(t, { archiveManifest: native, platforms: ["windows-x64"], files: ["native/windows-x64/rp-tsfix.so"] });
  assert.ok((await run(t, null, [w.entry])).some((e) => /rp-tsfix\.dll/.test(e)));
});

test("a TS-only archive not listed under all four platforms fails", async (t) => {
  const { entry } = await setup(t, { platforms: ["linux-x64", "linux-arm64"] });
  const errs = await run(t, null, [entry]);
  assert.ok(errs.some((e) => /TS-only pack is listed under every platform; missing macos-universal, windows-x64/.test(e)));
});

test("a download past the cap fails", async (t) => {
  const { entry } = await setup(t);
  const errs = await run(t, null, [entry], { maxBytes: 10 });
  assert.ok(errs.some((e) => /larger than the 10 byte cap/.test(e)), errs.join("\n"));
});

test("a published version changed or removed fails", async (t) => {
  const { entry } = await setup(t);
  const changed = structuredClone(entry);
  changed.versions[0].apiLevel = 5;
  let errs = await run(t, [entry], [changed]);
  assert.ok(errs.some((e) => /a published version never changes: ship a new version/.test(e)), errs.join("\n"));
  const added = structuredClone(entry);
  added.versions[0].version = "1.0.1";
  errs = await run(t, [entry], [added]);
  assert.ok(errs.some((e) => /version 1\.0\.0: a published version never changes/.test(e)), errs.join("\n"));
  errs = await run(t, [entry], []);
  assert.ok(errs.some((e) => /a published version never changes/.test(e)));
});

test("an unchanged entry is never downloaded, and a new version beside it is checked", async (t) => {
  const { srv, entry } = await setup(t);
  assert.deepEqual(await run(t, [entry], [entry]), []);
  assert.equal(srv.hits["/a.rppack"] ?? 0, 0);
  const next = structuredClone(entry);
  next.versions.push({ ...structuredClone(entry.versions[0]), version: "1.0.1" });
  // The served archive names 1.0.0, so 1.0.1 fails on the version alone, and only 1.0.1 is fetched.
  const errs = await run(t, [entry], [next]);
  assert.ok(errs.length > 0 && errs.every((e) => /versions 1\.0\.1/.test(e)), errs.join("\n"));
  assert.equal(srv.hits["/a.rppack"], 1);
});

test("a changed source fails", async (t) => {
  const { entry } = await setup(t);
  const moved = structuredClone(entry);
  moved.source = "https://github.com/o/elsewhere";
  const errs = await run(t, [entry], [moved]);
  assert.ok(errs.some((e) => /source never changes once a version is published/.test(e)), errs.join("\n"));
});

test("a stalled download is abandoned and leaves no file; a trickle that keeps moving succeeds", async (t) => {
  const srv = await serve({ "/hang": { hang: true }, "/trickle": { trickle: 8 } });
  t.after(() => srv.close());
  const dir = scratch(t);
  const hung = join(dir, "hung.rppack");
  await assert.rejects(download(srv.url("/hang"), hung, 1 << 20, 200), /no progress for 200 ms/);
  assert.equal(existsSync(hung), false);
  const slow = join(dir, "slow.rppack");
  assert.equal(await download(srv.url("/trickle"), slow, 1 << 20, 200), 8);
  assert.equal(readFileSync(slow).length, 8);
});

test("the command line exits 0 on a pass, 1 on a failure and 2 on a bad flag", async (t) => {
  const { entry } = await setup(t);
  const dir = scratch(t);
  writeEntry(join(dir, "head"), entry);
  const go = (args) =>
    new Promise((resolve) => {
      const p = spawn(process.execPath, [join(ROOT, "tools/check.mjs"), ...args], { cwd: ROOT });
      let err = "";
      p.stderr.on("data", (d) => (err += d));
      p.on("close", (code) => resolve({ code, err }));
    });
  assert.equal((await go([join(dir, "base"), join(dir, "head"), "--allow-local"])).code, 0);
  const strict = await go([join(dir, "base"), join(dir, "head")]);
  assert.equal(strict.code, 1);
  assert.match(strict.err, /must be exactly https:\/\/github\.com/);
  for (const v of ["0", "-5", "abc", "1.5"]) {
    const r = await go([join(dir, "base"), join(dir, "head"), "--max-bytes", v]);
    assert.equal(r.code, 2, v);
  }
});

test("an empty base and an empty head (only .gitkeep) pass", async (t) => {
  const dir = scratch(t);
  mkdirSync(join(dir, "base"));
  mkdirSync(join(dir, "head"));
  writeFileSync(join(dir, "base", ".gitkeep"), "");
  writeFileSync(join(dir, "head", ".gitkeep"), "");
  assert.deepEqual(await check(join(dir, "base"), join(dir, "head")), []);
});

const FIELDS = () => ({
  provides: { platforms: ["nes"] },
  requires: { platforms: ["gb"], packs: ["other-pack"] },
  romRules: [{ platform: "nes", extensions: [".nes"], bytes: [{ at: 0, hex: "4e45531a" }] }, { extensions: [".gb"] }],
});

// A setup whose archive declares FIELDS(); `entryFields` is what the entry says (default: the same).
async function withFields(t, entryFields = FIELDS(), archiveFields = FIELDS()) {
  const s = await setup(t, { archiveManifest: manifest({ ...archiveFields, provides: { ...archiveFields.provides, nodeTypes: ["x"] } }) });
  Object.assign(s.entry.versions[0], entryFields);
  return s;
}

test("a version whose fields equal its archive's pack.json passes", async (t) => {
  const { entry } = await withFields(t);
  assert.deepEqual(await run(t, null, [entry]), []);
});

test("a version and an archive both without the fields pass; an absent field equals an empty one", async (t) => {
  const { entry } = await setup(t);
  assert.deepEqual(await run(t, null, [entry]), []);
  const empty = await setup(t, { archiveManifest: manifest({ requires: { platforms: [], packs: [] }, romRules: [] }) });
  assert.deepEqual(await run(t, null, [empty.entry]), []);
});

test("a version whose romRules, requires or provides differ from the archive's fails", async (t) => {
  const rules = FIELDS();
  rules.romRules = [rules.romRules[1]];
  let errs = await run(t, null, [(await withFields(t, rules)).entry]);
  assert.ok(errs.some((e) => /versions 1\.0\.0 archives\.linux-x64: romRules differ from the archive's pack\.json/.test(e)), errs.join("\n"));

  const reordered = FIELDS();
  reordered.romRules.reverse();
  errs = await run(t, null, [(await withFields(t, reordered)).entry]);
  assert.ok(errs.some((e) => /: romRules differ from the archive's pack\.json/.test(e)), errs.join("\n"));

  const req = FIELDS();
  req.requires.platforms = ["snes"];
  errs = await run(t, null, [(await withFields(t, req)).entry]);
  assert.ok(errs.some((e) => /: requires differ from the archive's pack\.json/.test(e)), errs.join("\n"));
  assert.ok(!errs.some((e) => /romRules|provides/.test(e)));

  const reqPacks = FIELDS();
  reqPacks.requires.packs = [];
  errs = await run(t, null, [(await withFields(t, reqPacks)).entry]);
  assert.ok(errs.some((e) => /: requires differ/.test(e)), errs.join("\n"));

  const prov = FIELDS();
  prov.provides.platforms = ["nes", "gb"];
  errs = await run(t, null, [(await withFields(t, prov)).entry]);
  assert.ok(errs.some((e) => /: provides differ from the archive's pack\.json/.test(e)), errs.join("\n"));
});

test("an archive declaring rules the entry omits fails, and an entry declaring fields the archive lacks fails", async (t) => {
  const omitted = await withFields(t, {});
  let errs = await run(t, null, [omitted.entry]);
  for (const f of ["provides", "requires", "romRules"]) {
    assert.ok(errs.some((e) => new RegExp(`: ${f} differ from the archive's pack\\.json`).test(e)), f);
  }
  const extra = await setup(t);
  Object.assign(extra.entry.versions[0], { romRules: [{ extensions: [".nes"] }] });
  errs = await run(t, null, [extra.entry]);
  assert.ok(errs.some((e) => /: romRules differ/.test(e)), errs.join("\n"));
});

test("an archive whose romRules is malformed fails the check, never read as empty", async (t) => {
  const bad = await setup(t, { archiveManifest: manifest({ romRules: { extensions: [".nes"] } }) });
  const errs = await run(t, null, [bad.entry]);
  assert.ok(errs.some((e) => /archives\.linux-x64: the archive's pack\.json romRules: must be an array/.test(e)), errs.join("\n"));
  const rule = await setup(t, { archiveManifest: manifest({ romRules: [{ extensions: [] }] }) });
  const errs2 = await run(t, null, [rule.entry]);
  assert.ok(errs2.some((e) => /pack\.json romRules\[0\]\.extensions: must hold 1 to 8/.test(e)), errs2.join("\n"));
});

test("fields.mjs prints the non-empty fields of an archive's pack.json, and {} for none", (t) => {
  const dir = scratch(t);
  const go = (file) => execFileSync(process.execPath, [join(ROOT, "tools/fields.mjs"), file], { cwd: ROOT }).toString();
  const f = FIELDS();
  const withAll = makeArchive(dir, "all", manifest({ ...f, provides: { ...f.provides, roles: ["r"] } }));
  assert.equal(go(withAll), JSON.stringify({ provides: f.provides, requires: f.requires, romRules: f.romRules }, null, 2) + "\n");
  assert.equal(go(makeArchive(dir, "none", manifest())), "{}\n");
  const onlyPacks = makeArchive(dir, "packs", manifest({ requires: { packs: ["p"] } }));
  assert.equal(go(onlyPacks), JSON.stringify({ requires: { platforms: [], packs: ["p"] } }, null, 2) + "\n");
  assert.throws(() => execFileSync(process.execPath, [join(ROOT, "tools/fields.mjs")], { cwd: ROOT, stdio: "pipe" }));
  const malformed = makeArchive(dir, "bad", manifest({ romRules: {} }));
  const r = spawnSync(process.execPath, [join(ROOT, "tools/fields.mjs"), malformed], { cwd: ROOT, encoding: "utf8" });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /pack\.json romRules: must be an array/);
});

const ROMS = () => [
  { file: "roms/a.nes", name: "A", license: "MIT", licenseFile: "roms/LICENSE" },
  { file: "roms/b.nes", name: "B (battery)", license: "CC BY 4.0", licenseFile: "LICENSE" },
];
const ROM_FILES = () => [["roms/a.nes", "AAAA"], ["roms/b.nes", "BBBB"], ["roms/LICENSE", "MIT text"], ["LICENSE", "x"]];
const PROJECTED = () => [{ name: "A", license: "MIT" }, { name: "B (battery)", license: "CC BY 4.0" }];

async function withRoms(t, { roms = ROMS(), files = ROM_FILES(), entryRoms = PROJECTED() } = {}) {
  const s = await setup(t, { archiveManifest: manifest({ roms }), files });
  if (entryRoms !== null) s.entry.versions[0].roms = entryRoms;
  return s;
}

test("a version with ROMs whose archive carries them passes", async (t) => {
  assert.deepEqual(await run(t, null, [(await withRoms(t)).entry]), []);
});

test("an archive missing a listed ROM or a licence file fails", async (t) => {
  let errs = await run(t, null, [(await withRoms(t, { files: ROM_FILES().filter((f) => f[0] !== "roms/b.nes") })).entry]);
  assert.ok(errs.some((e) => /the archive's roms\[1\]\.file: roms\/b\.nes is not in the pack/.test(e)), errs.join("\n"));
  errs = await run(t, null, [(await withRoms(t, { files: ROM_FILES().filter((f) => f[0] !== "LICENSE") })).entry]);
  assert.ok(errs.some((e) => /the archive's roms\[1\]\.licenseFile: LICENSE is not in the pack/.test(e)), errs.join("\n"));
});

test("an empty ROM fails", async (t) => {
  const files = ROM_FILES();
  files[0][1] = "";
  const errs = await run(t, null, [(await withRoms(t, { files })).entry]);
  assert.ok(errs.some((e) => /the archive's roms\[0\]\.file: roms\/a\.nes is empty/.test(e)), errs.join("\n"));
});

test("a ROM of 4194304 bytes passes; one of 4194305 and one of 5 MiB fail as over the limit", async (t) => {
  const sized = (n) => ROM_FILES().map((f) => (f[0] === "roms/a.nes" ? [f[0], Buffer.alloc(n, 1)] : f));
  assert.deepEqual(await run(t, null, [(await withRoms(t, { files: sized(4194304) })).entry]), []);
  for (const n of [4194305, 5 * 1024 * 1024]) {
    const errs = await run(t, null, [(await withRoms(t, { files: sized(n) })).entry]);
    assert.ok(errs.some((e) => /the archive's roms\[0\]\.file: roms\/a\.nes is 4194305 bytes, over the limit of 4194304/.test(e)),
      errs.join("\n"));
  }
});

test("a ROM file outside roms/ in the archive's pack.json fails with the grammar's text", async (t) => {
  const roms = ROMS();
  roms[0].file = "roms/../x";
  const errs = await run(t, null, [(await withRoms(t, { roms })).entry]);
  assert.ok(errs.some((e) => /the archive's pack\.json roms\[0\]\.file: must be roms\//.test(e)), errs.join("\n"));
});

test("the index's roms differing from the archive's fails, and so does omitting them", async (t) => {
  const renamed = PROJECTED();
  renamed[0].name = "Other";
  let errs = await run(t, null, [(await withRoms(t, { entryRoms: renamed })).entry]);
  assert.ok(errs.some((e) => /archives\.linux-x64: roms differ from the archive's pack\.json/.test(e)), errs.join("\n"));
  errs = await run(t, null, [(await withRoms(t, { entryRoms: null })).entry]);
  assert.ok(errs.some((e) => /archives\.linux-x64: roms differ from the archive's pack\.json/.test(e)), errs.join("\n"));
  const extra = await setup(t);
  extra.entry.versions[0].roms = PROJECTED();
  errs = await run(t, null, [extra.entry]);
  assert.ok(errs.some((e) => /: roms differ from the archive's pack\.json/.test(e)), errs.join("\n"));
});

test("fields.mjs prints an archive's roms as name and licence, and refuses a bad list", (t) => {
  const dir = scratch(t);
  const run1 = (file) => spawnSync(process.execPath, [join(ROOT, "tools/fields.mjs"), file], { cwd: ROOT, encoding: "utf8" });
  const good = run1(makeArchive(dir, "roms", manifest({ roms: ROMS() }), ROM_FILES()));
  assert.equal(good.status, 0);
  assert.equal(good.stdout, JSON.stringify({ roms: PROJECTED() }, null, 2) + "\n");
  const bad = run1(makeArchive(dir, "badroms", manifest({ roms: {} })));
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /pack\.json roms: must be an array/);
  const onlyBad = makeArchive(dir, "onlybad", manifest({ roms: [{ file: "x" }] }));
  assert.equal(run1(onlyBad).status, 1);
});
