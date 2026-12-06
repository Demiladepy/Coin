// Assemble the deployed site: the owner dashboard as static files under
// /owner, everything else served by the shop function in api/index.js.
//
//   node scripts/build-site.mjs
//
// Run after `pnpm -r build`. The owner app is built a second time here with
// base=/owner/ so its asset URLs are right under the sub-path.

import { execSync } from "node:child_process";
import { cpSync, mkdirSync, rmSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = resolve(REPO, "public");
const APP = resolve(REPO, "apps/owner-app");

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

console.log("building the owner app for /owner");
execSync("pnpm exec vite build --base=/owner/", { cwd: APP, stdio: "inherit" });

const dist = resolve(APP, "dist");
if (!existsSync(dist)) throw new Error("owner app did not build");
cpSync(dist, resolve(OUT, "owner"), { recursive: true });

console.log(`site assembled in ${OUT}`);
