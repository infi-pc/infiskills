// Record the story's clips: node record.mjs [--pr N] [--port 3111] [--base-port 3112] [--only a,b] [--force]
//
// Each clip is <workdir>/clips/<id>.mjs:
//   export const meta = { server: "pr" | "base", locale: "en-US", covers: ["components/foo/**"] };
//   export async function prepare({ page, origin, admin, login, fresh, hold, expect }) {}  // off camera
//   export default async function ({ page, rec, origin, login, expect }) {}  // on camera
//   export async function cleanup({ page, origin, login }) {}                // always runs
// Every function also gets the project's own helpers (config `helpers`, e.g. an `api` or `trpc`
// call). `origin` and `login` come from the project config too (config.mjs, references/adapter.md).
//
// Without --only it records the clips that are stale (lib.mjs clipStaleness; build.mjs warns about
// the same clips): never recorded, script changed, a doubt noted when it was shot, or a file it
// covers changed since. It never refuses to record. When footage may not show HEAD (a `pr` server
// from another checkout, a `base` server that isn't at the merge base with the PR's base branch,
// uncommitted changes the dev server would serve), it warns with the details and notes a short
// reason in meta.json (`doubt`, which the PR comment shows), so the clip stays stale until it's
// re-recorded cleanly.
// Mock-up pages served from the video's own folder (<workdir>/…) count as HEAD.
// Clips may share helpers: clips/_*.mjs files aren't clips (clips import them).
// Each clip gets footage/<id>/footage.mp4, events.json, meta.json and sheet.jpg (a frame per mark).
import fs from "node:fs";
import path from "node:path";
import { holdRequests, launch, Recorder } from "./recorder.mjs";
import { playwright } from "./deps.mjs";
import { command } from "./config.mjs";
import {
  args,
  CONFIG,
  clipIds,
  clipScriptHash,
  clipStaleness,
  prBase,
  prNumber,
  readStory,
  sh,
  sheet,
  workdir,
} from "./lib.mjs";

const a = args();
const pr = prNumber(a);
const dir = workdir(pr);
const story = readStory(dir);
const site = story.site ?? CONFIG.site;
const ports = {
  pr: Number(a.port || story.port),
  base: Number(a["base-port"] || story.basePort),
};

const clipDir = path.join(dir, "clips");
const base = prBase(a, pr);
const all = clipIds(dir);
const only = a.only ? String(a.only).split(",") : null;
const todo = all.filter((id) => {
  if (only) return only.includes(id);
  if (a.force) return true;
  const why = clipStaleness(dir, id, base);
  if (why) console.log(`${id}: ${why}`);
  return Boolean(why);
});
if (only)
  for (const id of only)
    if (!all.includes(id)) throw new Error(`No clip script clips/${id}.mjs`);
if (!todo.length) {
  console.log(
    "All clips are up to date (pass --force or --only to re-record).",
  );
  process.exit(0);
}

/** Who is serving a port: the dev server's working directory, so a clip never films the wrong checkout. */
function serverCwd(port) {
  try {
    const pid = sh("lsof", [
      "-nP",
      `-iTCP:${port}`,
      "-sTCP:LISTEN",
      "-t",
    ]).split("\n")[0];
    return sh("lsof", ["-a", "-p", pid, "-d", "cwd", "-Fn"])
      .split("\n")
      .find((l) => l.startsWith("n"))
      ?.slice(1);
  } catch {
    return null;
  }
}

const top = fs.realpathSync(sh("git", ["rev-parse", "--show-toplevel"]));
const localHead = sh("git", ["rev-parse", "HEAD"]);
const mergeBase = (() => {
  try {
    return sh("git", ["merge-base", base, "HEAD"]);
  } catch {
    return null;
  }
})();
const inside = (p, parent) => p === parent || p.startsWith(parent + path.sep);

/**
 * The commit a clip's footage shows, and a doubt when it may not be this PR at HEAD (or, for
 * `base` clips, the PR's base at the merge base): `doubt` is a short reason for the PR comment,
 * `detail` what to do about it, for the console only (local paths stay off the PR). Never throws.
 */
function provenance(meta, port, cwd) {
  const real = fs.realpathSync(cwd);
  // A mock-up page served from the video's own folder shows what the story says HEAD does.
  if (inside(real, fs.realpathSync(dir))) return { sha: localHead };
  let at = null;
  let root = null;
  try {
    at = sh("git", ["rev-parse", "HEAD"], { cwd });
    root = fs.realpathSync(
      sh("git", ["rev-parse", "--show-toplevel"], { cwd }),
    );
  } catch {}
  const branch = base.replace(/^origin\//, "");
  if (meta.server === "base") {
    if (!mergeBase || at !== mergeBase)
      return {
        sha: at,
        doubt: `the before footage wasn't filmed at the merge base with ${branch}`,
        detail: `the base server on :${port} runs ${cwd} at ${at?.slice(0, 7) ?? "no git checkout"}, not the merge base ${mergeBase?.slice(0, 7) ?? "(none found)"} with ${base}; start it from \`node status.mjs --merge-base\``,
      };
    return { sha: at };
  }
  if (root !== top)
    return {
      sha: at,
      doubt: "filmed from another checkout's dev server, not this PR's",
      detail: `:${port} is served from ${cwd}, not this checkout (${top}); start this checkout's own server (${command(CONFIG.dev.start, { port })}) to film HEAD`,
    };
  const dirty = sh("git", ["diff", "--name-only", "HEAD"]);
  if (dirty) {
    const files = dirty.split("\n").join(", ");
    return {
      sha: localHead,
      doubt: `filmed with uncommitted changes to ${files}`,
      detail: `this checkout has uncommitted changes to ${files}, which the dev server filmed instead of HEAD; commit them or set them aside, then record again`,
    };
  }
  return { sha: localHead };
}

/**
 * Sign in with the project's `login` (config). A cold dev server compiles on first hit and may
 * reload the page mid-way, so it gets a second try. Without a configured login it does nothing.
 */
let warnedNoLogin = false;
async function login(page, ctx) {
  if (!CONFIG.login) {
    if (!warnedNoLogin)
      console.log("  login(): no login in the project config, nothing to do");
    warnedNoLogin = true;
    return;
  }
  for (let attempt = 1; ; attempt++) {
    try {
      return await CONFIG.login(ctx);
    } catch (e) {
      if (attempt >= 2) throw e;
      console.log(`  login retry (${e.message.split("\n")[0]})`);
    }
  }
}

/**
 * Open a page you just created or published. A dev server's cache may serve the previous result
 * once and refresh in the background, so a new page can 404 (or show old content) on first load.
 * Reloads until the response is OK and `ready` (a locator, optional) is visible.
 */
async function fresh(page, url, ready) {
  for (let attempt = 1; ; attempt++) {
    const res = await page.goto(url, { waitUntil: "load", timeout: 120_000 });
    const ok =
      res &&
      res.status() < 400 &&
      // Waits for `ready` rather than checking it at `load`: an SPA may mount its content
      // seconds after the document loads.
      (!ready ||
        (await ready.waitFor({ state: "visible", timeout: 20_000 }).then(
          () => true,
          () => false,
        )));
    if (ok) return res;
    if (attempt >= 5)
      throw new Error(
        `fresh(${url}): still ${res?.status()} after ${attempt} loads`,
      );
    await page.waitForTimeout(1000);
  }
}

const { expect } = await playwright();
let failed = 0;
for (const id of todo) {
  const file = path.join(clipDir, `${id}.mjs`);
  const mod = await import(`${file}?v=${Date.now()}`);
  const meta = { server: "pr", locale: "en-US", ...(mod.meta || {}) };
  const port = ports[meta.server];
  if (!port)
    throw new Error(
      `clip ${id}: no port for server "${meta.server}" (--port / --base-port)`,
    );
  const cwd = serverCwd(port);
  if (!cwd)
    throw new Error(
      `clip ${id}: nothing listens on :${port}. Start the ${meta.server} dev server first.`,
    );
  const clipSite = meta.site ?? site;
  const origin = CONFIG.origin({ port, site: clipSite, server: meta.server });
  const admin = CONFIG.admin({ port, site: clipSite, server: meta.server });
  const { sha, doubt, detail } = provenance(meta, port, cwd);
  console.log(
    `\n▶ ${id}  (${meta.server} server :${port}, ${cwd}, ${sha?.slice(0, 7) ?? "no commit"})`,
  );
  if (doubt) console.warn(`  ⚠ ${id} may not show HEAD: ${detail}`);

  const out = path.join(dir, "footage", id);
  const { browser, page } = await launch({
    locale: meta.locale,
    timezoneId: meta.timezoneId,
    liveHost: meta.liveHost ?? story.liveHost,
  });
  page.setDefaultTimeout(45_000);
  const common = { page, origin, admin, site: clipSite, port, expect };
  const ctx = {
    ...common,
    login: (o = origin) => login(page, { ...common, origin: o }),
    fresh: (url, ready) => fresh(page, url, ready),
    hold: (pattern) => holdRequests(page, pattern),
  };
  // The project's own helpers (an API or tRPC call, a seed function), built per clip.
  Object.assign(ctx, (await CONFIG.helpers?.(ctx)) || {});
  const t0 = Date.now();
  try {
    await mod.prepare?.(ctx);
    const rec = new Recorder(page, out);
    await rec.start();
    await mod.default({ ...ctx, rec });
    await rec.stop();
    const ev = JSON.parse(
      fs.readFileSync(path.join(out, "events.json"), "utf8"),
    );
    const marks = ev.events.filter((e) => e.name !== "start");
    await sheet(
      path.join(out, "footage.mp4"),
      [0.3, ...marks.map((e) => e.t)],
      path.join(out, "sheet.jpg"),
      ["start", ...marks.map((e) => `${e.name} ${e.t.toFixed(1)}s`)],
    );
    // Written last: a clip only counts as recorded once everything above succeeded.
    fs.writeFileSync(
      path.join(out, "meta.json"),
      JSON.stringify(
        {
          id,
          server: meta.server,
          sha,
          scriptHash: clipScriptHash(dir, id),
          // doubt goes in the PR comment; detail (local paths, the fix) only in status and build.
          ...(doubt ? { doubt, detail } : {}),
          covers: meta.covers || [],
          recordedAt: new Date().toISOString(),
          duration: ev.duration,
        },
        null,
        1,
      ),
    );
    console.log(
      `✔ ${id}: ${ev.duration.toFixed(1)}s of footage in ${((Date.now() - t0) / 1000).toFixed(0)}s → ${out}/sheet.jpg`,
    );
  } catch (e) {
    failed++;
    console.error(`✖ ${id}: ${e.message.split("\n").slice(0, 6).join("\n")}`);
    await page
      .screenshot({ path: path.join(dir, `failed-${id}.png`) })
      .catch(() => {});
    console.error(
      `  screenshot of the failure: ${path.join(dir, `failed-${id}.png`)}`,
    );
  } finally {
    // An open dialog or menu would swallow the clean-up's clicks.
    await page.keyboard.press("Escape").catch(() => {});
    await page.keyboard.press("Escape").catch(() => {});
    await mod
      .cleanup?.(ctx)
      .catch((e) => console.error(`  cleanup failed for ${id}: ${e.message}`));
    await browser.close();
  }
}
process.exit(failed ? 1 : 0);
