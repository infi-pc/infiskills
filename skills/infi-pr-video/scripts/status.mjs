// What the video needs: node status.mjs [--pr N] [--base <ref>] [--merge-base]
//   --base defaults to the PR's own base branch; --merge-base prints only the commit to film
//   "before" footage from (the merge base with that branch).
//
// Run it first, every time. It prints:
//   - the PR's changed files, sorted into kinds (visual, server, i18n, tests, no production effect)
//   - whether a video exists and which commit it covers, and what changed since then
//   - which changed files no scene covers (story.scenes[].covers / story.skipped)
//   - which clips are stale (their script changed, or files they cover changed since they were shot)
import fs from "node:fs";
import path from "node:path";
import { diffStats, formatText } from "./diffstats.mjs";
import {
  args,
  CONFIG,
  clipDoubtDetail,
  clipIds,
  clipStaleness,
  HOME,
  KINDS,
  kindOf,
  matches,
  prBase,
  prNumber,
  sh,
  VIDEO_CHANGES,
  VIDEO_VERSION,
} from "./lib.mjs";

const a = args();
const pr = prNumber(a);
const dir = path.join(HOME, `pr-${pr}`);
const base = prBase(a, pr);
try {
  sh("git", ["fetch", "--quiet", "origin", base.replace(/^origin\//, "")]);
} catch {}
const head = sh("git", ["rev-parse", "HEAD"]);
const mergeBase = sh("git", ["merge-base", base, "HEAD"]);
if (a["merge-base"]) {
  console.log(mergeBase);
  process.exit(0);
}
console.log(
  `Config: ${CONFIG.file ? path.relative(process.cwd(), CONFIG.file) : "none (defaults: http://localhost:<port>, no login)"}`,
);
const changed = sh("git", ["diff", "--name-only", `${mergeBase}...HEAD`])
  .split("\n")
  .filter(Boolean);

const byKind = {};
for (const f of changed) (byKind[kindOf(f)[0]] ||= []).push(f);

console.log(
  `PR #${pr} · head ${head.slice(0, 7)} · ${changed.length} files changed vs ${base}`,
);
for (const [k, label] of KINDS)
  if (byKind[k]) console.log(`  ${label.padEnd(22)} ${byKind[k].length}`);
try {
  // The numbers the summary scene will show: read them before writing its lines.
  console.log(`\n${formatText(diffStats({ base }))}`);
} catch {}
const storyFile = path.join(dir, "story.json");
if (!changed.length || changed.every((f) => kindOf(f)[0] === "none")) {
  console.log(
    "\n→ Nothing here reaches production (docs, agent skills, CI). No video is required: say so and stop, unless someone asked for one about how devs work (then shape it for developers).",
  );
  if (!fs.existsSync(storyFile)) process.exit(0);
}

if (!fs.existsSync(storyFile)) {
  console.log(`\nNo video yet. Work dir: ${dir}`);
  console.log("\nChanged files:");
  for (const [k, label] of KINDS)
    if (byKind[k])
      console.log(
        `  ${label}:\n${byKind[k].map((f) => `    ${f}`).join("\n")}`,
      );
  process.exit(0);
}

const story = JSON.parse(fs.readFileSync(storyFile, "utf8"));
const summaryFile = path.join(dir, "out", "summary.json");
const summary = fs.existsSync(summaryFile)
  ? JSON.parse(fs.readFileSync(summaryFile, "utf8"))
  : null;
console.log(
  `\nVideo: ${summary ? `${summary.file} covers ${summary.sha?.slice(0, 7)} (built ${summary.builtAt})` : "story exists, not built yet"}`,
);
const covered = summary?.sha;
let since = [];
if (covered && covered !== head) {
  try {
    const log = sh("git", ["log", "--oneline", `${covered}..HEAD`]);
    since = sh("git", ["diff", "--name-only", `${covered}..HEAD`])
      .split("\n")
      .filter(Boolean);
    console.log(
      `\nNew commits since the video:\n${log
        .split("\n")
        .map((l) => `  ${l}`)
        .join("\n")}`,
    );
    console.log(
      `Files changed since:\n${since.map((f) => `  ${f}`).join("\n")}`,
    );
  } catch {
    console.log(
      `\nThe video's commit ${covered.slice(0, 7)} is not in this branch's history (rebased?). Treat every file as changed.`,
    );
    since = changed;
  }
} else if (covered === head) console.log("The video covers the current head.");

// Coverage: every changed file with a production effect belongs to a scene or to story.skipped.
const sceneGlobs = story.scenes.map((s) => [s.id, s.covers || []]);
const skipped = story.skipped || [];
const uncovered = [];
console.log("\nCoverage:");
for (const f of changed) {
  const [k] = kindOf(f);
  if (k === "none") continue;
  const scenes = sceneGlobs.filter(([, g]) => matches(f, g)).map(([id]) => id);
  const skip = skipped.find((s) => matches(f, s.files || []));
  if (!scenes.length && !skip) uncovered.push(f);
  const tag = scenes.length
    ? `scene ${scenes.join(", ")}`
    : skip
      ? `skipped: ${skip.why}`
      : k === "visual"
        ? "UNCOVERED (renders UI: show it)"
        : "UNCOVERED";
  console.log(`  ${since.includes(f) ? "*" : " "} ${f}  →  ${tag}`);
}
if (since.length) console.log("  (* = changed since the video)");

// Clips: stale when the script changed, or a file the clip covers changed since it was shot.
const clips = clipIds(dir);
const stale = [];
console.log("\nClips:");
for (const id of clips) {
  const why = clipStaleness(dir, id, base);
  if (why) {
    console.log(`  ${id}: ${why} → re-record`);
    const fix = clipDoubtDetail(dir, id);
    if (fix) console.log(`      ${fix}`);
    stale.push(id);
  } else console.log(`  ${id}: up to date`);
}

console.log("\nNext:");
if (uncovered.length)
  console.log(
    `  - Cover or skip ${uncovered.length} file(s): add them to a scene's covers, a new scene, or story.skipped with a reason.`,
  );
if (stale.length)
  console.log(
    `  - Re-record: node record.mjs --pr ${pr} --only ${stale.join(",")}`,
  );
if (since.length || !summary)
  console.log(
    `  - Update the story for what changed, then voice.mjs and build.mjs (cached lines and clips are reused).`,
  );
// The commit matches, but the story or footage may have moved on since the build, or the build
// may never have reached the PR.
const builtAt = summary ? Date.parse(summary.builtAt) : 0;
const newer = (f) => fs.existsSync(f) && fs.statSync(f).mtimeMs > builtAt;
const rebuild =
  summary &&
  (newer(storyFile) ||
    clips.some((id) => newer(path.join(dir, "footage", id, "footage.mp4"))));
const pubFile = path.join(dir, "publish.json");
const published =
  fs.existsSync(pubFile) &&
  JSON.parse(fs.readFileSync(pubFile, "utf8")).builtAt === summary?.builtAt;
// Made with an older skill: still correct, but missing what later versions add. Builds from before
// the stamp: v2 brought the diff summary, so a summary.json with one is v2.
const made = summary
  ? summary.version || (summary.diff ? 2 : 1)
  : VIDEO_VERSION;
const missing = Object.entries(VIDEO_CHANGES)
  .filter(([v]) => Number(v) > made)
  .map(([, what]) => what);
if (missing.length)
  console.log(
    `  - The video was made with an older version of this skill (v${made}, now v${VIDEO_VERSION}). It lacks ${missing.join("; ")}. Remake it if those matter: keep the story, add what's missing, record every clip again with --force.`,
  );
if (rebuild && !since.length)
  console.log(
    "  - The story or footage changed since the last build: voice.mjs, then build.mjs.",
  );
if (summary && !rebuild && !published)
  console.log(
    "  - This build isn't on the PR yet: check the sheet, then publish.mjs --post.",
  );
if (
  !uncovered.length &&
  !stale.length &&
  covered === head &&
  !rebuild &&
  published &&
  !missing.length
)
  console.log("  - Nothing to do: the video is current and on the PR.");
