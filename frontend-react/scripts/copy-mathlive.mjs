// MathLive loads its fonts and keypress sounds at runtime from a directory.
// Copy them from node_modules into public/ so the app serves them itself
// (no CDN: the app works offline). Runs before `vite` and `vite build`.
import { cpSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = join(root, "node_modules", "mathlive");
const dest = join(root, "public", "mathlive");
mkdirSync(dest, { recursive: true });
for (const dir of ["fonts", "sounds"]) cpSync(join(src, dir), join(dest, dir), { recursive: true });
console.log("mathlive: fonts and sounds copied to public/mathlive");
