// Shared by the tests: scratch folders, zip fixtures built from a written pack.json, a local archive server.

import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

// A private scratch folder, removed when the test `t` ends.
export function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(), "rp-packs-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// Zips `manifest` as pack.json plus a file at each of `files`: a path (an empty file) or a
// [path, contents] pair; returns the archive's path.
export function makeArchive(dir, name, manifest, files = []) {
  const src = join(dir, `${name}-src`);
  mkdirSync(src, { recursive: true });
  writeFileSync(join(src, "pack.json"), JSON.stringify(manifest));
  for (const f of files) {
    const [path, contents] = Array.isArray(f) ? f : [f, ""];
    mkdirSync(dirname(join(src, path)), { recursive: true });
    writeFileSync(join(src, path), contents);
  }
  const out = join(dir, `${name}.rppack`);
  execFileSync("zip", ["-q", "-X", "-r", out, "."], { cwd: src });
  return out;
}

export function describeFile(file) {
  const bytes = readFileSync(file);
  return { sha256: createHash("sha256").update(bytes).digest("hex"), size: bytes.length };
}

// Serves {"/name": Buffer}, or {"/name": {chunked: Buffer}} sent with no content-length, {hang: true} (one chunk, never ends), or
// {trickle: n} (one byte every 50 ms, n times). Resolves {url(path), hits,
// close()}, where hits counts the requests per path.
export function serve(files) {
  return new Promise((resolve) => {
    const hits = {};
    const server = createServer((req, res) => {
      const path = req.url.split("?")[0];
      hits[path] = (hits[path] ?? 0) + 1;
      const f = files[path];
      if (!f) {
        res.statusCode = 404;
        return res.end();
      }
      if (f.status) {
        res.statusCode = f.status;
        return res.end();
      }
      if (f.hang) {
        res.write(Buffer.alloc(16));
        return;
      }
      if (f.trickle) {
        let n = 0;
        const tick = setInterval(() => {
          if (n++ < f.trickle) return res.write(Buffer.from([n]));
          clearInterval(tick);
          res.end();
        }, 50);
        res.on("close", () => clearInterval(tick));
        return;
      }
      if (f.chunked) {
        const half = Math.ceil(f.chunked.length / 2);
        res.write(f.chunked.subarray(0, half));
        return setTimeout(() => res.end(f.chunked.subarray(half)), 5);
      }
      res.setHeader("content-length", f.length);
      res.end(f);
    });
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({
        url: (p) => `http://127.0.0.1:${port}${p}`,
        hits,
        close: () => new Promise((r) => (server.closeAllConnections?.(), server.close(r))),
      });
    });
  });
}

export function runNode(script, args, env = {}) {
  const r = spawnSync(process.execPath, [join(ROOT, script), ...args], {
    env: { ...process.env, INDEX_SIGNING_KEY: "", ...env },
    encoding: "utf8",
  });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

export function writeEntry(packsDir, entry) {
  mkdirSync(packsDir, { recursive: true });
  writeFileSync(join(packsDir, `${entry.id}.json`), JSON.stringify(entry, null, 2));
}

export const goodEntry = () => ({
  id: "tsfix",
  name: "TS fixture",
  description: "a fixture",
  license: "MIT",
  source: "https://github.com/o/r",
  versions: [
    {
      version: "1.0.0",
      apiLevel: 4,
      archives: {
        "linux-x64": {
          url: "https://github.com/o/r/releases/download/v1.0.0/tsfix-1.0.0-linux-x64.rppack",
          sha256: "a".repeat(64),
          size: 10,
        },
      },
    },
  ],
});

// A version of pack `id` for the packs-ci tests: API level 6 unless `extra` says otherwise, and one archive per
// platform named, a release asset of https://github.com/o/<id>.
export function packVersion(id, version, extra = {}, platforms = ["linux-x64"]) {
  const archives = {};
  for (const p of platforms) {
    archives[p] = {
      url: `https://github.com/o/${id}/releases/download/v${version}/${id}-${version}.rppack`,
      sha256: "a".repeat(64),
      size: 10,
    };
  }
  return { version, apiLevel: 6, archives, ...extra };
}

// An entry of pack `id` whose source is https://github.com/o/<id>, holding `versions`.
export function packEntry(id, ...versions) {
  return { id, name: id, description: "a fixture", license: "MIT", source: `https://github.com/o/${id}`, versions };
}
