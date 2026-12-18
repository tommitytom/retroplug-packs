// packs-ci's data (tools/packs-ci.mjs, .github/workflows/packs-ci.yml): which entries it builds in which order and
// which built packs each one is handed.
//
// The order comes from the entries alone. An entry needs every other entry whose newest version provides a platform
// its newest version requires, and every pack its newest version requires by id; a platform no entry provides is
// RetroPlug's own (Game Boy, say) and needs nothing. An entry that needs nothing is level 0, any other one level above
// the highest of what it needs, and it is handed every pack it needs, directly or through another, as the version
// folder RETROPLUG_<ID>_PACK names.

import { compareVersions, isPackId, sourceParts } from "./format.mjs";

// The levels packs-ci.yml has jobs for (level-0 and level-1).
export const MAX_LEVELS = 2;

// A source_refs ref: a branch, tag or commit, in characters no shell or URL reads specially.
const REF_RE = /^[A-Za-z0-9._/-]+$/;

const list = (v) => (Array.isArray(v) ? v : []);
const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

// The newest version of a valid entry, by MAJOR.MINOR.PATCH.
export function newestVersion(entry) {
  return entry.versions.reduce((a, b) => (compareVersions(a.version, b.version) >= 0 ? a : b));
}

// A pack id as part of an environment variable's name: upper case, '-' as '_'.
export function envPart(id) {
  return id.toUpperCase().replaceAll("-", "_");
}

// The variable a pack's tools/ci.sh reads for the version folder of a pack it needs: RETROPLUG_MESEN_PACK for mesen.
export function handoffEnv(id) {
  return `RETROPLUG_${envPart(id)}_PACK`;
}

// "<owner>/<repo>" of an entry's source.
export function sourceRepo(source) {
  const p = sourceParts(source);
  if (!p) throw new Error(`${JSON.stringify(source)} is not https://github.com/<owner>/<repo>`);
  return `${p.owner}/${p.repo}`;
}

// The source_refs input, "<id>=<ref>" items split by spaces, commas or newlines, as a Map; empty text is none.
export function parseRefs(text) {
  const out = new Map();
  for (const item of String(text ?? "").split(/[\s,]+/).filter(Boolean)) {
    const at = item.indexOf("=");
    const id = item.slice(0, at);
    const ref = item.slice(at + 1);
    if (at < 1 || !isPackId(id) || !REF_RE.test(ref)) {
      throw new Error(`source_refs: ${JSON.stringify(item)} is not <pack id>=<branch, tag or commit>`);
    }
    if (out.has(id)) throw new Error(`source_refs: ${id} is named twice`);
    out.set(id, ref);
  }
  return out;
}

// The valid entries in `maxLevels` levels, each sorted by id: { id, repo, ref, handoff }, where ref is the source_refs
// override or "" (the source's default branch) and handoff is [{ id, env }] for every pack the entry needs, directly
// or through another, sorted by id. Throws on a ref for an id the entries do not hold, a pack required by id that
// they do not hold, a cycle, or an entry above the last level.
export function planPacksCi(entries, { refs = new Map(), maxLevels = MAX_LEVELS } = {}) {
  const byId = new Map(entries.map((e) => [e.id, e]));
  for (const id of refs.keys()) {
    if (!byId.has(id)) throw new Error(`source_refs: the index lists no pack ${id}`);
  }
  const newest = new Map(entries.map((e) => [e.id, newestVersion(e)]));
  const needs = new Map();
  for (const e of entries) {
    const v = newest.get(e.id);
    const want = new Set();
    for (const platform of list(v.requires?.platforms)) {
      for (const o of entries) {
        if (o.id !== e.id && list(newest.get(o.id).provides?.platforms).includes(platform)) want.add(o.id);
      }
    }
    for (const id of list(v.requires?.packs)) {
      if (!byId.has(id)) throw new Error(`${e.id} requires pack ${id}, which the index does not list`);
      if (id !== e.id) want.add(id);
    }
    needs.set(e.id, [...want].sort(byText));
  }

  const level = new Map();
  const path = [];
  const levelOf = (id) => {
    if (level.has(id)) return level.get(id);
    const at = path.indexOf(id);
    if (at >= 0) throw new Error(`a cycle of needs: ${[...path.slice(at), id].join(" -> ")}`);
    path.push(id);
    const l = needs.get(id).reduce((m, n) => Math.max(m, levelOf(n) + 1), 0);
    path.pop();
    level.set(id, l);
    return l;
  };
  const allNeeds = (id) => {
    const seen = new Set();
    const walk = (x) => {
      for (const n of needs.get(x)) {
        if (!seen.has(n)) {
          seen.add(n);
          walk(n);
        }
      }
    };
    walk(id);
    return [...seen].sort(byText);
  };

  const levels = Array.from({ length: maxLevels }, () => []);
  for (const e of [...entries].sort((a, b) => byText(a.id, b.id))) {
    const l = levelOf(e.id);
    if (l >= maxLevels) {
      throw new Error(
        `packs-ci has jobs for levels 0 to ${maxLevels - 1}, and ${e.id} is at level ${l} (it needs ` +
          `${needs.get(e.id).join(", ")}): add a level-${l} job to .github/workflows/packs-ci.yml and raise ` +
          "MAX_LEVELS in tools/lib/packsCi.mjs",
      );
    }
    levels[l].push({
      id: e.id,
      repo: sourceRepo(e.source),
      ref: refs.get(e.id) ?? "",
      handoff: allNeeds(e.id).map((id) => ({ id, env: handoffEnv(id) })),
    });
  }
  return levels;
}

// The version of an entry a client at `apiLevel` on `platform` installs when no version is named (RetroPlug's
// chooseVersion, packages/retroplug/src/packs/index/chooseVersion.ts): the newest at exactly that API level with an
// archive for the platform, and the release tag that archive's URL names. { refused } when there is none.
export function liveChoice(entry, apiLevel, platform) {
  const sorted = [...entry.versions].sort((a, b) => compareVersions(b.version, a.version));
  const fitting = sorted.filter((v) => v.apiLevel === apiLevel);
  if (fitting.length === 0) {
    const n = sorted[0];
    const newest = `the newest, ${n.version}, is level ${n.apiLevel}`;
    return { refused: `${entry.id} has no version for API level ${apiLevel} (${newest})` };
  }
  for (const v of fitting) {
    if (Object.prototype.hasOwnProperty.call(v.archives, platform)) {
      // A valid URL is https://github.com/<owner>/<repo>/releases/download/<tag>/<asset>.
      return { version: v.version, tag: new URL(v.archives[platform].url).pathname.split("/")[5] };
    }
  }
  return { refused: `${entry.id} has no archive for ${platform} at API level ${apiLevel}` };
}
