// A tiny .env reader, shared by the scripts that have to run from a clean
// clone. Not dotenv: a dependency for twelve lines of parsing is a dependency
// that can be published over.
//
// The real environment wins, so a shell, CI or a deployment platform can
// override the file without editing it.
import { readFileSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

export const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export function env() {
  const merged = { ...process.env };
  const path = resolve(REPO, ".env");
  if (!existsSync(path)) return merged;
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)$/.exec(line);
    if (m === null) continue;
    if (merged[m[1]] === undefined || merged[m[1]] === "") {
      merged[m[1]] = m[2].replace(/^["']|["']$/g, "").trim();
    }
  }
  return merged;
}
