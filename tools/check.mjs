// check.mjs <base-dir> <head-dir> [--allow-local] [--max-bytes <n>]
// A pull request's checks: every entry the head adds or changes is valid, a published version never changes or goes
// away, a pack's source never changes, and each new archive is what its entry says. The base dir may be missing (the
// first PR). --allow-local relaxes only the release-URL rule, for the tests' local server.

import { existsSync, mkdtempSync, readFileSync, readdirSync, statSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { deepStrictEqual } from "node:assert";
import { DEFAULT_MAX_DOWNLOAD, download, entrySize, listEntries, readPackJson, sha256File } from "./lib/archive.mjs";
import { LIBRARY_EXTENSION, PLATFORMS, validateEntry } from "./lib/format.mjs";
import { fieldsOf, packRomsProblemsOf, romRulesProblemsOf } from "./lib/fields.mjs";
import { PACK_ROM_LIMITS, packRomFileProblems, parsePackRoms } from "./lib/packRoms.mjs";
import { isMain } from "./lib/main.mjs";

function readDir(dir) {
  const out = new Map();
  if (!existsSync(dir)) return out;
  for (const f of readdirSync(dir).filter((n) => !n.startsWith(".") && n.endsWith(".json"))) {
    const text = readFileSync(join(dir, f), "utf8");
    let value;
    try {
      value = JSON.parse(text);
    } catch {
      value = undefined;
    }
    out.set(basename(f, ".json"), value);
  }
  return out;
}

function same(a, b) {
  try {
    deepStrictEqual(a, b);
    return true;
  } catch {
    return false;
  }
}

async function checkArchive(entry, ver, platform, ar, file, errors, label) {
  const at = `${label}: versions ${ver.version} archives.${platform}`;
  const size = statSync(file).size;
  if (size !== ar.size) errors.push(`${at}: size is ${size}, the entry says ${ar.size}`);
  const hash = await sha256File(file);
  if (hash !== ar.sha256) errors.push(`${at}: sha256 is ${hash}, the entry says ${ar.sha256}`);
  let manifest;
  try {
    manifest = readPackJson(file);
  } catch {
    errors.push(`${at}: the archive has no readable pack.json at its root`);
    return;
  }
  if (manifest.id !== entry.id) errors.push(`${at}: pack.json names id ${JSON.stringify(manifest.id)}, not ${entry.id}`);
  if (manifest.version !== ver.version) {
    errors.push(`${at}: pack.json names version ${JSON.stringify(manifest.version)}, not ${ver.version}`);
  }
  if (manifest.apiLevel !== ver.apiLevel) {
    errors.push(`${at}: pack.json names apiLevel ${JSON.stringify(manifest.apiLevel)}, not ${ver.apiLevel}`);
  }
  const ruleProblems = romRulesProblemsOf(manifest);
  for (const why of ruleProblems) errors.push(`${at}: the archive's pack.json ${why}`);
  const romProblems = packRomsProblemsOf(manifest);
  for (const why of romProblems) errors.push(`${at}: the archive's pack.json ${why}`);
  const want = fieldsOf(manifest);
  for (const field of ["provides", "requires", "romRules", "roms"]) {
    const isList = field === "romRules" || field === "roms";
    const empty = field === "provides" ? { platforms: [] } : { platforms: [], packs: [] };
    const normal = (v) => (isList ? v ?? [] : { ...empty, ...(v ?? {}) });
    const skipped = (field === "romRules" && ruleProblems.length) || (field === "roms" && romProblems.length);
    if (!skipped && !same(normal(ver[field]), normal(want[field]))) {
      errors.push(`${at}: ${field} differ from the archive's pack.json`);
    }
  }
  if (!romProblems.length) {
    const entries = listEntries(file);
    const sizeOf = (p) => (entries.includes(p) ? entrySize(file, p, PACK_ROM_LIMITS.bytes) : undefined);
    for (const why of packRomFileProblems(parsePackRoms(manifest.roms), sizeOf)) {
      errors.push(`${at}: the archive's ${why}`);
    }
  }
  const stem = manifest.halves && typeof manifest.halves === "object" ? manifest.halves.native : undefined;
  if (typeof stem === "string" && stem.length > 0) {
    const lib = `native/${platform}/${stem}${LIBRARY_EXTENSION[platform]}`;
    if (!listEntries(file).includes(lib)) errors.push(`${at}: the archive has no native library for ${platform} (${lib})`);
  } else {
    const missing = PLATFORMS.filter((p) => !(p in ver.archives));
    if (missing.length) {
      errors.push(`${at}: a TS-only pack is listed under every platform; missing ${missing.join(", ")}`);
    }
  }
}

// Returns the list of failures; empty means the head passes.
export async function check(baseDir, headDir, opts = {}) {
  const maxBytes = opts.maxBytes ?? DEFAULT_MAX_DOWNLOAD;
  const base = readDir(baseDir);
  const head = readDir(headDir);
  const errors = [];

  for (const [id, baseEntry] of base) {
    if (!head.has(id) && baseEntry && Array.isArray(baseEntry.versions) && baseEntry.versions.length) {
      errors.push(`${id}.json: a published version never changes: ship a new version (the pack's file was removed)`);
    }
  }

  const work = mkdtempSync(join(tmpdir(), "rp-index-check-"));
  const fetched = new Map();
  try {
    for (const [id, entry] of head) {
      const label = `${id}.json`;
      const baseEntry = base.get(id);
      if (entry === undefined) {
        errors.push(`${label}: not valid JSON`);
        continue;
      }
      if (baseEntry !== undefined && same(entry, baseEntry)) continue;
      const before = errors.length;
      for (const why of validateEntry(entry, id, { allowLocal: opts.allowLocal })) errors.push(`${label}: ${why}`);
      if (errors.length > before) continue;

      const published = new Map();
      if (baseEntry && Array.isArray(baseEntry.versions)) {
        if (baseEntry.source !== entry.source) {
          errors.push(`${label}: source never changes once a version is published (was ${baseEntry.source})`);
        }
        for (const v of baseEntry.versions) published.set(v.version, v);
        for (const [version, was] of published) {
          const now = entry.versions.find((v) => v.version === version);
          if (!now || !same(now, was)) {
            errors.push(`${label}: version ${version}: a published version never changes: ship a new version`);
          }
        }
      }
      for (const ver of entry.versions) {
        if (published.has(ver.version)) continue;
        for (const [platform, ar] of Object.entries(ver.archives)) {
          let file = fetched.get(ar.url);
          if (file === undefined) {
            file = join(work, `${fetched.size}.rppack`);
            try {
              await download(ar.url, file, Math.min(ar.size + 1, maxBytes), opts.timeoutMs);
            } catch (e) {
              errors.push(`${label}: versions ${ver.version} archives.${platform}: cannot download ${ar.url}: ${e.message}`);
              file = null;
            }
            fetched.set(ar.url, file);
          }
          if (file) await checkArchive(entry, ver, platform, ar, file, errors, label);
        }
      }
    }
  } finally {
    await rm(work, { recursive: true, force: true });
  }
  return errors;
}

async function main(argv) {
  const args = [];
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--allow-local") opts.allowLocal = true;
    else if (argv[i] === "--max-bytes") {
      opts.maxBytes = Number(argv[++i]);
      if (!Number.isSafeInteger(opts.maxBytes) || opts.maxBytes <= 0) {
        console.error("--max-bytes must be a positive integer");
        return 2;
      }
    }
    else args.push(argv[i]);
  }
  if (args.length !== 2) {
    console.error("usage: check.mjs <base-dir> <head-dir> [--allow-local] [--max-bytes <n>]");
    return 2;
  }
  const errors = await check(args[0], args[1], opts);
  for (const e of errors) console.error(e);
  if (errors.length === 0) console.log("ok");
  return errors.length === 0 ? 0 : 1;
}

if (isMain(import.meta.url)) process.exit(await main(process.argv.slice(2)));
