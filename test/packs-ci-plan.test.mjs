// packs-ci's plan (tools/lib/packsCi.mjs): the entries in levels from their newest provides and requires, the packs
// each one is handed, and the source_refs input.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  envPart, handoffEnv, liveChoice, newestVersion, parseRefs, planPacksCi, sourceRepo,
} from "../tools/lib/packsCi.mjs";
import { packEntry, packVersion } from "../testlib/helpers.mjs";

// A console whose older version provides nothing, and two carts riding its platforms (cart-b also needs gb, which
// no entry provides).
const consolePack = () =>
  packEntry("console", packVersion("console", "1.0.0"),
    packVersion("console", "1.1.0", { provides: { platforms: ["nes", "sms"] } }));
const cartA = () =>
  packEntry("cart-a", packVersion("cart-a", "0.1.0", { requires: { platforms: ["nes"], packs: [] } }));
const cartB = () => packEntry("cart-b", packVersion("cart-b", "0.2.0", { requires: { platforms: ["sms", "gb"] } }));
// One planned entry from o/<id>, handed the packs `handoff` names, at `ref`.
const item = (id, handoff = [], ref = "") =>
  ({ id, repo: `o/${id}`, ref, handoff: handoff.map((h) => ({ id: h, env: handoffEnv(h) })) });

test("a pack is handed over as RETROPLUG_<ID>_PACK", () => {
  assert.equal(handoffEnv("mesen"), "RETROPLUG_MESEN_PACK");
  assert.equal(handoffEnv("my-pack2"), "RETROPLUG_MY_PACK2_PACK");
  assert.equal(envPart("cart-a"), "CART_A");
});

test("the newest version is by number, not by text or position", () => {
  const e = packEntry("console", packVersion("console", "0.9.0"), packVersion("console", "0.10.0"),
    packVersion("console", "0.2.0"));
  assert.equal(newestVersion(e).version, "0.10.0");
});

test("an entry's source names its repository", () => {
  assert.equal(sourceRepo("https://github.com/tommitytom/RetroPlug-mesen"), "tommitytom/RetroPlug-mesen");
  assert.throws(() => sourceRepo("https://gitlab.com/o/r"),
    { message: /is not https:\/\/github\.com\/<owner>\/<repo>$/ });
});

test("source_refs reads <id>=<ref> items split by spaces, commas or newlines", () => {
  assert.deepEqual(parseRefs(""), new Map());
  assert.deepEqual(parseRefs(undefined), new Map());
  assert.deepEqual(parseRefs(" cart-a=feature/x, cart-b=v1.2.0\nconsole=0123abc "),
    new Map([["cart-a", "feature/x"], ["cart-b", "v1.2.0"], ["console", "0123abc"]]));
});

test("source_refs refuses a malformed item and an id named twice", () => {
  for (const bad of ["cart-a", "=main", "cart-a=", "Cart=main", "cart-a=x;y", "cart-a=a=b"]) {
    assert.throws(() => parseRefs(bad), { message: /is not <pack id>=<branch, tag or commit>$/ }, bad);
  }
  assert.throws(() => parseRefs("cart-a=x cart-a=y"), { message: "source_refs: cart-a is named twice" });
});

test("a console is level 0, and the carts that need its platforms are level 1, handed it", () => {
  assert.deepEqual(planPacksCi([cartB(), consolePack(), cartA()]),
    [[item("console")], [item("cart-a", ["console"]), item("cart-b", ["console"])]]);
});

test("only the newest version's provides and requires count", () => {
  const stale = packEntry("console", packVersion("console", "1.0.0", { provides: { platforms: ["nes"] } }),
    packVersion("console", "1.1.0"));
  assert.deepEqual(planPacksCi([stale, cartA()]), [[item("cart-a"), item("console")], []]);
  const cartC = packEntry("cart-c", packVersion("cart-c", "0.1.0", { requires: { platforms: ["sms"] } }),
    packVersion("cart-c", "0.2.0"));
  assert.deepEqual(planPacksCi([consolePack(), cartC]), [[item("cart-c"), item("console")], []]);
});

test("every entry providing a required platform is handed over, and an entry never needs itself", () => {
  const other = packEntry("other", packVersion("other", "2.0.0", { provides: { platforms: ["nes"] } }));
  const selfish = packEntry("selfish", packVersion("selfish", "1.0.0",
    { provides: { platforms: ["gba"] }, requires: { platforms: ["gba"], packs: ["selfish"] } }));
  assert.deepEqual(planPacksCi([consolePack(), other, cartA(), selfish]),
    [[item("console"), item("other"), item("selfish")], [item("cart-a", ["console", "other"])]]);
});

test("a pack required by id is needed, and one the index does not list is refused", () => {
  const byId = packEntry("cart-c", packVersion("cart-c", "0.1.0", { requires: { packs: ["console"] } }));
  assert.deepEqual(planPacksCi([consolePack(), byId]), [[item("console")], [item("cart-c", ["console"])]]);
  const ghost = packEntry("cart-d", packVersion("cart-d", "0.1.0", { requires: { packs: ["ghost"] } }));
  assert.throws(() => planPacksCi([ghost]), { message: "cart-d requires pack ghost, which the index does not list" });
});

test("a cycle of needs is refused", () => {
  const a = packEntry("a", packVersion("a", "1.0.0", { requires: { packs: ["b"] } }));
  const b = packEntry("b", packVersion("b", "1.0.0", { requires: { packs: ["a"] } }));
  assert.throws(() => planPacksCi([b, a]), { message: "a cycle of needs: a -> b -> a" });
});

test("an entry above the last level is refused, and a deeper plan hands over what is needed through another", () => {
  const a = packEntry("a", packVersion("a", "1.0.0"));
  const b = packEntry("b", packVersion("b", "1.0.0", { requires: { packs: ["a"] } }));
  const c = packEntry("c", packVersion("c", "1.0.0", { requires: { packs: ["b"] } }));
  assert.throws(() => planPacksCi([a, b, c]),
    { message: /^packs-ci has jobs for levels 0 to 1, and c is at level 2 \(it needs b\): add a level-2 job/ });
  assert.deepEqual(planPacksCi([a, b, c], { maxLevels: 3 }),
    [[item("a")], [item("b", ["a"])], [item("c", ["a", "b"])]]);
});

test("source_refs sets an entry's ref, and naming an entry the index does not list is refused", () => {
  assert.deepEqual(planPacksCi([consolePack(), cartA()], { refs: new Map([["cart-a", "rerecord/api-7"]]) }),
    [[item("console")], [item("cart-a", ["console"], "rerecord/api-7")]]);
  assert.throws(() => planPacksCi([consolePack()], { refs: new Map([["ghost", "main"]]) }),
    { message: "source_refs: the index lists no pack ghost" });
});

// A pack at two API levels, its older level-6 version alone carrying a windows-x64 archive.
const twoLevels = () =>
  packEntry("console",
    packVersion("console", "0.1.0", {}, ["linux-x64", "windows-x64"]),
    packVersion("console", "0.3.0", { apiLevel: 7 }),
    packVersion("console", "0.2.0"));

test("live: the newest version at the API level, and the release tag its archive's URL names", () => {
  assert.deepEqual(liveChoice(twoLevels(), 6, "linux-x64"), { version: "0.2.0", tag: "v0.2.0" });
  assert.deepEqual(liveChoice(twoLevels(), 7, "linux-x64"), { version: "0.3.0", tag: "v0.3.0" });
  const e = twoLevels();
  e.versions[2].archives["linux-x64"].url = "https://github.com/o/console/releases/download/console-r2/c.rppack";
  assert.deepEqual(liveChoice(e, 6, "linux-x64"), { version: "0.2.0", tag: "console-r2" });
});

test("live: an older version at the level serves a platform the newer one has no archive for", () => {
  assert.deepEqual(liveChoice(twoLevels(), 6, "windows-x64"), { version: "0.1.0", tag: "v0.1.0" });
});

test("live: no version at the level, or none with the platform's archive, is refused", () => {
  assert.deepEqual(liveChoice(twoLevels(), 5, "linux-x64"),
    { refused: "console has no version for API level 5 (the newest, 0.3.0, is level 7)" });
  assert.deepEqual(liveChoice(twoLevels(), 6, "macos-universal"),
    { refused: "console has no archive for macos-universal at API level 6" });
});
