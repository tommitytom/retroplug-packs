// build-index.mjs --out <dir> [--packs <dir>] [--live <url-or-file>] [--now <seconds>] [--sequence <n>]
// Builds <dir>/index.json from packs/*.json. The sequence is max(live sequence + 1, the UTC time in seconds), so it only
// rises; a chosen sequence not above the live one is refused. A missing live index (the first publish) is fine.

import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, basename } from "node:path";
import { validateEntry } from "./lib/format.mjs";
import { isMain } from "./lib/main.mjs";

export function loadEntries(packsDir) {
  const files = readdirSync(packsDir).filter((f) => f.endsWith(".json")).sort();
  const entries = [];
  const errors = [];
  for (const f of files) {
    let entry;
    try {
      entry = JSON.parse(readFileSync(join(packsDir, f), "utf8"));
    } catch (e) {
      errors.push(`${f}: not valid JSON`);
      continue;
    }
    for (const why of validateEntry(entry, basename(f, ".json"))) errors.push(`${f}: ${why}`);
    entries.push(entry);
  }
  return { entries, errors };
}

export function chooseSequence({ live = 0, now, sequence }) {
  const chosen = sequence ?? Math.max(live + 1, now);
  if (chosen <= live) throw new Error(`sequence ${chosen} is not above the live index's ${live}`);
  return chosen;
}

export function buildIndex(entries, sequence) {
  const packs = [...entries].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return JSON.stringify({ schema: 1, sequence, packs }, null, 2) + "\n";
}

// The live index's sequence: 0 when there is none (404, no such file).
export async function liveSequence(location) {
  if (!location) return 0;
  let text;
  if (/^https?:\/\//.test(location)) {
    const res = await fetch(location);
    if (res.status === 404) return 0;
    if (!res.ok) throw new Error(`HTTP ${res.status} reading the live index`);
    text = await res.text();
  } else {
    try {
      text = readFileSync(location.replace(/^file:\/\//, ""), "utf8");
    } catch (e) {
      if (e.code === "ENOENT") return 0;
      throw e;
    }
  }
  const seq = JSON.parse(text).sequence;
  if (!Number.isInteger(seq) || seq < 0) throw new Error("the live index has no valid sequence");
  return seq;
}

function parseArgs(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i += 2) {
    if (!argv[i].startsWith("--") || i + 1 >= argv.length) throw new Error(`bad argument ${argv[i]}`);
    o[argv[i].slice(2)] = argv[i + 1];
  }
  return o;
}

async function main(argv) {
  let o;
  try {
    o = parseArgs(argv);
  } catch (e) {
    console.error(e.message);
    return 2;
  }
  if (!o.out) {
    console.error("usage: build-index.mjs --out <dir> [--packs <dir>] [--live <url-or-file>] [--now <s>] [--sequence <n>]");
    return 2;
  }
  const { entries, errors } = loadEntries(o.packs ?? "packs");
  if (errors.length) {
    for (const e of errors) console.error(e);
    return 1;
  }
  try {
    const live = await liveSequence(o.live);
    const now = o.now !== undefined ? Number(o.now) : Math.floor(Date.now() / 1000);
    const sequence = chooseSequence({ live, now, sequence: o.sequence !== undefined ? Number(o.sequence) : undefined });
    mkdirSync(o.out, { recursive: true });
    writeFileSync(join(o.out, "index.json"), buildIndex(entries, sequence));
    console.log(`built ${join(o.out, "index.json")} (sequence ${sequence}, ${entries.length} packs)`);
    return 0;
  } catch (e) {
    console.error(e.message);
    return 1;
  }
}

if (isMain(import.meta.url)) process.exit(await main(process.argv.slice(2)));
