// Shared by the tests: scratch folders, zip fixtures built from a written pack.json, a local archive server.

import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

export function scratch() {
  return mkdtempSync(join(tmpdir(), "rp-packs-test-"));
}

// Zips `manifest` as pack.json plus empty files at each of `files` (paths inside the archive); returns the path.
export function makeArchive(dir, name, manifest, files = []) {
  const src = join(dir, `${name}-src`);
  mkdirSync(src, { recursive: true });
  writeFileSync(join(src, "pack.json"), JSON.stringify(manifest));
  for (const f of files) {
    mkdirSync(dirname(join(src, f)), { recursive: true });
    writeFileSync(join(src, f), "");
  }
  const out = join(dir, `${name}.rppack`);
  execFileSync("zip", ["-q", "-X", "-r", out, "."], { cwd: src });
  return out;
}

export function describeFile(file) {
  const bytes = readFileSync(file);
  return { sha256: createHash("sha256").update(bytes).digest("hex"), size: bytes.length };
}

// Serves {"/name": Buffer}; resolves {url(path), close()}.
export function serve(files) {
  return new Promise((resolve) => {
    const server = createServer((req, res) => {
      const body = files[req.url];
      if (!body) {
        res.statusCode = 404;
        return res.end();
      }
      res.setHeader("content-length", body.length);
      res.end(body);
    });
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({ url: (p) => `http://127.0.0.1:${port}${p}`, close: () => new Promise((r) => (server.closeAllConnections?.(), server.close(r))) });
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
