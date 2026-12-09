// The pack ROMs grammar, held to the case file RetroPlug's pack-roms.test.ts also runs (a byte copy of its
// tools/fixtures/pack-roms/cases.json).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "../testlib/helpers.mjs";
import {
  PACK_ROM_LIMITS, packRomFileProblems, packRomsProblems, parsePackRoms, parseRomLicences, romLicencesOf,
  romLicencesProblems,
} from "../tools/lib/packRoms.mjs";

const cases = JSON.parse(readFileSync(join(ROOT, "test/fixtures/pack-roms-cases.json"), "utf8"));
const good = cases.good;
const KEYS = ["file", "name", "license", "licenseFile"];

function known(rom) {
  return Object.fromEntries(KEYS.filter((k) => k in rom).map((k) => [k, rom[k]]));
}

test("every good list has no problem and is kept whole", () => {
  assert.ok(good.length >= 4);
  assert.deepEqual(packRomsProblems(good), []);
  assert.deepEqual(parsePackRoms(good), good);
});

test("every bad case has exactly its problem and is dropped, or kept without the unknown key", () => {
  assert.ok(cases.bad.length >= 16);
  for (const c of cases.bad) {
    assert.deepEqual(packRomsProblems([c.rom]), [c.problem], c.problem);
    assert.deepEqual(parsePackRoms([c.rom]), c.kept ? [known(c.rom)] : [], c.problem);
  }
});

test("a bad entry among good ones is dropped and the order kept", () => {
  const list = [...good.slice(0, 2), cases.bad[3].rom, ...good.slice(2)];
  assert.deepEqual(parsePackRoms(list), good);
});

test("a ROM beside a licence file of the same name in another case is a clash", () => {
  const list = [
    { file: "roms/license", name: "A", license: "MIT", licenseFile: "roms/x" },
    { file: "roms/b.nes", name: "B", license: "MIT", licenseFile: "roms/LICENSE" },
  ];
  assert.deepEqual(packRomsProblems(list), [
    "roms[0].file: roms/license clashes with roms[1]'s licence file roms/LICENSE",
  ]);
});

test("entries sharing one licence file are fine", () => {
  assert.deepEqual(packRomsProblems([good[0], { ...good[0], file: "roms/other.nes" }]), []);
});

test("more than 32 entries is the one list problem and 32 are kept", () => {
  const list = Array.from({ length: 33 }, (_, i) => ({ ...good[0], file: `roms/r${i}.nes` }));
  assert.deepEqual(packRomsProblems(list), ["roms: must hold at most 32 ROMs"]);
  assert.equal(parsePackRoms(list).length, PACK_ROM_LIMITS.roms);
  assert.deepEqual(packRomsProblems(list.slice(0, 32)), []);
});

test("a non-array is one problem and no ROMs", () => {
  assert.deepEqual(packRomsProblems("x"), ["roms: must be an array"]);
  assert.deepEqual(parsePackRoms("x"), []);
  assert.deepEqual(parsePackRoms(undefined), []);
});

test("a duplicate file is a problem and the first entry is kept", () => {
  const a = { file: "roms/a.nes", name: "first", license: "MIT", licenseFile: "roms/LICENSE" };
  const b = { file: "roms/A.nes", name: "second", license: "MIT", licenseFile: "roms/LICENSE" };
  assert.deepEqual(packRomsProblems([a, b]), ["roms[1].file: roms/A.nes is listed twice"]);
  assert.deepEqual(parsePackRoms([a, b]), [a]);
});

test("a kept entry is a fresh object of the four keys", () => {
  const kept = parsePackRoms(good);
  assert.notEqual(kept[0], good[0]);
  assert.deepEqual(Object.keys(kept[0]), KEYS);
});

test("packRomFileProblems gives each file reason and nothing for 1 and 4194304 bytes", () => {
  const roms = parsePackRoms(good).slice(0, 1);
  const sized = (n) => (p) => (p === roms[0].file ? n : 1);
  assert.deepEqual(packRomFileProblems(roms, sized(1)), []);
  assert.deepEqual(packRomFileProblems(roms, sized(4194304)), []);
  assert.deepEqual(packRomFileProblems(roms, sized(undefined)), ["roms[0].file: roms/a.nes is not in the pack"]);
  assert.deepEqual(packRomFileProblems(roms, sized(0)), ["roms[0].file: roms/a.nes is empty"]);
  assert.deepEqual(packRomFileProblems(roms, sized(4194305)), [
    "roms[0].file: roms/a.nes is 4194305 bytes, over the limit of 4194304",
  ]);
  assert.deepEqual(packRomFileProblems(roms, (p) => (p === "roms/LICENSE" ? undefined : 5)), [
    "roms[0].licenseFile: roms/LICENSE is not in the pack",
  ]);
});

test("romLicencesOf projects the name and the licence", () => {
  assert.deepEqual(romLicencesOf(parsePackRoms(good)), good.map((r) => ({ name: r.name, license: r.license })));
});

test("the projection's good cases have no problem and its bad cases exactly theirs", () => {
  assert.deepEqual(romLicencesProblems(cases.licencesGood), []);
  assert.deepEqual(parseRomLicences(cases.licencesGood), cases.licencesGood);
  assert.ok(cases.licencesBad.length >= 6);
  for (const c of cases.licencesBad) {
    assert.deepEqual(romLicencesProblems([c.entry]), [c.problem], c.problem);
    const kept = parseRomLicences([c.entry]);
    assert.equal(kept.length, c.kept ? 1 : 0, c.problem);
    if (c.kept) assert.deepEqual(kept[0], { name: "A", license: "MIT" });
  }
  assert.deepEqual(romLicencesProblems("x"), ["roms: must be an array"]);
  assert.deepEqual(parseRomLicences("x"), []);
  assert.deepEqual(romLicencesProblems(Array.from({ length: 33 }, () => cases.licencesGood[0])), [
    "roms: must hold at most 32 ROMs",
  ]);
});
