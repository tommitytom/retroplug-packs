// The ROM rule grammar, held to the case file RetroPlug's rom-rules.test.ts also runs (a byte copy of its
// tools/fixtures/rom-rules/cases.json).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "../testlib/helpers.mjs";
import { romRulesProblems } from "../tools/lib/romRules.mjs";

const cases = JSON.parse(readFileSync(join(ROOT, "test/fixtures/rom-rules-cases.json"), "utf8"));
const platforms = cases.platforms;

test("every good rule has no problem", () => {
  assert.deepEqual(romRulesProblems(cases.good, platforms), []);
});

test("every bad rule has exactly its problem", () => {
  assert.ok(cases.bad.length > 10);
  for (const c of cases.bad) assert.deepEqual(romRulesProblems([c.rule], platforms), [c.problem], c.problem);
});

test("more than 32 rules is a problem", () => {
  const list = Array.from({ length: 33 }, () => cases.good[0]);
  assert.deepEqual(romRulesProblems(list, platforms), ["romRules: must hold at most 32 rules"]);
});

test("a non-array is one problem", () => {
  assert.deepEqual(romRulesProblems("x", []), ["romRules: must be an array"]);
  assert.deepEqual(romRulesProblems(undefined, []), ["romRules: must be an array"]);
});
