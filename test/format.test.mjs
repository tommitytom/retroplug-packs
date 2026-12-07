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

test("a URL outside the source's release downloads is refused", () => {
  for (const url of [
    "https://github.com/o/other/releases/download/v1/x.rppack",
    "https://example.com/x.rppack",
    "https://github.com/o/r/archive/x.zip",
  ]) {
    const errs = refused((e) => (e.versions[0].archives["linux-x64"].url = url));
    assert.match(errs[0], /archives\.linux-x64\.url: must be a release asset of the entry's source/, url);
  }
});
