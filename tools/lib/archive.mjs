// Reading a .rppack: a zip of one version folder with pack.json at its root. Listing and extraction go through the
// system `unzip` (on GitHub's Ubuntu runners), so there is no zip reader here.

import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { createReadStream, createWriteStream } from "node:fs";
import { rm } from "node:fs/promises";
import { MAX_ARCHIVE_SIZE } from "./format.mjs";

export const DEFAULT_MAX_DOWNLOAD = MAX_ARCHIVE_SIZE;

export function sha256File(file) {
  return new Promise((resolve, reject) => {
    const h = createHash("sha256");
    createReadStream(file)
      .on("error", reject)
      .on("data", (d) => h.update(d))
      .on("end", () => resolve(h.digest("hex")));
  });
}

export function readPackJson(file) {
  const text = execFileSync("unzip", ["-p", file, "pack.json"], { maxBuffer: 16 * 1024 * 1024 }).toString("utf8");
  return JSON.parse(text);
}

// The size of one archive entry, read through a buffer of limit + 1 bytes: an entry past it answers limit + 1.
export function entrySize(file, path, limit) {
  try {
    return execFileSync("unzip", ["-p", file, path], { maxBuffer: limit + 1 }).length;
  } catch (e) {
    if (e && (e.code === "ENOBUFS" || e.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER")) return limit + 1;
    throw e;
  }
}

export function listEntries(file) {
  return execFileSync("unzip", ["-Z1", file], { maxBuffer: 16 * 1024 * 1024 })
    .toString("utf8")
    .split("\n")
    .filter((l) => l.length > 0);
}

// Streams `url` to `dest`, refusing once the running total passes `maxBytes` and aborting after `timeoutMs` without
// progress. Throws on any failure and leaves no file.
export async function download(url, dest, maxBytes = DEFAULT_MAX_DOWNLOAD, timeoutMs = 60000) {
  const ctl = new AbortController();
  let timer = setTimeout(() => ctl.abort(), timeoutMs);
  const touch = () => {
    clearTimeout(timer);
    timer = setTimeout(() => ctl.abort(), timeoutMs);
  };
  const out = createWriteStream(dest);
  let total = 0;
  try {
    const res = await fetch(url, { headers: { "Accept-Encoding": "identity" }, signal: ctl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    const declared = Number(res.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > maxBytes) {
      await res.body?.cancel();
      throw new Error(`download is larger than the ${maxBytes} byte cap`);
    }
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      touch();
      total += value.length;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error(`download is larger than the ${maxBytes} byte cap`);
      }
      if (!out.write(value)) await new Promise((r) => out.once("drain", r));
    }
    await new Promise((resolve, reject) => out.end((e) => (e ? reject(e) : resolve())));
  } catch (e) {
    out.destroy();
    await rm(dest, { force: true });
    throw ctl.signal.aborted ? new Error(`no progress for ${timeoutMs} ms`) : e;
  } finally {
    clearTimeout(timer);
  }
  return total;
}
