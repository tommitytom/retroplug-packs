// sign-index.mjs <index.json>: writes <index.json>.sig, the base64 of the 64-byte Ed25519 signature over the file's
// exact bytes. The key is INDEX_SIGNING_KEY (base64 PKCS#8 DER, as keygen writes it). Key material is never printed.

import { createPrivateKey, createPublicKey, sign, verify } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { isMain } from "./lib/main.mjs";

function main(argv) {
  const file = argv[0];
  if (!file) {
    console.error("usage: sign-index.mjs <index.json>");
    return 2;
  }
  const keyText = process.env.INDEX_SIGNING_KEY;
  if (!keyText || keyText.trim() === "") {
    console.error("INDEX_SIGNING_KEY is not set");
    return 1;
  }
  let key;
  try {
    key = createPrivateKey({ key: Buffer.from(keyText.trim(), "base64"), format: "der", type: "pkcs8" });
  } catch {
    console.error("INDEX_SIGNING_KEY is not a base64 PKCS#8 Ed25519 key");
    return 1;
  }
  if (key.asymmetricKeyType !== "ed25519") {
    console.error("INDEX_SIGNING_KEY is not an Ed25519 key");
    return 1;
  }
  const bytes = readFileSync(file);
  const sig = sign(null, bytes, key);
  if (sig.length !== 64) {
    console.error("the signature is not 64 bytes");
    return 1;
  }
  if (!verify(null, bytes, createPublicKey(key), sig)) {
    console.error("the signature did not verify against its own key");
    return 1;
  }
  writeFileSync(`${file}.sig`, sig.toString("base64") + "\n");
  console.log(`signed ${file}`);
  return 0;
}

if (isMain(import.meta.url)) process.exit(main(process.argv.slice(2)));
