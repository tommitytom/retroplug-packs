// The pack index's entry format (schema 1). RetroPlug's packages/retroplug/src/packs/index/indexFormat.ts reads the
// same format; a change here is a change there, in the same commit. The client ignores fields it does not know; this
// repo is where the format is policed, so an unknown key here is refused.

import { romLicencesProblems } from "./packRoms.mjs";
import { PLATFORM_ID, romRulesProblems } from "./romRules.mjs";

export const PLATFORMS = ["linux-x64", "linux-arm64", "macos-universal", "windows-x64"];

// The library extension per platform, as RetroPlug's libraryFileName writes it (no prefix).
export const LIBRARY_EXTENSION = {
  "linux-x64": ".so",
  "linux-arm64": ".so",
  "macos-universal": ".dylib",
  "windows-x64": ".dll",
};

// Keep equal to RetroPlug's InstallLimits::archiveBytes (packages/native/src/host/packs/PackArchive.hpp:29), so an
// index never lists an archive the installer would refuse.
// The most one archive may be: the check's download cap, and the largest `size` an entry may declare.
export const MAX_ARCHIVE_SIZE = 256 * 1024 * 1024;

const MAX_API_LEVEL = 4294967295;

// Native's isPackId (PackManifest.cpp): 1 to 64 characters, a lowercase letter first, then [a-z0-9-].
export function isPackId(id) {
  return typeof id === "string" && id.length >= 1 && id.length <= 64 && /^[a-z][a-z0-9-]*$/.test(id);
}

// Native's isPackVersion (PackManifest.cpp): MAJOR.MINOR.PATCH, each 1 to 9 digits, no leading zero, no prerelease.
export function isPackVersion(v) {
  if (typeof v !== "string") return false;
  const parts = v.split(".");
  if (parts.length !== 3) return false;
  return parts.every((p) => p.length >= 1 && p.length <= 9 && /^[0-9]+$/.test(p) && (p.length === 1 || p[0] !== "0"));
}

const SOURCE_RE = /^https:\/\/github\.com\/([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)$/;
const SHA256_RE = /^[0-9a-f]{64}$/;

// { owner, repo } of a https://github.com/<owner>/<repo> source, or null.
export function sourceParts(source) {
  const m = typeof source === "string" ? SOURCE_RE.exec(source) : null;
  if (!m || m[2] === "." || m[2] === "..") return null;
  return { owner: m[1], repo: m[2] };
}

// True when `url` is exactly https://github.com/<owner>/<repo>/releases/download/<tag>/<asset> for the source's own
// owner and repo, in the form a URL parser would print it (so no dot segments, escapes, query or fragment).
export function isReleaseAssetUrl(url, source) {
  const want = sourceParts(source);
  if (!want || typeof url !== "string") return false;
  let u;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.href !== url || u.protocol !== "https:" || u.hostname !== "github.com") return false;
  if (u.username || u.password || u.port || u.search || u.hash) return false;
  const seg = u.pathname.split("/");
  if (seg.length !== 7 || seg[0] !== "") return false;
  const [, owner, repo, releases, download, tag, asset] = seg;
  if (owner !== want.owner || repo !== want.repo || releases !== "releases" || download !== "download") return false;
  return [tag, asset].every((s) => s !== "" && s !== "." && s !== ".." && !s.includes("%"));
}

function isObject(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function nonEmptyString(v) {
  return typeof v === "string" && v.length > 0;
}

// An optional id list (absent reads as empty): an array of ids that pass `good`, none twice.
function idList(obj, key, path, good, what, bad) {
  if (!(key in obj)) return [];
  const p = `${path}.${key}`;
  if (!Array.isArray(obj[key])) {
    bad(p, `must be an array of ${what} ids`);
    return [];
  }
  const seen = new Set();
  obj[key].forEach((id, i) => {
    if (!good(id)) bad(`${p}[${i}]`, `must be a valid ${what} id`);
    else if (seen.has(id)) bad(`${p}[${i}]`, `duplicate ${what} id ${id}`);
    else seen.add(id);
  });
  return obj[key].filter((id) => typeof id === "string");
}

const isPlatformId = (id) => typeof id === "string" && PLATFORM_ID.test(id);

// A version's provides: { platforms }, strict, members optional. Returns the platforms it names, for the rules to
// check against.
function providesProblems(ver, vp, bad, unknownKeys) {
  if (!("provides" in ver)) return [];
  const p = `${vp}.provides`;
  if (!isObject(ver.provides)) {
    bad(p, "must be an object");
    return [];
  }
  unknownKeys(ver.provides, ["platforms"], p);
  return idList(ver.provides, "platforms", p, isPlatformId, "platform", bad);
}

// A version's requires: { platforms, packs }, strict, members optional.
function requiresProblems(ver, vp, bad, unknownKeys) {
  if (!("requires" in ver)) return;
  const p = `${vp}.requires`;
  if (!isObject(ver.requires)) return bad(p, "must be an object");
  unknownKeys(ver.requires, ["platforms", "packs"], p);
  idList(ver.requires, "platforms", p, isPlatformId, "platform", bad);
  idList(ver.requires, "packs", p, isPackId, "pack", bad);
}

// Returns the problems with one pack entry as "path: reason" strings; empty means the entry is good. `fileName` is
// the entry's file name without ".json" (an entry's id is its file name). `allowLocal` relaxes only the URL rule, for
// tests.
export function validateEntry(entry, fileName, opts = {}) {
  const errors = [];
  const bad = (path, reason) => errors.push(`${path}: ${reason}`);
  const unknownKeys = (obj, known, path) => {
    for (const k of Object.keys(obj)) if (!known.includes(k)) bad(path ? `${path}.${k}` : k, "unknown key");
  };
  if (!isObject(entry)) return ["entry: must be a JSON object"];
  unknownKeys(entry, ["id", "name", "description", "license", "source", "versions"], "");

  if (!isPackId(entry.id)) bad("id", "must be 1 to 64 characters of [a-z0-9-], starting with a letter");
  else if (entry.id !== fileName) bad("id", `must equal the file name (${fileName})`);
  for (const key of ["name", "description", "license"]) {
    if (!nonEmptyString(entry[key])) bad(key, "must be a non-empty string");
  }
  const sourceOk = sourceParts(entry.source) !== null;
  if (!sourceOk) bad("source", "must be https://github.com/<owner>/<repo>");

  if (!Array.isArray(entry.versions) || entry.versions.length === 0) {
    bad("versions", "must be a non-empty array");
    return errors;
  }
  const seen = new Set();
  entry.versions.forEach((ver, i) => {
    const vp = `versions[${i}]`;
    if (!isObject(ver)) return bad(vp, "must be an object");
    unknownKeys(ver, ["version", "apiLevel", "archives", "provides", "requires", "romRules", "roms"], vp);
    const provided = providesProblems(ver, vp, bad, unknownKeys);
    requiresProblems(ver, vp, bad, unknownKeys);
    if ("romRules" in ver) {
      for (const why of romRulesProblems(ver.romRules, provided)) errors.push(`${vp}.${why}`);
    }
    if ("roms" in ver) {
      for (const why of romLicencesProblems(ver.roms)) errors.push(`${vp}.${why}`);
    }
    if (!isPackVersion(ver.version)) {
      bad(`${vp}.version`, "must be MAJOR.MINOR.PATCH (at most nine digits a part, no leading zero)");
    } else if (seen.has(ver.version)) bad(`${vp}.version`, `duplicate version ${ver.version}`);
    else seen.add(ver.version);
    if (!Number.isInteger(ver.apiLevel) || ver.apiLevel < 0 || ver.apiLevel > MAX_API_LEVEL) {
      bad(`${vp}.apiLevel`, `must be an integer from 0 to ${MAX_API_LEVEL}`);
    }
    if (!isObject(ver.archives) || Object.keys(ver.archives).length === 0) {
      return bad(`${vp}.archives`, "must be an object naming at least one platform");
    }
    for (const [platform, ar] of Object.entries(ver.archives)) {
      const ap = `${vp}.archives.${platform}`;
      if (!PLATFORMS.includes(platform)) {
        bad(ap, `unknown platform (expected one of ${PLATFORMS.join(", ")})`);
        continue;
      }
      if (!isObject(ar)) {
        bad(ap, "must be an object");
        continue;
      }
      unknownKeys(ar, ["url", "sha256", "size"], ap);
      if (!nonEmptyString(ar.url)) bad(`${ap}.url`, "must be a non-empty string");
      else if (!opts.allowLocal && !isReleaseAssetUrl(ar.url, entry.source)) {
        bad(`${ap}.url`, "must be exactly https://github.com/<owner>/<repo>/releases/download/<tag>/<asset> of the " +
          "entry's own source, with no dot segments, escapes, query or fragment");
      }
      if (typeof ar.sha256 !== "string" || !SHA256_RE.test(ar.sha256)) {
        const got = typeof ar.sha256 === "string" ? ` (got ${ar.sha256.length})` : "";
        bad(`${ap}.sha256`, `must be 64 lowercase hex characters${got}`);
      }
      if (!Number.isInteger(ar.size) || ar.size <= 0 || ar.size > MAX_ARCHIVE_SIZE) {
        bad(`${ap}.size`, `must be an integer from 1 to ${MAX_ARCHIVE_SIZE}`);
      }
    }
  });
  return errors;
}

// Numeric MAJOR.MINOR.PATCH comparison, for callers holding two valid versions.
export function compareVersions(a, b) {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] < pb[i] ? -1 : 1;
  return 0;
}
