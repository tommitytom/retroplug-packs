// tools/packs-ci.mjs: `plan` prints the levels as GITHUB_OUTPUT lines, `live` the chosen versions as GITHUB_ENV lines.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT, packEntry, packVersion, runNode, scratch, writeEntry } from "../testlib/helpers.mjs";

const consolePack = () => packEntry("console", packVersion("console", "1.1.0", { provides: { platforms: ["nes"] } }));
const cartA = () => packEntry("cart-a", packVersion("cart-a", "0.1.0", { requires: { platforms: ["nes"] } }));
const liveConsole = () =>
  packEntry("console", packVersion("console", "0.2.0"), packVersion("console", "0.3.0", { apiLevel: 7 }));

function packsDir(t, ...entries) {
  const dir = join(scratch(t), "packs");
  for (const e of entries) writeEntry(dir, e);
  return dir;
}

function indexFile(t, ...entries) {
  const file = join(scratch(t), "index.json");
  writeFileSync(file, JSON.stringify({ schema: 1, sequence: 1, packs: entries }));
  return file;
}

const packsCi = (args) => runNode("tools/packs-ci.mjs", args);

test("plan prints the levels as GITHUB_OUTPUT lines, each handoff as JSON text", (t) => {
  const dir = packsDir(t, consolePack(), cartA());
  const want =
    'level0=[{"id":"console","repo":"o/console","ref":"","handoff":"[]"}]\n' +
    'level1=[{"id":"cart-a","repo":"o/cart-a","ref":"",' +
    '"handoff":"[{\\"id\\":\\"console\\",\\"env\\":\\"RETROPLUG_CONSOLE_PACK\\"}]"}]\n';
  for (const args of [["plan", "--packs", dir], ["plan", "--packs", dir, "--refs="]]) {
    const r = packsCi(args);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, want);
  }
});

test("plan takes --refs, and refuses an unknown ref id and an unreadable entry", (t) => {
  const dir = packsDir(t, consolePack(), cartA());
  const r = packsCi(["plan", "--packs", dir, "--refs", "cart-a=rerecord/x"]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^level1=\[\{"id":"cart-a","repo":"o\/cart-a","ref":"rerecord\/x",/m);
  const unknown = packsCi(["plan", "--packs", dir, "--refs", "ghost=main"]);
  assert.equal(unknown.status, 1);
  assert.match(unknown.stderr, /source_refs: the index lists no pack ghost/);
  writeFileSync(join(dir, "broken.json"), "{");
  const broken = packsCi(["plan", "--packs", dir]);
  assert.equal(broken.status, 1);
  assert.match(broken.stderr, /broken\.json: not valid JSON/);
  assert.equal(broken.stdout, "");
});

test("plan refuses a cycle", (t) => {
  const a = packEntry("a", packVersion("a", "1.0.0", { requires: { packs: ["b"] } }));
  const b = packEntry("b", packVersion("b", "1.0.0", { requires: { packs: ["a"] } }));
  const r = packsCi(["plan", "--packs", packsDir(t, a, b)]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /a cycle of needs: a -> b -> a/);
});

test("plan over this repo's packs places every entry exactly once", () => {
  const r = packsCi(["plan", "--packs", join(ROOT, "packs")]);
  assert.equal(r.status, 0, r.stderr);
  const placed = r.stdout.trim().split("\n")
    .flatMap((line) => JSON.parse(line.slice(line.indexOf("=") + 1)).map((i) => i.id));
  const files = readdirSync(join(ROOT, "packs")).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5));
  assert.deepEqual(placed.sort(), files.sort());
});

test("live prints <ID>_VERSION, <ID>_TAG and <ID>_REPO for each id named", (t) => {
  const file = indexFile(t, liveConsole(), cartA());
  const r = packsCi(["live", "--index", file, "--api-level", "6", "--platform", "linux-x64", "console", "cart-a"]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout,
    "CONSOLE_VERSION=0.2.0\nCONSOLE_TAG=v0.2.0\nCONSOLE_REPO=o/console\n" +
    "CART_A_VERSION=0.1.0\nCART_A_TAG=v0.1.0\nCART_A_REPO=o/cart-a\n");
});

test("live refuses a pack the index does not list, and one with no version at the API level", (t) => {
  const file = indexFile(t, liveConsole());
  const args = ["live", "--index", file, "--platform", "linux-x64"];
  const ghost = packsCi([...args, "--api-level", "6", "ghost"]);
  assert.equal(ghost.status, 1);
  assert.match(ghost.stderr, /the index lists no pack ghost/);
  const old = packsCi([...args, "--api-level", "5", "console"]);
  assert.equal(old.status, 1);
  assert.match(old.stderr, /console has no version for API level 5 \(the newest, 0\.3\.0, is level 7\)/);
  assert.equal(old.stdout, "");
});

test("live refuses an entry the format refuses", (t) => {
  const bad = liveConsole();
  bad.source = "https://example.com/o/console";
  const r = packsCi(["live", "--index", indexFile(t, bad), "--api-level", "6", "--platform", "linux-x64", "console"]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /console: source: must be https:\/\/github\.com\/<owner>\/<repo>/);
});

test("a usage error exits 2", () => {
  const cases = [
    [],
    ["nope"],
    ["plan"],
    ["plan", "--packs", "packs", "extra"],
    ["plan", "--bogus"],
    ["live", "--index", "i.json", "--platform", "linux-x64", "console"],
    ["live", "--index", "i.json", "--api-level", "six", "--platform", "linux-x64", "console"],
    ["live", "--index", "i.json", "--api-level", "6", "--platform", "linux-x64"],
  ];
  for (const args of cases) {
    const r = packsCi(args);
    assert.equal(r.status, 2, JSON.stringify(args));
    assert.match(r.stderr, /^usage: packs-ci\.mjs plan/, JSON.stringify(args));
  }
});
