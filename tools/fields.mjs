// fields.mjs <archive.rppack>
// Prints the index fields an archive's pack.json implies, as the JSON to paste into a version: only the non-empty
// ones of provides ({platforms}), requires ({platforms, packs}) and romRules; {} when the pack declares none.

import { readPackJson } from "./lib/archive.mjs";
import { isMain } from "./lib/main.mjs";

const list = (v) => (Array.isArray(v) ? v : []);

// The entry fields of a parsed pack.json, in the order the index writes them.
export function fieldsOf(manifest) {
  const provides = manifest.provides && typeof manifest.provides === "object" ? manifest.provides : {};
  const requires = manifest.requires && typeof manifest.requires === "object" ? manifest.requires : {};
  const out = {};
  if (list(provides.platforms).length) out.provides = { platforms: provides.platforms };
  if (list(requires.platforms).length || list(requires.packs).length) {
    out.requires = { platforms: list(requires.platforms), packs: list(requires.packs) };
  }
  if (list(manifest.romRules).length) out.romRules = manifest.romRules;
  return out;
}

function main(argv) {
  if (argv.length !== 1) {
    console.error("usage: fields.mjs <archive.rppack>");
    return 2;
  }
  let manifest;
  try {
    manifest = readPackJson(argv[0]);
  } catch {
    console.error(`${argv[0]}: no readable pack.json at the archive's root`);
    return 1;
  }
  process.stdout.write(JSON.stringify(fieldsOf(manifest), null, 2) + "\n");
  return 0;
}

if (isMain(import.meta.url)) process.exit(main(process.argv.slice(2)));
