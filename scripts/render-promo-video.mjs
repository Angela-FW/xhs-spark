#!/usr/bin/env node
/**
 * Free promo slideshow via ffmpeg-static (no Homebrew / paid APIs).
 * Usage: npm run video:promo
 */
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const ffmpegPath = require("ffmpeg-static");

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
const inputDir = path.join(root, "public", "xhs-promo");
const outDir = path.join(root, "out");
const outFile = path.join(outDir, "xhs-promo-demo.mp4");

const SLIDE_SEC = 2.2;
const FADE_SEC = 0.45;
const FPS = 30;
const WIDTH = 1080;
const HEIGHT = 1440;

const images = fs
  .readdirSync(inputDir)
  .filter((f) => /^\d{2}-.+\.(jpe?g|png)$/i.test(f))
  .sort();

if (images.length === 0) {
  console.error(`No images found in ${inputDir}`);
  process.exit(1);
}

fs.mkdirSync(outDir, { recursive: true });

const inputs = images.flatMap((name) => [
  "-loop",
  "1",
  "-t",
  String(SLIDE_SEC),
  "-i",
  path.join(inputDir, name),
]);

const n = images.length;
const scalePads = images
  .map(
    (_, i) =>
      `[${i}:v]scale=${WIDTH}:${HEIGHT}:force_original_aspect_ratio=decrease,` +
      `pad=${WIDTH}:${HEIGHT}:(ow-iw)/2:(oh-ih)/2:color=black,` +
      `setsar=1,fps=${FPS},format=yuv420p[v${i}]`,
  )
  .join(";");

let filter = scalePads;
let last = "v0";
if (n === 1) {
  filter += `;[${last}]null[vout]`;
} else {
  for (let i = 1; i < n; i++) {
    const offset = (SLIDE_SEC - FADE_SEC) * i;
    const out = i === n - 1 ? "vout" : `x${i}`;
    filter += `;[${last}][v${i}]xfade=transition=fade:duration=${FADE_SEC}:offset=${offset}[${out}]`;
    last = out;
  }
}

const args = [
  "-y",
  ...inputs,
  "-filter_complex",
  filter,
  "-map",
  "[vout]",
  "-c:v",
  "libx264",
  "-preset",
  "medium",
  "-crf",
  "20",
  "-pix_fmt",
  "yuv420p",
  "-movflags",
  "+faststart",
  outFile,
];

console.log(`Rendering ${n} slides → ${outFile}`);
const result = spawnSync(ffmpegPath, args, { stdio: "inherit" });
if (result.status !== 0) {
  process.exit(result.status ?? 1);
}

const { size } = fs.statSync(outFile);
console.log(`Done: ${outFile} (${(size / 1024 / 1024).toFixed(2)} MB)`);
