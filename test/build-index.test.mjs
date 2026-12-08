import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { chooseSequence } from "../tools/build-index.mjs";
import { ROOT, goodEntry, runNode, scratch, serve, writeEntry } from "../testlib/helpers.mjs";

function twoEntries(t) {
  const dir = scratch(t);
  const b = goodEntry();
  b.id = "zeta";
  writeEntry(join(dir, "packs"), b);
  writeEntry(join(dir, "packs"), goodEntry());
  return dir;
}

test("two entries give a sorted, two-space, newline-terminated, byte-stable index", (t) => {
  const dir = twoEntries(t);
  const build = () => {
    const r = runNode("tools/build-index.mjs", ["--packs", join(dir, "packs"), "--out", join(dir, "site"), "--sequence", "42"]);
    assert.equal(r.status, 0, r.stderr);
    return readFileSync(join(dir, "site", "index.json"), "utf8");
  };
  const text = build();
  assert.equal(text, build());
  assert.ok(text.endsWith("}\n") && text.startsWith('{\n  "schema": 1,\n  "sequence": 42,\n  "packs": ['));
  const idx = JSON.parse(text);
  assert.deepEqual(idx.packs.map((p) => p.id), ["tsfix", "zeta"]);
});

test("the sequence is max(live + 1, now)", (t) => {
  assert.equal(chooseSequence({ live: 0, now: 1000 }), 1000);
  assert.equal(chooseSequence({ live: 500, now: 1000 }), 1000);
  assert.equal(chooseSequence({ live: 5000, now: 1000 }), 5001);
});

test("a live sequence above now gives live + 1, from a file or the command line", (t) => {
  const dir = twoEntries(t);
  writeFileSync(join(dir, "live.json"), JSON.stringify({ schema: 1, sequence: 9000, packs: [] }));
  const r = runNode("tools/build-index.mjs", ["--packs", join(dir, "packs"), "--out", join(dir, "site"), "--live", join(dir, "live.json"), "--now", "1000"]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(readFileSync(join(dir, "site", "index.json"), "utf8")).sequence, 9001);
});

test("a missing live file is fatal, and fine with --first", (t) => {
  const dir = twoEntries(t);
  const args = ["--packs", join(dir, "packs"), "--out", join(dir, "site"), "--live", join(dir, "none.json"), "--now", "1000"];
  assert.equal(runNode("tools/build-index.mjs", args).status, 1);
  const r = runNode("tools/build-index.mjs", [...args, "--first"]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(readFileSync(join(dir, "site", "index.json"), "utf8")).sequence, 1000);
});

// runNode is synchronous and would block the server living in this process, so these use an async spawn.
function build(args) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [join(ROOT, "tools/build-index.mjs"), ...args], { cwd: ROOT });
    let err = "";
    p.stderr.on("data", (d) => (err += d));
    p.on("close", (status) => resolve({ status, stderr: err }));
  });
}

test("a live index over HTTP: 200 gives live + 1 or now, 404 needs --first, 500 and a refused connection fail", async (t) => {
  const dir = twoEntries(t);
  const srv = await serve({
    "/live.json": Buffer.from(JSON.stringify({ schema: 1, sequence: 5000, packs: [] })),
    "/old.json": Buffer.from(JSON.stringify({ schema: 1, sequence: 10, packs: [] })),
    "/bad.json": { status: 500 },
  });
  t.after(() => srv.close());
  const common = ["--packs", join(dir, "packs"), "--out", join(dir, "site"), "--now", "1000"];
  const seq = () => JSON.parse(readFileSync(join(dir, "site", "index.json"), "utf8")).sequence;
  assert.equal((await build([...common, "--live", srv.url("/live.json")])).status, 0);
  assert.equal(seq(), 5001);
  assert.equal((await build([...common, "--live", srv.url("/old.json")])).status, 0);
  assert.equal(seq(), 1000);
  assert.equal((await build([...common, "--live", srv.url("/none.json")])).status, 1);
  assert.equal((await build([...common, "--live", srv.url("/none.json"), "--first"])).status, 0);
  assert.equal(seq(), 1000);
  assert.equal((await build([...common, "--live", srv.url("/bad.json"), "--first"])).status, 1);
  const gone = srv.url("/live.json");
  await srv.close();
  assert.equal((await build([...common, "--live", gone])).status, 1);
});

test("a bad numeric flag exits 2", (t) => {
  const dir = twoEntries(t);
  for (const [flag, v] of [["--sequence", "0"], ["--sequence", "-3"], ["--now", "abc"], ["--now", "1.5"]]) {
    const r = runNode("tools/build-index.mjs", ["--packs", join(dir, "packs"), "--out", join(dir, "site"), flag, v]);
    assert.equal(r.status, 2, flag + v);
  }
  assert.throws(() => chooseSequence({ live: 1.5, now: 10 }), /integer/);
});

test("a chosen sequence not above the live one fails", (t) => {
  const dir = twoEntries(t);
  writeFileSync(join(dir, "live.json"), JSON.stringify({ schema: 1, sequence: 50, packs: [] }));
  for (const seq of ["50", "49"]) {
    const r = runNode("tools/build-index.mjs", ["--packs", join(dir, "packs"), "--out", join(dir, "site"), "--live", join(dir, "live.json"), "--sequence", seq]);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /is not above the live index's 50/);
  }
  assert.throws(() => chooseSequence({ live: 7, now: 1, sequence: 7 }), /not above/);
});

test("an invalid entry fails the build, naming its path", (t) => {
  const dir = twoEntries(t);
  const bad = goodEntry();
  bad.id = "tsfix";
  bad.versions[0].version = "1.0";
  writeEntry(join(dir, "packs"), bad);
  const r = runNode("tools/build-index.mjs", ["--packs", join(dir, "packs"), "--out", join(dir, "site")]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /tsfix\.json: versions\[0\]\.version/);
});

test("an empty packs folder holding only .gitkeep builds an empty index", (t) => {
  const dir = scratch(t);
  mkdirSync(join(dir, "packs"));
  writeFileSync(join(dir, "packs", ".gitkeep"), "");
  const r = runNode("tools/build-index.mjs", ["--packs", join(dir, "packs"), "--out", join(dir, "site"), "--sequence", "7"]);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, "site", "index.json"), "utf8")), { schema: 1, sequence: 7, packs: [] });
});

test("a missing packs folder builds an empty index", (t) => {
  const dir = scratch(t);
  const r = runNode("tools/build-index.mjs", ["--packs", join(dir, "nope"), "--out", join(dir, "site"), "--sequence", "7"]);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, "site", "index.json"), "utf8")), { schema: 1, sequence: 7, packs: [] });
});
