// Assemble the deployed site: the owner dashboard as static files under
// /owner, everything else served by the shop function in api/index.js.
//
//   node scripts/build-site.mjs
//
// Run after `pnpm -r build`. The owner app is built a second time here with
// base=/owner/ so its asset URLs are right under the sub-path.

import { execSync } from "node:child_process";
import { createRequire } from "node:module";
import { cpSync, mkdirSync, rmSync, existsSync, readdirSync } from "node:fs";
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

// The function, bundled into one self-contained file.
//
// Two reasons, both learned the hard way on the first deploy. The repository
// root has no "type": "module", so an ESM api/index.js is parsed as CommonJS
// and dies before it runs. And pnpm's symlinked node_modules defeats Vercel's
// import tracing, so workspace packages go missing at runtime. Bundling
// removes both problems: what ships is one file with no resolution left to do.
//
// api/_shop.mjs is the source. Vercel ignores files beginning with an
// underscore, so only the bundle below becomes a function.
console.log("bundling the shop function");
execSync(
  "pnpm exec esbuild api/_shop.mjs --bundle --platform=node --target=node22 " +
    "--format=cjs --outfile=api/index.js --log-level=warning",
  { cwd: REPO, stdio: "inherit" },
);

// Cedar ships its policy engine as WebAssembly and loads it by a path
// relative to the calling module, so bundling leaves a reference to a file
// that is not there, so it is copied beside the bundle.
//
// Finding it is the awkward part. @cedar-policy/cedar-wasm declares an
// "exports" map that exposes neither the nodejs subpath nor package.json, so
// require.resolve cannot reach the file at all; and a require rooted at the
// repository fails on a clean pnpm install, because a transitive dependency
// is not linked at the root. That is pnpm working as designed, and it is why
// the first Vercel build failed here while a local run did not.
//
// So the path comes from the filesystem: pnpm always links a package's own
// dependencies under its node_modules, which is stable across installs even
// though the store path underneath is not.
const cedar = resolve(
  REPO,
  "packages/policy/node_modules/@cedar-policy/cedar-wasm/nodejs/cedar_wasm_bg.wasm",
);
if (!existsSync(cedar)) throw new Error(`cedar wasm not found at ${cedar}`);
cpSync(cedar, resolve(REPO, "api", "cedar_wasm_bg.wasm"));
console.log("copied cedar_wasm_bg.wasm beside the function");

// Concordium's SDK does the same thing: @concordium/rust-bindings loads
// index_bg.wasm with `path.join(__dirname, ...)`, and after bundling
// __dirname is api/, so the file has to be there too. The name is fixed by
// wasm-bindgen, which is why it is not namespaced like Cedar's.
//
// Finding it is worse than Cedar's case. rust-bindings is a transitive
// dependency, so pnpm links it nowhere near the root, and the store directory
// that holds it carries a dependency-graph hash in its name — stable for a
// given lockfile, not something to hard-code. Its "exports" map also hides
// the file, so require.resolve is no help either.
//
// So the store is read: pnpm names each directory `<package>@<version>`,
// possibly with that hash suffix, and the package sits underneath unchanged.
const store = resolve(REPO, "node_modules/.pnpm");
const dir = readdirSync(store).find((name) => name.startsWith("@concordium+rust-bindings@"));
if (dir === undefined) throw new Error(`no @concordium/rust-bindings under ${store}`);
const bindings = resolve(
  store,
  dir,
  "node_modules/@concordium/rust-bindings/lib/dapp/node/cjs/index_bg.wasm",
);
if (!existsSync(bindings)) throw new Error(`concordium wasm not found at ${bindings}`);
cpSync(bindings, resolve(REPO, "api", "index_bg.wasm"));
console.log("copied index_bg.wasm beside the function");

console.log(`site assembled in ${OUT}`);
