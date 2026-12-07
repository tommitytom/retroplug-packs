// The pack index's entry format (schema 1). RetroPlug's packages/retroplug/src/packs/index/indexFormat.ts reads the
// same format; a change here is a change there, in the same commit.

export const PLATFORMS = ["linux-x64", "linux-arm64", "macos-universal", "windows-x64"];

// The library extension per platform, as RetroPlug's libraryFileName writes it (no prefix).
export const LIBRARY_EXTENSION = {
  "linux-x64": ".so",
  "linux-arm64": ".so",
  "macos-universal": ".dylib",
  "windows-x64": ".dll",
};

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

const SOURCE_RE = /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const SHA256_RE = /^[0-9a-f]{64}$/;

function isObject(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function nonEmptyString(v) {
  return typeof v === "string" && v.length > 0;
}

// Returns the problems with one pack entry as "path: reason" strings; empty means the entry is good. `fileName` is the
// entry's file name without ".json" (an entry's id is its file name). `allowLocal` relaxes only the URL rule, for tests.
export function validateEntry(entry, fileName, opts = {}) {
  const errors = [];
  const bad = (path, reason) => errors.push(`${path}: ${reason}`);
  if (!isObject(entry)) return ["entry: must be a JSON object"];

  if (!isPackId(entry.id)) bad("id", "must be 1 to 64 characters of [a-z0-9-], starting with a letter");
  else if (entry.id !== fileName) bad("id", `must equal the file name (${fileName})`);
  for (const key of ["name", "description", "license"]) {
    if (!nonEmptyString(entry[key])) bad(key, "must be a non-empty string");
  }
  const sourceOk = typeof entry.source === "string" && SOURCE_RE.test(entry.source);
  if (!sourceOk) bad("source", "must be https://github.com/<owner>/<repo>");

  if (!Array.isArray(entry.versions) || entry.versions.length === 0) {
    bad("versions", "must be a non-empty array");
    return errors;
  }
  const seen = new Set();
  entry.versions.forEach((ver, i) => {
    const vp = `versions[${i}]`;
    if (!isObject(ver)) return bad(vp, "must be an object");
    if (!isPackVersion(ver.version)) bad(`${vp}.version`, "must be MAJOR.MINOR.PATCH (digits, no leading zero)");
    else if (seen.has(ver.version)) bad(`${vp}.version`, `duplicate version ${ver.version}`);
    else seen.add(ver.version);
    if (!Number.isInteger(ver.apiLevel) || ver.apiLevel < 0) bad(`${vp}.apiLevel`, "must be a non-negative integer");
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
      if (!nonEmptyString(ar.url)) bad(`${ap}.url`, "must be a non-empty string");
      else if (!opts.allowLocal) {
        const prefix = sourceOk ? `${entry.source}/releases/download/` : null;
        if (prefix === null || !ar.url.startsWith(prefix)) {
          bad(`${ap}.url`, `must be a release asset of the entry's source (${prefix ?? "<source>/releases/download/"}...)`);
        }
      }
      if (typeof ar.sha256 !== "string" || !SHA256_RE.test(ar.sha256)) {
        bad(`${ap}.sha256`, `must be 64 lowercase hex characters${typeof ar.sha256 === "string" ? ` (got ${ar.sha256.length})` : ""}`);
      }
      if (!Number.isInteger(ar.size) || ar.size <= 0) bad(`${ap}.size`, "must be a positive integer");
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
