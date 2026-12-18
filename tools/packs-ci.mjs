// packs-ci.mjs plan --packs <dir> [--refs "<id>=<ref> ..."]
//   The entries packs-ci builds (tools/lib/packsCi.mjs), as GITHUB_OUTPUT lines level0=<json> and level1=<json>: each
//   a matrix list of { id, repo, ref, handoff }, handoff being the JSON text of [{ id, env }] (exactly "[]" when the
//   entry needs nothing). Fails on an invalid entry, a --refs id the entries do not hold, a pack required by id that
//   they do not hold, a cycle, or an entry above the last level.
// packs-ci.mjs live --index <index.json> --api-level <n> --platform <platform> <id>...
//   For each id, the version a client at that API level on that platform installs from the index, as GITHUB_ENV lines
//   <ID>_VERSION, <ID>_TAG (its release tag) and <ID>_REPO (its source's owner/repo), <ID> being the id in upper case
//   with '-' as '_'. Fails when the index lists no such pack, the entry is not valid, or it has no fitting version.

import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { loadEntries } from "./build-index.mjs";
import { validateEntry } from "./lib/format.mjs";
import { isMain } from "./lib/main.mjs";
import { envPart, liveChoice, parseRefs, planPacksCi, sourceRepo } from "./lib/packsCi.mjs";

const USAGE = [
  'usage: packs-ci.mjs plan --packs <dir> [--refs "<id>=<ref> ..."]',
  "       packs-ci.mjs live --index <index.json> --api-level <n> --platform <platform> <id>...",
].join("\n");

function usage() {
  console.error(USAGE);
  return 2;
}

function plan(args) {
  const { values, positionals } = parseArgs({
    args,
    options: { packs: { type: "string" }, refs: { type: "string" } },
    allowPositionals: true,
  });
  if (!values.packs || positionals.length > 0) return usage();
  const { entries, errors } = loadEntries(values.packs);
  if (errors.length > 0) {
    for (const e of errors) console.error(e);
    return 1;
  }
  let levels;
  try {
    levels = planPacksCi(entries, { refs: parseRefs(values.refs ?? "") });
  } catch (e) {
    console.error(e.message);
    return 1;
  }
  levels.forEach((items, i) => {
    const matrix = items.map((it) => ({ ...it, handoff: JSON.stringify(it.handoff) }));
    process.stdout.write(`level${i}=${JSON.stringify(matrix)}\n`);
  });
  return 0;
}

function live(args) {
  const { values, positionals } = parseArgs({
    args,
    options: { index: { type: "string" }, "api-level": { type: "string" }, platform: { type: "string" } },
    allowPositionals: true,
  });
  const apiLevel = values["api-level"];
  if (!values.index || !values.platform || !/^[0-9]+$/.test(apiLevel ?? "") || positionals.length === 0) {
    return usage();
  }
  let index;
  try {
    index = JSON.parse(readFileSync(values.index, "utf8"));
  } catch {
    console.error(`${values.index}: not a readable JSON index`);
    return 1;
  }
  if (!Array.isArray(index?.packs)) {
    console.error(`${values.index}: has no packs list`);
    return 1;
  }
  const lines = [];
  const problems = [];
  for (const id of positionals) {
    const entry = index.packs.find((p) => p?.id === id);
    if (!entry) {
      problems.push(`the index lists no pack ${id}`);
      continue;
    }
    const bad = validateEntry(entry, id);
    if (bad.length > 0) {
      problems.push(...bad.map((b) => `${id}: ${b}`));
      continue;
    }
    const chosen = liveChoice(entry, Number(apiLevel), values.platform);
    if (chosen.refused) {
      problems.push(chosen.refused);
      continue;
    }
    const p = envPart(id);
    lines.push(`${p}_VERSION=${chosen.version}`, `${p}_TAG=${chosen.tag}`, `${p}_REPO=${sourceRepo(entry.source)}`);
  }
  if (problems.length > 0) {
    for (const p of problems) console.error(p);
    return 1;
  }
  process.stdout.write(lines.join("\n") + "\n");
  return 0;
}

function main(argv) {
  const [command, ...rest] = argv;
  try {
    if (command === "plan") return plan(rest);
    if (command === "live") return live(rest);
  } catch (e) {
    if (typeof e?.code === "string" && e.code.startsWith("ERR_PARSE_ARGS")) return usage();
    throw e;
  }
  return usage();
}

if (isMain(import.meta.url)) process.exit(main(process.argv.slice(2)));
