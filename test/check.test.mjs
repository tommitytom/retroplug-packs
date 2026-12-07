import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { check } from "../tools/check.mjs";
import { ROOT, describeFile, goodEntry, makeArchive, scratch, serve, writeEntry } from "../testlib/helpers.mjs";

const PLATFORMS = ["linux-x64", "linux-arm64", "macos-universal", "windows-x64"];
const manifest = (over = {}) => ({ id: "tsfix", version: "1.0.0", apiLevel: 4, ...over });

// A TS-only entry whose one archive is served under every platform; `over` adjusts the entry's described values.
async function setup({ archiveManifest = manifest(), files = [], platforms = PLATFORMS, fix = {} } = {}) {
  const dir = scratch();
  const file = makeArchive(dir, "a", archiveManifest, files);
  const info = describeFile(file);
  const srv = await serve({ "/a.rppack": readFileSync(file) });
  const entry = goodEntry();
  entry.versions[0].archives = {};
  for (const p of platforms) {
    entry.versions[0].archives[p] = { url: srv.url("/a.rppack"), ...info, ...fix };
  }
  return { dir, srv, entry, file, info };
}

async function run(t, base, head, opts = {}) {
  const dir = scratch();
  if (base) for (const e of base) writeEntry(join(dir, "base"), e);
  for (const e of head) writeEntry(join(dir, "head"), e);
  return check(join(dir, "base"), join(dir, "head"), { allowLocal: true, ...opts });
}

test("a new version with a right archive passes, and a missing base folder checks every entry as new", async (t) => {
  const { srv, entry } = await setup();
  t.after(() => srv.close());
  assert.deepEqual(await run(t, null, [entry]), []);
});

test("a hash mismatch fails", async (t) => {
  const { srv, entry } = await setup({ fix: { sha256: "b".repeat(64) } });
  t.after(() => srv.close());
  const errs = await run(t, null, [entry]);
  assert.ok(errs.some((e) => /sha256 is [0-9a-f]{64}, the entry says b{64}/.test(e)), errs.join("\n"));
});

test("a size mismatch fails", async (t) => {
  const { srv, entry } = await setup({ fix: { size: 7 } });
  t.after(() => srv.close());
  const errs = await run(t, null, [entry]);
  assert.ok(errs.some((e) => /size is \d+, the entry says 7/.test(e)), errs.join("\n"));
});

test("a pack.json naming another id fails", async (t) => {
  const { srv, entry } = await setup({ archiveManifest: manifest({ id: "other" }) });
  t.after(() => srv.close());
  const errs = await run(t, null, [entry]);
  assert.ok(errs.some((e) => /pack\.json names id "other", not tsfix/.test(e)), errs.join("\n"));
});

test("pack.json naming another version or apiLevel fails", async (t) => {
  const { srv, entry } = await setup({ archiveManifest: manifest({ version: "1.0.1", apiLevel: 3 }) });
  t.after(() => srv.close());
  const errs = await run(t, null, [entry]);
  assert.ok(errs.some((e) => /names version "1\.0\.1", not 1\.0\.0/.test(e)));
  assert.ok(errs.some((e) => /names apiLevel 3, not 4/.test(e)));
});

test("a native archive lacking its platform's library fails; having it passes", async (t) => {
  const native = manifest({ halves: { native: "rp-tsfix" } });
  const bad = await setup({ archiveManifest: native, platforms: ["linux-x64"], files: ["native/linux-arm64/rp-tsfix.so"] });
  t.after(() => bad.srv.close());
  const errs = await run(t, null, [bad.entry]);
  assert.ok(errs.some((e) => /no native library for linux-x64 \(native\/linux-x64\/rp-tsfix\.so\)/.test(e)), errs.join("\n"));

  const good = await setup({ archiveManifest: native, platforms: ["linux-x64"], files: ["native/linux-x64/rp-tsfix.so"] });
  t.after(() => good.srv.close());
  assert.deepEqual(await run(t, null, [good.entry]), []);
});

test("library file naming follows the platform", async (t) => {
  const native = manifest({ halves: { native: "rp-tsfix" } });
  const s = await setup({
    archiveManifest: native,
    platforms: ["macos-universal"],
    files: ["native/macos-universal/rp-tsfix.dylib"],
  });
  t.after(() => s.srv.close());
  assert.deepEqual(await run(t, null, [s.entry]), []);
  const w = await setup({ archiveManifest: native, platforms: ["windows-x64"], files: ["native/windows-x64/rp-tsfix.so"] });
  t.after(() => w.srv.close());
  assert.ok((await run(t, null, [w.entry])).some((e) => /rp-tsfix\.dll/.test(e)));
});

test("a TS-only archive not listed under all four platforms fails", async (t) => {
  const { srv, entry } = await setup({ platforms: ["linux-x64", "linux-arm64"] });
  t.after(() => srv.close());
  const errs = await run(t, null, [entry]);
  assert.ok(errs.some((e) => /TS-only pack is listed under every platform; missing macos-universal, windows-x64/.test(e)));
});

test("a download past the cap fails", async (t) => {
  const { srv, entry } = await setup();
  t.after(() => srv.close());
  const errs = await run(t, null, [entry], { maxBytes: 10 });
  assert.ok(errs.some((e) => /larger than the 10 byte cap/.test(e)), errs.join("\n"));
});

test("a published version changed or removed fails", async (t) => {
  const { srv, entry } = await setup();
  t.after(() => srv.close());
  const changed = structuredClone(entry);
  changed.versions[0].apiLevel = 5;
  let errs = await run(t, [entry], [changed]);
  assert.ok(errs.some((e) => /a published version never changes: ship a new version/.test(e)), errs.join("\n"));

  const added = structuredClone(entry);
  added.versions[0].version = "1.0.1";
  added.versions[0].apiLevel = 4;
  errs = await run(t, [entry], [added]);
  assert.ok(errs.some((e) => /version 1\.0\.0: a published version never changes/.test(e)), errs.join("\n"));
  errs = await run(t, [entry], []);
  assert.ok(errs.some((e) => /a published version never changes/.test(e)));
});

test("an unchanged entry is not re-downloaded, and a new version beside it passes", async (t) => {
  const { srv, entry } = await setup();
  t.after(() => srv.close());
  const next = structuredClone(entry);
  const v2 = structuredClone(entry.versions[0]);
  v2.version = "1.0.1";
  next.versions.push(v2);
  // 1.0.1's archive must name 1.0.1, so the served 1.0.0 archive fails on the version only.
  const errs = await run(t, [entry], [next]);
  assert.ok(errs.length > 0 && errs.every((e) => /versions 1\.0\.1/.test(e)), errs.join("\n"));
  assert.deepEqual(await run(t, [entry], [entry]), []);
});

test("a changed source fails", async (t) => {
  const { srv, entry } = await setup();
  t.after(() => srv.close());
  const moved = structuredClone(entry);
  moved.source = "https://github.com/o/elsewhere";
  const errs = await run(t, [entry], [moved]);
  assert.ok(errs.some((e) => /source never changes once a version is published/.test(e)), errs.join("\n"));
});

test("the command line exits 0 on a pass and 1 on a failure, with --allow-local", async (t) => {
  const { srv, entry } = await setup();
  t.after(() => srv.close());
  const dir = scratch();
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
  assert.match(strict.err, /must be a release asset of the entry's source/);
});
