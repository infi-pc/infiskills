// Shared helpers for the infi-pr-video scripts.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { CONFIG, override } from "./config.mjs";

export { CONFIG };

export const SKILL_DIR = path.resolve(
  path.dirname(new URL(import.meta.url).pathname),
  "..",
);
export const HOME =
  process.env.INFI_PR_VIDEO_HOME ||
  path.join(os.homedir(), ".cache/infi-pr-video");

/**
 * Two voices, podcast style: the host asks what a reviewer would ask, the dev answers. Ids, names,
 * model and per-voice settings come from the project config (config.mjs has the defaults).
 */
export const VOICES = CONFIG.voices;
export const TTS_MODEL = CONFIG.ttsModel;
/** Words the voices get wrong, respelled for speech only (config `pronounce`). */
export const PRONOUNCE = CONFIG.pronounce || [];
export const forSpeech = (text) =>
  PRONOUNCE.reduce((t, [re, say]) => t.replace(re, say), text);

export function args(argv = process.argv.slice(2)) {
  // --help / -h: print the script's header comment (its usage) and stop, before any real work.
  if (argv.includes("--help") || argv.includes("-h")) {
    const head = [];
    for (const line of fs.readFileSync(process.argv[1], "utf8").split("\n")) {
      if (!line.startsWith("//")) break;
      head.push(line.replace(/^\/\/ ?/, ""));
    }
    console.log(head.join("\n") || "No usage notes in this script.");
    process.exit(0);
  }
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const [k, v] = a.slice(2).split("=");
      if (v !== undefined) out[k] = v;
      else if (argv[i + 1] && !argv[i + 1].startsWith("--")) out[k] = argv[++i];
      else out[k] = true;
    } else out._.push(a);
  }
  return out;
}

export function sh(cmd, argv, opts = {}) {
  return execFileSync(cmd, argv, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    ...opts,
  }).trim();
}

/**
 * The PR this checkout belongs to: --pr, else `gh pr view` on the current branch, else the open
 * PR containing this commit (a detached checkout of someone else's PR), preferring the one whose
 * head it is. Closed PRs never count: a commit already on the default branch names the PR that
 * merged it.
 */
export function prNumber(a) {
  if (a.pr) return Number(a.pr);
  try {
    return Number(
      sh("gh", ["pr", "view", "--json", "number", "--jq", ".number"]),
    );
  } catch {}
  try {
    const head = sh("git", ["rev-parse", "HEAD"]);
    const n = sh("gh", [
      "api",
      `repos/{owner}/{repo}/commits/${head}/pulls`,
      "--jq",
      `[.[] | select(.state == "open")] | (map(select(.head.sha == "${head}"))[0] // .[0]) | .number // empty`,
    ]);
    if (n) return Number(n);
  } catch {}
  throw new Error("No PR for this checkout. Pass --pr <number>.");
}

/**
 * The repository's default branch as a remote ref (origin/main, …): origin/HEAD, else GitHub's
 * defaultBranchRef, else origin/main.
 */
let defaultBranch;
export function defaultBase() {
  if (defaultBranch) return defaultBranch;
  try {
    return (defaultBranch = sh("git", [
      "symbolic-ref",
      "--short",
      "refs/remotes/origin/HEAD",
    ]));
  } catch {}
  try {
    const name = sh("gh", [
      "repo",
      "view",
      "--json",
      "defaultBranchRef",
      "--jq",
      ".defaultBranchRef.name",
    ]);
    if (name) return (defaultBranch = `origin/${name}`);
  } catch {}
  return (defaultBranch = "origin/main");
}

/**
 * The branch the PR merges into, as a ref the diff can start from: --base, else the PR's own base
 * (a PR stacked on a feature branch diffs against that branch, not the default branch), else the
 * repository's default branch.
 */
export function prBase(a, pr) {
  if (a.base) return a.base;
  try {
    const name = sh("gh", [
      "pr",
      "view",
      String(pr ?? prNumber(a)),
      "--json",
      "baseRefName",
      "--jq",
      ".baseRefName",
    ]);
    if (name) return `origin/${name}`;
  } catch {}
  return defaultBase();
}

/**
 * The clips in a video: every clips/*.mjs except helpers, which start with `_` (clips import
 * them, e.g. `import { stage } from "./_stage.mjs"`).
 */
export function clipIds(dir) {
  const clipDir = path.join(dir, "clips");
  return fs.existsSync(clipDir)
    ? fs
        .readdirSync(clipDir)
        .filter((f) => f.endsWith(".mjs") && !f.startsWith("_"))
        .map((f) => f.slice(0, -4))
        .sort()
    : [];
}

/** A clip script's hash, helpers included: editing a shared `_*.mjs` makes every clip stale. */
export function clipScriptHash(dir, id) {
  const clipDir = path.join(dir, "clips");
  const helpers = fs
    .readdirSync(clipDir)
    .filter((f) => f.startsWith("_") && f.endsWith(".mjs"))
    .sort();
  // Without helpers, the plain file hash: clips recorded before helpers existed stay current.
  if (!helpers.length) return fileHash(path.join(clipDir, `${id}.mjs`));
  return hash(
    [`${id}.mjs`, ...helpers]
      .map((f) => `${f}\n${fs.readFileSync(path.join(clipDir, f), "utf8")}`)
      .join("\n"),
  );
}

export function workdir(pr) {
  const dir = path.join(HOME, `pr-${pr}`);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function readStory(dir) {
  const file = path.join(dir, "story.json");
  if (!fs.existsSync(file)) throw new Error(`No story yet: ${file}`);
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

/** Repo .env / .env.local values (without overriding the real environment). */
export function loadEnv(repo = process.cwd()) {
  for (const name of [".env.local", ".env"]) {
    const file = path.join(repo, name);
    if (!fs.existsSync(file)) continue;
    for (const line of fs.readFileSync(file, "utf8").split("\n")) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (!m || process.env[m[1]] !== undefined) continue;
      process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2");
    }
  }
}

/** `**` any path, `*` within one segment; a glob without `*` also matches everything under it. */
export function globToRegExp(glob) {
  const esc = glob.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  const body = esc
    .replace(/\*\*\/?/g, "\u0000")
    .replace(/\*/g, "[^/]*")
    .replace(/\u0000/g, ".*");
  return new RegExp(`^${body}${glob.includes("*") ? "" : "(/.*)?"}$`);
}
export const matches = (file, globs = []) =>
  globs.some((g) => globToRegExp(g).test(file));

/** Lockfiles and generated migrations: diffstats.mjs counts these apart. */
export const LOCKFILES = [
  "**/pnpm-lock.yaml",
  "**/package-lock.json",
  "**/npm-shrinkwrap.json",
  "**/yarn.lock",
  "**/bun.lock",
  "**/bun.lockb",
];
export const MIGRATIONS = ["**/migrations/**", "db/migrate/**"];
export const TEST_FILES = [
  "**/*.test.*",
  "**/*.spec.*",
  "**/__tests__/**",
  "**/__test__/**",
  "test/**",
  "tests/**",
  "e2e/**",
  "playwright/**",
  "cypress/**",
  "vitest.config.*",
  "jest.config.*",
  "playwright*.config.*",
];
/** Files that never reach production: a PR made only of these needs no video. */
export const NO_PRODUCTION = [
  "**/*.md",
  ".agents/**",
  ".claude/**",
  ".codex/**",
  ".cursor/**",
  "docs/**",
  ".github/**",
  ".vscode/**",
  ".gitignore",
  ".editorconfig",
  "LICENSE*",
];
export const UI_FILES = [
  "**/*.tsx",
  "**/*.jsx",
  "**/*.vue",
  "**/*.svelte",
  "**/*.astro",
  "**/*.html",
  "**/*.css",
  "**/*.scss",
  "**/*.sass",
  "**/*.less",
  "components/**",
  "pages/**",
  "public/**",
];

/**
 * What a changed file means for a PR, first match wins: [kind, label, globs]. "none" never reaches
 * production (no video needed for a PR made only of these); a project's PR-prep skill can import
 * this too. The project config overrides any kind's globs (`classify.kinds`).
 */
const K = CONFIG.classify?.kinds || {};
export const KINDS = [
  ["none", "no production effect", override(NO_PRODUCTION, K.none)],
  ["tests", "tests", override(TEST_FILES, K.tests)],
  [
    "i18n",
    "translations",
    override(["**/locales/**", "**/*.po", "**/*.pot", "**/*.xliff"], K.i18n),
  ],
  [
    "data",
    "database",
    override(
      [
        ...MIGRATIONS,
        "prisma/**",
        "**/schema.prisma",
        "drizzle/**",
        "db/schema.*",
        "**/*.sql",
      ],
      K.data,
    ),
  ],
  ["visual", "renders UI", override(UI_FILES, K.visual)],
  ["server", "server / logic", ["**"]],
];
export const kindOf = (f) => KINDS.find(([, , g]) => matches(f, g));

export const hash = (text) =>
  crypto.createHash("sha1").update(text).digest("hex");
export const fileHash = (file) => hash(fs.readFileSync(file));

export function duration(file) {
  return Number(
    sh("ffprobe", [
      "-v",
      "error",
      "-show_entries",
      "format=duration",
      "-of",
      "csv=p=0",
      file,
    ]),
  );
}

/**
 * A labelled contact sheet (3 per row) of `file` at `times` → `out` (jpg), drawn in the headless
 * browser. `width` is each frame's width: the final video's sheet uses 640, about the size of
 * GitHub's player, so what's unreadable there is unreadable on the PR too.
 */
export async function sheet(
  file,
  times,
  out,
  labels = [],
  { width = 800 } = {},
) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "prv-sheet-"));
  const len = duration(file);
  const cells = times.map((t, i) => {
    const jpg = path.join(tmp, `${String(i).padStart(3, "0")}.jpg`);
    const at = Math.min(Math.max(0, t), Math.max(0, len - 0.05));
    execFileSync("ffmpeg", [
      "-v",
      "error",
      "-y",
      "-ss",
      String(at),
      "-i",
      file,
      "-frames:v",
      "1",
      "-vf",
      `scale=${width}:-2`,
      "-q:v",
      "3",
      jpg,
    ]);
    const src = `data:image/jpeg;base64,${fs.readFileSync(jpg).toString("base64")}`;
    const label = String(labels[i] ?? `${at.toFixed(1)}s`).replace(/[<&]/g, "");
    return `<figure><img src="${src}"><figcaption>${label}</figcaption></figure>`;
  });
  const { launch } = await import("./recorder.mjs");
  const { browser, page } = await launch({
    viewport: { width: width * 3 + 40, height: 600 },
  });
  await page.setContent(
    `<style>body{margin:0;background:#fff;font:600 ${width < 800 ? 17 : 22}px system-ui}main{display:grid;grid-template-columns:repeat(3,${width}px);gap:12px;padding:8px}figure{margin:0;position:relative}img{width:${width}px;display:block;border:1px solid #ddd}figcaption{position:absolute;left:0;top:0;background:#000b;color:#fff;padding:4px 8px}</style><main>${cells.join("")}</main>`,
  );
  await page
    .locator("main")
    .screenshot({ path: out, type: "jpeg", quality: 80, scale: "css" });
  await browser.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  return out;
}

// Bump when a skill change makes older videos worth remaking, and say what they lack. build.mjs
// stamps it into summary.json; status.mjs tells you when a video predates a change.
export const VIDEO_VERSION = 3;
export const VIDEO_CHANGES = {
  2: "the “At a glance” scene, a numbered test list, smooth motion in clips (older recordings could freeze)",
  3: "an opening that starts with the problem (and a map of the parts, for a PR that does several things), outcomes checked against the scenes, test items with expected results and a “Before testing” list, a quicker “At a glance” and test list, and audio that no longer clips",
};

export const fmtTime = (s) =>
  `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/** How to clear a clip's doubt (which server to start, …), when the doubt is why it's stale. Local only. */
export function clipDoubtDetail(dir, id) {
  const metaFile = path.join(dir, "footage", id, "meta.json");
  if (!fs.existsSync(metaFile)) return null;
  const m = JSON.parse(fs.readFileSync(metaFile, "utf8"));
  return m.doubt && clipStaleness(dir, id) === m.doubt
    ? m.detail || null
    : null;
}

/**
 * Files changed between `sha` and HEAD that are the PR's own work. Merging the base branch in
 * brings the base's files along, but those were reviewed and filmed in their own PRs, so only
 * files the PR touched (at `sha` or now) count. Without a base, every changed file counts.
 * Throws when `sha` isn't in this repository.
 */
export function changedSince(sha, base) {
  const files = (from, to) =>
    sh("git", ["diff", "--name-only", `${from}..${to}`])
      .split("\n")
      .filter(Boolean);
  const all = files(sha, "HEAD");
  if (!base) return all;
  let ours;
  try {
    ours = new Set([
      ...files(sh("git", ["merge-base", base, sha]), sha),
      ...files(sh("git", ["merge-base", base, "HEAD"]), "HEAD"),
    ]);
  } catch {
    return all;
  }
  return all.filter((f) => ours.has(f));
}

/**
 * Why a clip's footage may not show HEAD, or null when it does: it was never recorded, its script
 * changed, record.mjs noted a doubt when it shot it (another checkout's server, uncommitted
 * changes), or a file it covers changed since (or its commit is gone). A clip without `covers`
 * counts every file that reaches production as covered. With `base`, files that only came in
 * with a merge of the base branch don't count (see changedSince). Base footage shows the PR's base and stays
 * valid. record.mjs re-records these by default; build.mjs only warns, so nothing ever blocks.
 */
export function clipStaleness(dir, id, base) {
  const metaFile = path.join(dir, "footage", id, "meta.json");
  if (!fs.existsSync(metaFile)) return "not recorded";
  const m = JSON.parse(fs.readFileSync(metaFile, "utf8"));
  if (m.scriptHash !== clipScriptHash(dir, id)) return "its script changed";
  if (m.doubt) return m.doubt;
  if (m.server === "base") return null;
  if (!m.sha) return "recorded without a commit";
  let moved;
  try {
    // A clip that names no files is shown by every change that reaches production.
    const shows = (f) =>
      m.covers?.length
        ? matches(f, m.covers)
        : !["none", "tests", "i18n"].includes(kindOf(f)[0]);
    moved = changedSince(m.sha, base).filter(shows);
  } catch {
    return `shot at ${m.sha.slice(0, 7)}, which isn't in this history`;
  }
  return moved.length
    ? `shot at ${m.sha.slice(0, 7)}; since then ${moved.join(", ")} changed`
    : null;
}
