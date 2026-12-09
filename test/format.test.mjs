import { test } from "node:test";
import assert from "node:assert/strict";
import { isPackId, isPackVersion, validateEntry } from "../tools/lib/format.mjs";
import { goodEntry } from "../testlib/helpers.mjs";

const refused = (mutate, id = "tsfix") => {
  const e = goodEntry();
  mutate(e);
  return validateEntry(e, id);
};

test("a good entry passes", () => {
  assert.deepEqual(validateEntry(goodEntry(), "tsfix"), []);
});

test("an id that is not its file name is refused with a path", () => {
  const errs = validateEntry(goodEntry(), "other");
  assert.equal(errs.length, 1);
  assert.match(errs[0], /^id: must equal the file name \(other\)/);
});

test("a bad id is refused", () => {
  for (const id of ["Tsfix", "1abc", "a_b", "", "a".repeat(65)]) {
    const errs = refused((e) => (e.id = id), id);
    assert.match(errs[0], /^id: /, JSON.stringify(id));
  }
  assert.ok(isPackId("a".repeat(64)));
});

test("a bad version is refused", () => {
  for (const v of ["1.0", "01.0.0", "1.0.0-rc1", "1.0.x", "1.0.0.0", "1234567890.0.0"]) {
    const errs = refused((e) => (e.versions[0].version = v));
    assert.match(errs[0], /^versions\[0\]\.version: /, v);
  }
  assert.ok(isPackVersion("0.0.0") && isPackVersion("999999999.1.20"));
});

test("a duplicate version is refused", () => {
  const errs = refused((e) => e.versions.push(structuredClone(e.versions[0])));
  assert.match(errs[0], /^versions\[1\]\.version: duplicate version 1\.0\.0/);
});

test("an unknown platform is refused", () => {
  const errs = refused((e) => (e.versions[0].archives["freebsd-x64"] = e.versions[0].archives["linux-x64"]));
  assert.match(errs[0], /^versions\[0\]\.archives\.freebsd-x64: unknown platform/);
});

test("a 63-character sha256 is refused", () => {
  const errs = refused((e) => (e.versions[0].archives["linux-x64"].sha256 = "a".repeat(63)));
  assert.match(errs[0], /archives\.linux-x64\.sha256: must be 64 lowercase hex characters \(got 63\)/);
});

const BASE = "https://github.com/o/r/releases/download";

test("a URL outside the source's release downloads is refused", () => {
  const urls = [
    "https://github.com/o/other/releases/download/v1/x.rppack",
    "https://example.com/x.rppack",
    "https://github.com/o/r/archive/x.zip",
    `${BASE}/../../../../attacker/other/releases/download/v1/x.rppack`,
    `${BASE}/%2e%2e/%2e%2e/%2e%2e/%2e%2e/attacker/other/releases/download/v1/x.rppack`,
    `${BASE}/v1/x.rppack?x=1`,
    `${BASE}/v1/x.rppack#frag`,
    `${BASE}/`,
    `${BASE}/v1/`,
    `${BASE}/v1/..`,
    `${BASE}/v1/%61.rppack`,
    `${BASE}//x.rppack`,
    "https://user@github.com/o/r/releases/download/v1/x.rppack",
    "https://github.com:444/o/r/releases/download/v1/x.rppack",
    "http://github.com/o/r/releases/download/v1/x.rppack",
    "https://github.com/O/r/releases/download/v1/x.rppack",
  ];
  for (const url of urls) {
    const errs = refused((e) => (e.versions[0].archives["linux-x64"].url = url));
    assert.match(errs[0] ?? "", /archives\.linux-x64\.url: must be exactly https:\/\/github\.com/, url);
  }
  assert.deepEqual(refused((e) => (e.versions[0].archives["linux-x64"].url = `${BASE}/v1/x.rppack`)), []);
});

test("a bad source is refused", () => {
  for (const source of [
    "https://github.com/../..",
    "https://github.com/o/..",
    "https://github.com/o/.",
    "https://github.com/o.x/r",
    "https://github.com/o/r/",
    "http://github.com/o/r",
    "https://gitlab.com/o/r",
  ]) {
    const errs = refused((e) => (e.source = source));
    assert.ok(errs.some((x) => x.startsWith("source: ")), source);
  }
});

test("unknown keys are refused at every level", () => {
  assert.match(refused((e) => (e.extra = 1))[0], /^extra: unknown key/);
  assert.match(refused((e) => (e.versions[0].extra = 1))[0], /^versions\[0\]\.extra: unknown key/);
  assert.match(refused((e) => (e.versions[0].archives["linux-x64"].extra = 1))[0], /archives\.linux-x64\.extra: unknown key/);
});

test("apiLevel and size are bounded", () => {
  assert.match(refused((e) => (e.versions[0].apiLevel = 4294967296))[0], /apiLevel: must be an integer from 0/);
  assert.match(refused((e) => (e.versions[0].archives["linux-x64"].size = 256 * 1024 * 1024 + 1))[0], /size: must be an integer/);
  assert.deepEqual(refused((e) => (e.versions[0].apiLevel = 4294967295)), []);
});

const FIELDS = () => ({
  provides: { platforms: ["nes"] },
  requires: { platforms: ["gb"], packs: ["other-pack"] },
  romRules: [{ platform: "nes", extensions: [".nes"], bytes: [{ at: 0, hex: "4e45531a" }] }, { extensions: [".gb"] }],
});

test("a version with good provides, requires and romRules passes, and each is optional", () => {
  assert.deepEqual(refused((e) => Object.assign(e.versions[0], FIELDS())), []);
  assert.deepEqual(refused((e) => Object.assign(e.versions[0], { provides: { platforms: [] } })), []);
  assert.deepEqual(refused((e) => Object.assign(e.versions[0], { requires: { platforms: [], packs: [] }, romRules: [] })), []);
  // Members inside provides and requires are optional too: absent reads as empty.
  assert.deepEqual(refused((e) => Object.assign(e.versions[0], { provides: {}, requires: {} })), []);
  assert.deepEqual(refused((e) => Object.assign(e.versions[0], { requires: { packs: ["p"] } })), []);
  assert.deepEqual(refused((e) => Object.assign(e.versions[0], { requires: { platforms: ["gb"] } })), []);
});

test("malformed provides, requires and romRules are refused with their path", () => {
  const cases = [
    [{ provides: [] }, /^versions\[0\]\.provides: must be an object/],
    [{ provides: { platforms: ["Bad"] } }, /^versions\[0\]\.provides\.platforms\[0\]: must be a valid platform id/],
    [{ provides: { platforms: "nes" } }, /^versions\[0\]\.provides\.platforms: must be an array/],
    [{ provides: { platforms: [], nodeTypes: [] } }, /^versions\[0\]\.provides\.nodeTypes: unknown key/],
    [{ requires: { packs: [1] } }, /^versions\[0\]\.requires\.packs\[0\]: must be a valid pack id/],
    [{ requires: { platforms: [], packs: [1] } }, /^versions\[0\]\.requires\.packs\[0\]: must be a valid pack id/],
    [{ requires: { packs: "x" } }, /^versions\[0\]\.requires\.packs: must be an array of pack ids/],
    [{ provides: { platforms: ["nes", "nes"] } }, /^versions\[0\]\.provides\.platforms\[1\]: duplicate platform id nes/],
    [{ requires: { platforms: ["gb", "gb"] } }, /^versions\[0\]\.requires\.platforms\[1\]: duplicate platform id gb/],
    [{ requires: { packs: ["a", "b", "a"] } }, /^versions\[0\]\.requires\.packs\[2\]: duplicate pack id a/],
    [{ requires: { platforms: [], packs: ["Bad_Id"] } }, /^versions\[0\]\.requires\.packs\[0\]: /],
    [{ requires: { platforms: ["x y"], packs: [] } }, /^versions\[0\]\.requires\.platforms\[0\]: /],
    [{ requires: { platforms: [], packs: [], extra: 1 } }, /^versions\[0\]\.requires\.extra: unknown key/],
    [{ requires: [] }, /^versions\[0\]\.requires: must be an object/],
    [{ romRules: {} }, /^versions\[0\]\.romRules: must be an array/],
    [{ romRules: [{ extensions: [] }] }, /^versions\[0\]\.romRules\[0\]\.extensions: must hold 1 to 8/],
    [{ romRules: [{ extensions: [".nes"], x: 1 }] }, /^versions\[0\]\.romRules\[0\]\.x: unknown key/],
  ];
  for (const [over, re] of cases) {
    const errs = refused((e) => Object.assign(e.versions[0], over));
    assert.match(errs[0] ?? "", re, JSON.stringify(over));
  }
});

test("a console rule naming a platform its own provides.platforms lacks is refused", () => {
  const rule = { platform: "nes", extensions: [".nes"] };
  const errs = refused((e) => Object.assign(e.versions[0], { romRules: [rule] }));
  assert.deepEqual(errs, ["versions[0].romRules[0].platform: nes is not one of the pack's provides.platforms"]);
  const other = refused((e) => Object.assign(e.versions[0], { provides: { platforms: ["snes"] }, romRules: [rule] }));
  assert.equal(other.length, 1);
});

test("a version's roms: good ones pass; an unknown key, a long name and a non-array are refused with their text", () => {
  assert.deepEqual(refused((e) => Object.assign(e.versions[0], { roms: [{ name: "A", license: "MIT" }] })), []);
  assert.deepEqual(refused((e) => Object.assign(e.versions[0], { roms: [] })), []);
  const cases = [
    [{ roms: [{ name: "A", license: "MIT", size: 3 }] }, "versions[0].roms[0].size: unknown key"],
    [{ roms: [{ name: "n".repeat(65), license: "MIT" }] },
      "versions[0].roms[0].name: must be 1 to 64 printable ASCII characters"],
    [{ roms: {} }, "versions[0].roms: must be an array"],
  ];
  for (const [over, text] of cases) {
    assert.deepEqual(refused((e) => Object.assign(e.versions[0], over)), [text], JSON.stringify(over));
  }
});
