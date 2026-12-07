// keygen.mjs <file>: makes an Ed25519 keypair. The private key (PKCS#8 DER, base64) goes to <file> with mode 0600;
// only the public half (base64 of the 32 raw bytes) is printed. An existing file is never overwritten.

import { generateKeyPairSync } from "node:crypto";
import { writeFileSync } from "node:fs";

export function rawPublicKey(publicKey) {
  const der = publicKey.export({ type: "spki", format: "der" });
  return der.subarray(der.length - 32);
}

function main(argv) {
  const file = argv[0];
  if (!file) {
    console.error("usage: keygen.mjs <private-key-file>");
    return 2;
  }
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const der = privateKey.export({ type: "pkcs8", format: "der" });
  try {
    writeFileSync(file, der.toString("base64") + "\n", { flag: "wx", mode: 0o600 });
  } catch (e) {
    console.error(e.code === "EEXIST" ? `${file} exists; refusing to overwrite it` : `cannot write ${file}: ${e.code ?? "error"}`);
    return 1;
  }
  console.log(`public ${rawPublicKey(publicKey).toString("base64")}`);
  return 0;
}

import { isMain } from "./lib/main.mjs";
if (isMain(import.meta.url)) process.exit(main(process.argv.slice(2)));
