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
