// fields.mjs <archive.rppack>
// Prints the index fields an archive's pack.json implies, as the JSON to paste into a version: only the non-empty
// ones of provides ({platforms}), requires ({platforms, packs}), romRules and roms ({name, license} per ROM); {} when the pack
// declares none.

import { readPackJson } from "./lib/archive.mjs";
import { fieldsOf, packRomsProblemsOf, romRulesProblemsOf } from "./lib/fields.mjs";
import { isMain } from "./lib/main.mjs";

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
  const problems = [...romRulesProblemsOf(manifest), ...packRomsProblemsOf(manifest)];
  if (problems.length) {
    for (const p of problems) console.error(`${argv[0]}: pack.json ${p}`);
    return 1;
  }
  process.stdout.write(JSON.stringify(fieldsOf(manifest), null, 2) + "\n");
  return 0;
}

if (isMain(import.meta.url)) process.exit(main(process.argv.slice(2)));
