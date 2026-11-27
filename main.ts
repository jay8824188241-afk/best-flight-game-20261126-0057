// Skyline Runway — make.fun entrypoint (Node 22, stdlib only).
// Copies the game, screenshots and dossier into $MAKEFUN_OUTPUT_DIR
// deterministically and writes a manifest.json with SHA-256 hashes.
//
//   MAKEFUN_OUTPUT_DIR=<dir> node main.ts
//
// If MAKEFUN_OUTPUT_DIR is unset, output goes to ./entry-output.

import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = dirname(fileURLToPath(import.meta.url));
const OUT = resolve(process.env.MAKEFUN_OUTPUT_DIR ?? join(process.cwd(), "entry-output"));

// Every file that belongs to the entry, in fixed order.
const FILES: string[] = [
  "index.html",
  "game.js",
  "style.css",
  "DOSSIER.md",
  "README.md",
  "LICENSE",
  "package.json",
  "main.ts",
  "screenshots/shot-cockpit.png",
  "screenshots/shot-chase.png",
  "screenshots/shot-runway.png",
];

function sha256(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function main(): void {
  for (const rel of FILES) {
    const src = join(ROOT, rel);
    if (!existsSync(src)) {
      throw new Error(`missing entry file: ${rel}`);
    }
  }

  mkdirSync(OUT, { recursive: true });
  mkdirSync(join(OUT, "screenshots"), { recursive: true });

  const manifest: { file: string; sha256: string; bytes: number }[] = [];
  for (const rel of FILES) {
    const src = join(ROOT, rel);
    const dst = join(OUT, rel);
    mkdirSync(dirname(dst), { recursive: true });
    copyFileSync(src, dst);
    manifest.push({
      file: rel,
      sha256: sha256(dst),
      bytes: statSync(dst).size,
    });
  }

  // Deterministic manifest: sorted by file, no timestamps.
  manifest.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
  const manifestText = JSON.stringify(
    { entry: "best-flight-game-20261126-0057", game: "Skyline Runway", files: manifest },
    null,
    2,
  ) + "\n";
  writeFileSync(join(OUT, "manifest.json"), manifestText, "utf8");

  console.log(`entry written to ${OUT} (${manifest.length} files + manifest.json)`);
  for (const m of manifest) {
    console.log(`  ${m.file}  ${m.bytes} bytes  sha256:${m.sha256.slice(0, 16)}…`);
  }
}

main();
