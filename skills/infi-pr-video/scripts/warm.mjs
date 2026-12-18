// Warm a cold dev server so recording doesn't film (or time out on) first compiles:
//   node warm.mjs --port 3111 [--site <id>] [--paths /,/products/x,@/admin/preview] [--no-login]
//
// Paths are on the clip origin (config `origin`), or on the bare host when they start with `@`
// (`@/x` → config `admin`, http://localhost:<port>/x by default). The config's `warm.paths` are
// always loaded; `--paths` adds to them.
//
// Loads the plain paths first, then signs in (config `login`, if there is one and --no-login isn't
// given) and loads the paths that need a session (those starting with one of `warm.authPrefixes`),
// in the recording browser. A path that fails is reported and skipped. Dev servers compile each
// route on first hit, which can take a minute on a fresh worktree. Run it in the background right
// after starting the servers, while you write the story.
import { launch } from "./recorder.mjs";
import { playwright } from "./deps.mjs";
import { args, CONFIG } from "./lib.mjs";

const a = args();
const port = Number(a.port);
if (!port) throw new Error("--port is required");
const site = a.site || CONFIG.site;
const origin = CONFIG.origin({ port, site, server: "pr" });
const admin = CONFIG.admin({ port, site, server: "pr" });
const paths = [
  ...new Set([
    ...(CONFIG.warm.paths || ["/"]),
    ...(a.paths ? String(a.paths).split(",") : []),
  ]),
];
const prefixes = CONFIG.warm.authPrefixes || [];

const { browser, page } = await launch();
const t0 = Date.now();
const lap = (label, t) =>
  console.log(`  ${label}: ${((Date.now() - t) / 1000).toFixed(1)}s`);
// Paths behind a login come after it; plain paths come first, so a login that won't open doesn't
// hold them up.
const needsLogin = (p) =>
  prefixes.some((x) => p.replace(/^@/, "").startsWith(x));
const warmPaths = async (list) => {
  // One failing path (a redirect, a 500, a timeout) doesn't stop the others from warming.
  for (const p of list) {
    const t = Date.now();
    const target = p.startsWith("@") ? `${admin}${p.slice(1)}` : `${origin}${p}`;
    try {
      const res = await page.goto(target, {
        waitUntil: "load",
        timeout: 180_000,
      });
      lap(`${p} → ${res?.status()}`, t);
    } catch (e) {
      console.warn(`  ⚠ ${p}: ${e.message.split("\n")[0]}`);
    }
  }
};
try {
  await warmPaths(paths.filter((p) => !needsLogin(p)));
  if (CONFIG.login && !a["no-login"]) {
    const t = Date.now();
    const { expect } = await playwright();
    try {
      for (let attempt = 1; ; attempt++) {
        try {
          await CONFIG.login({ page, origin, admin, site, port, expect });
          break;
        } catch (e) {
          if (attempt >= 3) throw e;
        }
      }
      // Panels and frames behind the login often compile separately; give them a moment.
      await page.waitForTimeout(3000);
      lap("login", t);
    } catch (e) {
      console.warn(`  ⚠ login didn't work: ${e.message.split("\n")[0]}`);
    }
  }
  await warmPaths(paths.filter(needsLogin));
  console.log(`Warm in ${((Date.now() - t0) / 1000).toFixed(0)}s: ${origin}`);
} finally {
  await browser.close();
}
