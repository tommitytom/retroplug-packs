// The index fields an archive's pack.json implies, shared by check.mjs and fields.mjs.

import { packRomsProblems, parsePackRoms, romLicencesOf } from "./packRoms.mjs";
import { romRulesProblems } from "./romRules.mjs";

// An absent member reads as empty; a present one is taken as written (romRulesProblemsOf says whether it is good).
const list = (v) => (v === undefined ? [] : v);
const obj = (v) => (v !== null && typeof v === "object" && !Array.isArray(v) ? v : {});

// The entry fields of a parsed pack.json, in the order the index writes them, only the non-empty ones.
export function fieldsOf(manifest) {
  const provides = obj(manifest.provides);
  const requires = obj(manifest.requires);
  const out = {};
  if (list(provides.platforms).length) out.provides = { platforms: provides.platforms };
  if (list(requires.platforms).length || list(requires.packs).length) {
    out.requires = { platforms: list(requires.platforms), packs: list(requires.packs) };
  }
  if (list(manifest.romRules).length !== 0) out.romRules = manifest.romRules;
  const roms = romLicencesOf(parsePackRoms(manifest.roms));
  if (roms.length !== 0) out.roms = roms;
  return out;
}

// The problems of the pack.json's romRules, when it has any, against its own provides.platforms; each begins
// "romRules". A present but malformed member (an object, say) is a problem, never read as empty.
export function romRulesProblemsOf(manifest) {
  if (manifest.romRules === undefined) return [];
  const platforms = obj(manifest.provides).platforms;
  return romRulesProblems(manifest.romRules, Array.isArray(platforms) ? platforms : []);
}

// The problems of the pack.json's roms, when it has any; each begins "roms".
export function packRomsProblemsOf(manifest) {
  return manifest.roms === undefined ? [] : packRomsProblems(manifest.roms);
}
