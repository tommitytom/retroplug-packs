// build-index.mjs --out <dir> [--packs <dir>] [--live <url-or-file>] [--first] [--now <seconds>] [--sequence <n>]
// Builds <dir>/index.json from packs/*.json. The sequence is max(live sequence + 1, the UTC time in seconds), so it
// only rises; a chosen sequence not above the live one is refused. A live index that cannot be read is fatal, except
// that --first says there is none yet (the very first publish) and a 404 or a missing file then counts as sequence 0.

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, basename } from "node:path";
import { validateEntry } from "./lib/format.mjs";
import { isMain } from "./lib/main.mjs";

export function loadEntries(packsDir) {
  // A missing or empty packs/ is no packs; dotfiles (packs/.gitkeep) are never entries.
  const files = existsSync(packsDir)
    ? readdirSync(packsDir).filter((f) => !f.startsWith(".") && f.endsWith(".json")).sort()
    : [];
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
  if (!Number.isSafeInteger(live) || live < 0) throw new Error("the live sequence must be a non-negative integer");
  const chosen = sequence ?? Math.max(live + 1, now);
  if (!Number.isSafeInteger(chosen)) throw new Error("the sequence must be an integer");
  if (chosen <= live) throw new Error(`sequence ${chosen} is not above the live index's ${live}`);
  return chosen;
}

export function buildIndex(entries, sequence) {
  const packs = [...entries].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return JSON.stringify({ schema: 1, sequence, packs }, null, 2) + "\n";
}

const LIVE_CAP = 8 * 1024 * 1024;

async function readCapped(res, cap) {
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > cap) {
      await reader.cancel();
      throw new Error(`the live index is larger than ${cap} bytes`);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

// The live index's sequence: 0 only when there is none and `first` says that is expected.
export async function liveSequence(location, { first = false } = {}) {
  if (!location) return 0;
  let text;
  if (/^https?:\/\//.test(location)) {
    const sep = location.includes("?") ? "&" : "?";
    let res;
    try {
      res = await fetch(`${location}${sep}t=${Date.now()}`, { signal: AbortSignal.timeout(30000) });
    } catch (e) {
      throw new Error(`cannot read the live index: ${e.cause?.code ?? e.name}`);
    }
    if (res.status === 404 && first) return 0;
    if (!res.ok) throw new Error(`HTTP ${res.status} reading the live index (--first allows a first publish with none)`);
    text = await readCapped(res, LIVE_CAP);
  } else {
    try {
      text = readFileSync(location.replace(/^file:\/\//, ""), "utf8");
    } catch (e) {
      if (e.code === "ENOENT" && first) return 0;
      throw new Error(`cannot read the live index: ${e.code}`);
    }
  }
  const seq = JSON.parse(text).sequence;
  if (!Number.isSafeInteger(seq) || seq < 0) throw new Error("the live index has no valid sequence");
  return seq;
}

function parseArgs(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith("--")) throw new Error(`bad argument ${argv[i]}`);
    const name = argv[i].slice(2);
    if (name === "first") o.first = true;
    else if (i + 1 >= argv.length) throw new Error(`${argv[i]} needs a value`);
    else o[name] = argv[++i];
  }
  for (const k of ["now", "sequence"]) {
    if (o[k] !== undefined && (!/^[0-9]+$/.test(o[k]) || !Number.isSafeInteger(Number(o[k])) || Number(o[k]) <= 0)) {
      throw new Error(`--${k} must be a positive integer`);
    }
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
    console.error("usage: build-index.mjs --out <dir> [--packs <dir>] [--live <url-or-file>] [--first] [--now <s>] [--sequence <n>]");
    return 2;
  }
  const { entries, errors } = loadEntries(o.packs ?? "packs");
  if (errors.length) {
    for (const e of errors) console.error(e);
    return 1;
  }
  try {
    const live = await liveSequence(o.live, { first: o.first === true });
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
