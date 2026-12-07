import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chooseSequence } from "../tools/build-index.mjs";
import { goodEntry, runNode, scratch, writeEntry } from "../testlib/helpers.mjs";

function twoEntries() {
  const dir = scratch();
  const b = goodEntry();
  b.id = "zeta";
  writeEntry(join(dir, "packs"), b);
  writeEntry(join(dir, "packs"), goodEntry());
  return dir;
}

test("two entries give a sorted, two-space, newline-terminated, byte-stable index", () => {
  const dir = twoEntries();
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

test("the sequence is max(live + 1, now)", () => {
  assert.equal(chooseSequence({ live: 0, now: 1000 }), 1000);
  assert.equal(chooseSequence({ live: 500, now: 1000 }), 1000);
  assert.equal(chooseSequence({ live: 5000, now: 1000 }), 5001);
});

test("a live sequence above now gives live + 1, from a file or the command line", () => {
  const dir = twoEntries();
  writeFileSync(join(dir, "live.json"), JSON.stringify({ schema: 1, sequence: 9000, packs: [] }));
  const r = runNode("tools/build-index.mjs", ["--packs", join(dir, "packs"), "--out", join(dir, "site"), "--live", join(dir, "live.json"), "--now", "1000"]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(readFileSync(join(dir, "site", "index.json"), "utf8")).sequence, 9001);
});

test("a missing live index is fine", () => {
  const dir = twoEntries();
  const r = runNode("tools/build-index.mjs", ["--packs", join(dir, "packs"), "--out", join(dir, "site"), "--live", join(dir, "none.json"), "--now", "1000"]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(readFileSync(join(dir, "site", "index.json"), "utf8")).sequence, 1000);
});

test("a chosen sequence not above the live one fails", () => {
  const dir = twoEntries();
  writeFileSync(join(dir, "live.json"), JSON.stringify({ schema: 1, sequence: 50, packs: [] }));
  for (const seq of ["50", "49"]) {
    const r = runNode("tools/build-index.mjs", ["--packs", join(dir, "packs"), "--out", join(dir, "site"), "--live", join(dir, "live.json"), "--sequence", seq]);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /is not above the live index's 50/);
  }
  assert.throws(() => chooseSequence({ live: 7, now: 1, sequence: 7 }), /not above/);
});

test("an invalid entry fails the build, naming its path", () => {
  const dir = twoEntries();
  const bad = goodEntry();
  bad.id = "tsfix";
  bad.versions[0].version = "1.0";
  writeEntry(join(dir, "packs"), bad);
  const r = runNode("tools/build-index.mjs", ["--packs", join(dir, "packs"), "--out", join(dir, "site")]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /tsfix\.json: versions\[0\]\.version/);
});
