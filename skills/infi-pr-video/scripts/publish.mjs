// Publish: node publish.mjs [--pr N] [--post] [--pull]
//
//   (no flags)  write out/embed.md and out/comment.md, for review (nothing leaves this machine)
//   --post      upload the MP4 to GitHub (gh --attach) and show it as a player at the end of the PR
//               description, between infi-pr-video markers, then create or update the PR's one
//               infi-pr-video comment. Later runs replace that block and leave the rest of the description
//               alone. Only people with access to the repo can play the video.
//   --pull      restore story.json and clips/ from the PR comment (another machine made the video);
//               then record every clip and build. The clips are code that gets run, so it only
//               trusts a comment by the PR's author or by you, and only plain clip names.
//
// The story and clip scripts ride along in the comment, gzipped in an HTML comment nobody sees.
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { headline, notes } from "./diffstats.mjs";
import { args, fmtTime, prNumber, readStory, sh, workdir } from "./lib.mjs";
import { voiceCredit } from "./config.mjs";

const MARKER = "<!-- infi-pr-video";

const a = args();
const pr = prNumber(a);
const dir = workdir(pr);
const out = (f) => path.join(dir, "out", f);
const repo = sh("gh", [
  "repo",
  "view",
  "--json",
  "nameWithOwner",
  "--jq",
  ".nameWithOwner",
]);

function existingComment(keep = () => true) {
  const json = sh("gh", [
    "api",
    `repos/${repo}/issues/${pr}/comments`,
    "--paginate",
    "--jq",
    `[.[] | select(.body | contains("${MARKER}")) | {id, body, user: .user.login}]`,
  ]);
  return (
    json
      .split("\n")
      .filter(Boolean)
      .flatMap((l) => JSON.parse(l))
      .filter(keep)
      .at(-1) || null
  );
}

if (a.pull) {
  // The clip scripts get run, so only a comment by the PR's author or by you is trusted.
  const trusted = [
    sh("gh", [
      "pr",
      "view",
      String(pr),
      "--json",
      "author",
      "--jq",
      ".author.login",
    ]),
    sh("gh", ["api", "user", "--jq", ".login"]),
  ];
  const c = existingComment((c) => trusted.includes(c.user));
  const packed = c?.body.match(
    /<!-- infi-pr-video-source ([A-Za-z0-9+/=]+) -->/,
  )?.[1];
  if (!packed)
    throw new Error(
      `PR #${pr} has no infi-pr-video source to pull from ${[...new Set(trusted)].join(" or ")}.`,
    );
  const src = JSON.parse(
    zlib.gunzipSync(Buffer.from(packed, "base64")).toString("utf8"),
  );
  fs.mkdirSync(path.join(dir, "clips"), { recursive: true });
  fs.writeFileSync(
    path.join(dir, "story.json"),
    JSON.stringify(src.story, null, 2),
  );
  for (const id of Object.keys(src.clips))
    if (!/^[\w-]+$/.test(id))
      throw new Error(
        `Refusing clip name ${JSON.stringify(id)}: only letters, digits, - and _.`,
      );
  for (const [id, code] of Object.entries(src.clips))
    fs.writeFileSync(path.join(dir, "clips", `${id}.mjs`), code);
  console.log(
    `Restored story.json and ${Object.keys(src.clips).length} clips into ${dir} (covers ${src.sha?.slice(0, 7)}). Record every clip, then build.`,
  );
  process.exit(0);
}

const story = readStory(dir);
const summary = JSON.parse(fs.readFileSync(out("summary.json"), "utf8"));
const tl = JSON.parse(fs.readFileSync(out("timeline.json"), "utf8"));
const sha = summary.sha;
const short = sha.slice(0, 7);
const pubFile = path.join(dir, "publish.json");
const pub = fs.existsSync(pubFile)
  ? JSON.parse(fs.readFileSync(pubFile, "utf8"))
  : {};
// This exact build is already on GitHub (a rebuild of the same commit is a new video).
let video = pub.builtAt === summary.builtAt ? pub.video : null;

const strip = (s) => s.replace(/\*([^*]+)\*/g, "$1");
const chapters = tl.chapters
  .map((c) => `\`${fmtTime(c.start)}\` ${c.title}`)
  .join(" · ");

// The player block for the PR description. `gh pr edit --attach` swaps the `![](<file>)` line for
// the uploaded asset's URL, which GitHub renders as a video player when it's alone in its paragraph.
const EMBED =
  /\n*<!-- infi-pr-video:start[^>]*-->[\s\S]*?<!-- infi-pr-video:end -->\n*/;
const ASSET = /https:\/\/github\.com\/user-attachments\/assets\/[\w-]+/;
const mp4 = path.basename(summary.file);
const embed = (src) => `<!-- infi-pr-video:start sha=${sha} -->
### 🎬 PR video

${src}

<sub>🔊 Sound on: GitHub starts videos muted · ${fmtTime(summary.seconds)} · covers \`${short}\` · ${chapters}</sub>
<!-- infi-pr-video:end -->`;
fs.writeFileSync(out("embed.md"), `${embed(video || `![](${mp4})`)}\n`);

if (a.post) {
  const view = () =>
    sh("gh", ["pr", "view", String(pr), "--json", "body", "--jq", ".body"]);
  const current = view();
  fs.writeFileSync(out("description.before.md"), current); // to restore by hand
  const rest = current.replace(EMBED, "\n\n").trimEnd();
  const next = `${rest ? `${rest}\n\n` : ""}${embed(video || `![](${mp4})`)}\n`;
  if (next.trim() !== current.trim()) {
    // Next to the MP4: gh resolves body-file references relative to the body file.
    const desc = path.join(path.dirname(summary.file), "description.md");
    fs.writeFileSync(desc, next);
    const t0 = Date.now();
    sh("gh", [
      "pr",
      "edit",
      String(pr),
      "--body-file",
      desc,
      ...(video ? [] : ["--attach", summary.file]),
    ]);
    video = view().match(EMBED)?.[0].match(ASSET)?.[0];
    if (!video)
      throw new Error(
        `The description of #${pr} has no video after the edit; the old one is in out/description.before.md.`,
      );
    console.log(
      `Put ${video} in the description of #${pr} (${((Date.now() - t0) / 1000).toFixed(1)}s)`,
    );
  }
  fs.writeFileSync(
    pubFile,
    JSON.stringify({ video, sha, builtAt: summary.builtAt }, null, 1),
  );
}

const qa = story.scenes.find((s) => s.type === "checklist");
const item = (it) => (typeof it === "string" ? { text: it } : it);
const partName = (id) => story.parts?.find((p) => p.id === id)?.name;
const coverage = story.scenes
  .filter((s) => s.covers?.length)
  .map((s) => {
    const at = tl.scenes.find((x) => x.id === s.id);
    return `| ${fmtTime(at.start)} | ${strip(at.chapter || s.title || s.heading || s.id)} | ${s.covers.map((g) => `\`${g}\``).join(", ")} |`;
  });
// A PR that does several things says so first.
const parts = story.parts?.length
  ? `\n**This PR does ${story.parts.length} things:**\n${story.parts.map((p, i) => `${i + 1}. **${strip(p.name)}**${p.what ? `: ${strip(p.what)}` : ""}`).join("\n")}\n`
  : "";
// What to test: prerequisites, then numbered items (action → expected result), details indented.
const testing = qa
  ? `\n### ${strip(qa.heading || "Worth testing")}\n${
      qa.before?.length
        ? `**Before testing:**\n${qa.before.map((b) => `- ${strip(item(b).text)}${item(b).detail ? `: ${item(b).detail}` : ""}`).join("\n")}\n\n`
        : ""
    }${qa.items
      .map(item)
      .map(
        (it, i) =>
          `${i + 1}. [ ] ${it.part && partName(it.part) ? `_${strip(partName(it.part))}:_ ` : ""}${strip(it.text)}${it.detail ? `\n   ${it.detail}` : ""}`,
      )
      .join("\n")}\n`
  : "";
// Outcomes the video couldn't show: QA needs to know what it hasn't seen working.
const unshown = (story.outcomes || []).filter((o) => o.notShown);
// Footage build.mjs warned may not show this commit (it never refuses), so reviewers know too.
const staleClips = Object.entries(summary.staleClips || {});
const toVerify =
  unshown.length || staleClips.length
    ? `\n### Still to verify\n${unshown.length ? `Not shown in the video:\n${unshown.map((o) => `- ${strip(o.what)}: ${o.notShown}`).join("\n")}\n` : ""}${staleClips.length ? `${unshown.length ? "\n" : ""}Footage that may not show \`${sha.slice(0, 7)}\`:\n${staleClips.map(([id, why]) => `- \`${id}\`: ${why}`).join("\n")}\n` : ""}`
    : "";
// Where the video and the PR description disagree, or a known limitation.
const headsUp = story.caveats?.length
  ? `\n### Heads-up\n${story.caveats.map((c) => `- ${c}`).join("\n")}\n`
  : "";
// The diff at a glance, as build.mjs measured it (same numbers as the video's summary scene).
const d = summary.diff;
const glance = d
  ? `\n### At a glance\n${headline(d)}\n\n| Kind | Lines | Files |\n| --- | --- | --- |\n${d.groups
      .map(
        (g) =>
          `| ${g.id === "generated" ? `Generated (${d.generated.parts.join(", ")})` : g.label} | +${g.add} −${g.del} | ${g.files} |`,
      )
      .join("\n")}\n\n${notes(d, { startWith: summary.startWith })
      .map((n) => `- ${{ warn: "⚠️ ", ok: "✅ ", info: "" }[n.tone]}${n.text}`)
      .join("\n")}\n`
  : "";
const watch = video
  ? `**[▶ Watch the video](${video})** (it also plays in the PR description) · ${fmtTime(summary.seconds)} · covers \`${short}\``
  : `_Not on the PR yet: ${summary.file}_ · ${fmtTime(summary.seconds)} · covers \`${short}\``;
const body = `## 🎬 PR video: ${strip(story.title)}

${watch}
${parts}${headsUp}${glance}${testing}${toVerify}
<details><summary>What each part covers</summary>

| At | Part | Files |
| --- | --- | --- |
${coverage.join("\n")}
${(story.skipped || []).map((s) => `| — | Not shown: ${s.why} | ${(s.files || []).map((g) => `\`${g}\``).join(", ")} |`).join("\n")}

</details>

<sub>Made with the \`infi-pr-video\` skill. Voices: ${voiceCredit()}, ElevenLabs. Footage is the real app on a local dev server.</sub>

${MARKER} sha=${sha} seconds=${Math.round(summary.seconds)}${video ? ` video=${video}` : ""} -->
`;
// The story and clip scripts, so anyone can update the video later (publish.mjs --pull).
const clips = Object.fromEntries(
  fs
    .readdirSync(path.join(dir, "clips"))
    .filter((f) => f.endsWith(".mjs"))
    .map((f) => [
      f.slice(0, -4),
      fs.readFileSync(path.join(dir, "clips", f), "utf8"),
    ]),
);
const packed = zlib
  .gzipSync(JSON.stringify({ pr, sha, story, clips }), { level: 9 })
  .toString("base64");
const full = `${body}<!-- infi-pr-video-source ${packed} -->\n`;
// GitHub caps a comment at 65,536 characters; a story that big still gets its video comment.
fs.writeFileSync(out("comment.md"), full.length < 65000 ? full : body);
if (full.length >= 65000)
  console.log(
    "⚠ The story is too big to keep in the comment; --pull won't work for this PR.",
  );
console.log(
  `Wrote ${out("embed.md")} and ${out("comment.md")}${video ? ` (links ${video})` : " (no video yet: --post uploads it)"}`,
);

if (a.post) {
  const c = existingComment();
  const me = sh("gh", ["api", "user", "--jq", ".login"]);
  if (c && c.user === me) {
    sh("gh", [
      "api",
      "-X",
      "PATCH",
      `repos/${repo}/issues/comments/${c.id}`,
      "-F",
      `body=@${out("comment.md")}`,
    ]);
    console.log(`Updated the PR video comment on #${pr}`);
  } else {
    sh("gh", ["pr", "comment", String(pr), "--body-file", out("comment.md")]);
    console.log(`Posted the PR video comment on #${pr}`);
  }
}
