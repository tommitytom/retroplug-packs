import { test } from "node:test";
import assert from "node:assert/strict";
import { createPublicKey, generateKeyPairSync, verify } from "node:crypto";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runNode, scratch } from "../testlib/helpers.mjs";

function spkiFromRaw(raw) {
  const prefix = Buffer.from("302a300506032b6570032100", "hex");
  return createPublicKey({ key: Buffer.concat([prefix, raw]), format: "der", type: "spki" });
}

test("keygen writes a 0600 private key, prints only the public half, and refuses to overwrite", (t) => {
  const dir = scratch(t);
  const file = join(dir, "k.key");
  const r = runNode("tools/keygen.mjs", [file]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^public [A-Za-z0-9+/]{43}=\n$/);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  const priv = readFileSync(file, "utf8").trim();
  assert.ok(!r.stdout.includes(priv) && !r.stderr.includes(priv));
  const again = runNode("tools/keygen.mjs", [file]);
  assert.equal(again.status, 1);
  assert.match(again.stderr, /refusing to overwrite/);
  assert.equal(readFileSync(file, "utf8").trim(), priv);
  assert.ok(!again.stdout.includes(priv) && !again.stderr.includes(priv));
});

test("sign-index's signature verifies against the printed public key, and prints no key material", (t) => {
  const dir = scratch(t);
  const keyFile = join(dir, "k.key");
  const pub = runNode("tools/keygen.mjs", [keyFile]).stdout.trim().split(" ")[1];
  const priv = readFileSync(keyFile, "utf8").trim();
  const index = join(dir, "index.json");
  writeFileSync(index, '{ "schema": 1, "sequence": 1, "packs": [] }\n');
  const r = runNode("tools/sign-index.mjs", [index], { INDEX_SIGNING_KEY: priv });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!r.stdout.includes(priv) && !r.stderr.includes(priv));
  const sig = Buffer.from(readFileSync(`${index}.sig`, "utf8").trim(), "base64");
  assert.equal(sig.length, 64);
  assert.ok(verify(null, readFileSync(index), spkiFromRaw(Buffer.from(pub, "base64")), sig));
  writeFileSync(index, "tampered");
  assert.ok(!verify(null, readFileSync(index), spkiFromRaw(Buffer.from(pub, "base64")), sig));
});

test("a missing INDEX_SIGNING_KEY exits 1 naming it and writes nothing", (t) => {
  const dir = scratch(t);
  const index = join(dir, "index.json");
  writeFileSync(index, "{}");
  const r = runNode("tools/sign-index.mjs", [index]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /INDEX_SIGNING_KEY/);
  assert.ok(!existsSync(`${index}.sig`));
});

test("a malformed key exits 1 without echoing it", (t) => {
  const dir = scratch(t);
  const index = join(dir, "index.json");
  writeFileSync(index, "{}");
  const r = runNode("tools/sign-index.mjs", [index], { INDEX_SIGNING_KEY: "c2VjcmV0LW5vdC1hLWtleQ==" });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /INDEX_SIGNING_KEY/);
  assert.ok(!(r.stdout + r.stderr).includes("c2VjcmV0"));
});

test("a non-Ed25519 key is refused naming INDEX_SIGNING_KEY, without printing it", (t) => {
  const dir = scratch(t);
  const index = join(dir, "index.json");
  writeFileSync(index, "{}");
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const key = privateKey.export({ type: "pkcs8", format: "der" }).toString("base64");
  const r = runNode("tools/sign-index.mjs", [index], { INDEX_SIGNING_KEY: key });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /INDEX_SIGNING_KEY/);
  assert.ok(!(r.stdout + r.stderr).includes(key));
  assert.ok(!existsSync(`${index}.sig`));
});
