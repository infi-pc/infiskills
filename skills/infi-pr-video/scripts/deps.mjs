// Playwright, resolved from the project (the scripts run from its root), not from this skill's
// folder: a skill installed in ~/.claude/skills has no node_modules of its own. Falls back to a
// copy installed next to the skill (`npm i playwright @playwright/test` in the skill folder).
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { REPO } from "./config.mjs";

const SKILL_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function resolve(name) {
  for (const from of [REPO, process.cwd(), SKILL_DIR]) {
    try {
      // createRequire wants a file path; package.json need not exist.
      return createRequire(path.join(from, "package.json")).resolve(name);
    } catch {}
  }
  return null;
}

let cached;
/** { chromium, expect }: from @playwright/test (which has both), else playwright + playwright/test. */
export async function playwright() {
  if (cached) return cached;
  for (const [runner, browser] of [
    ["@playwright/test", "@playwright/test"],
    ["playwright/test", "playwright"],
  ]) {
    const r = resolve(runner);
    const b = resolve(browser);
    if (!r || !b || !fs.existsSync(r)) continue;
    // CommonJS packages: their exports may only be on `default`.
    const [rm, bm] = await Promise.all([
      import(pathToFileURL(r).href),
      import(pathToFileURL(b).href),
    ]);
    const expect = rm.expect ?? rm.default?.expect;
    const chromium = bm.chromium ?? bm.default?.chromium;
    if (expect && chromium) return (cached = { expect, chromium });
  }
  throw new Error(
    `Playwright isn't installed in ${REPO}. Add it as a dev dependency (e.g. \`pnpm add -D @playwright/test\`), or install it next to the skill: \`npm i --prefix ${SKILL_DIR} @playwright/test\`.`,
  );
}
