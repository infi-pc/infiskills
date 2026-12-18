// Build and render the video: node build.mjs [--pr N] [--base <ref>] [--no-render] [--draft]
//
// The video is stamped with HEAD. Clips whose footage may not show HEAD (lib.mjs clipStaleness)
// are built anyway with a warning, and the PR comment lists them, so nothing ever blocks: re-record
// them (record.mjs) unless you've checked the change can't show in them.
//
// story.json + footage/ + narration cache → video/index.html (a givemotion composition, rendered
// with `npx givemotion`: network on first use)
// → out/pr-<N>.mp4, out/poster.jpg, out/sheet.jpg (a frame per scene and focus, for review),
// out/timeline.json (when every scene, line and focus lands) and out/summary.json.
// Scene types and fields: reference/story.md.
import fs from "node:fs";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import {
  args,
  CONFIG,
  clipDoubtDetail,
  clipStaleness,
  duration,
  fmtTime,
  matches,
  prBase,
  prNumber,
  readStory,
  sh,
  sheet,
  VIDEO_VERSION,
  VOICES,
  workdir,
} from "./lib.mjs";
import { lineKey, linePaths } from "./voice.mjs";
import { diffStats, headline, notes, shortName } from "./diffstats.mjs";

const a = args();
const pr = prNumber(a);
const dir = workdir(pr);
const story = readStory(dir);
// The diff at a glance (`summary` scenes, and the PR comment via summary.json): this checkout vs
// the PR's base branch (the default branch, or the feature branch a stacked PR merges into).
const BASE = prBase(a, pr);
// The base branch's name for "before" labels: the default branch, or the feature branch a stacked
// PR targets.
const BASE_NAME = BASE.replace(/^origin\//, "");
let DIFF = null;
try {
  DIFF = diffStats({ base: BASE, head: a.head });
} catch (e) {
  if (story.scenes.some((s) => ["summary", "map"].includes(s.type))) throw e;
}
// A PR that does several separate things: story.parts, one per thing, in the order the video tells
// them. Scenes name theirs with `part`; the map scene introduces them all.
const PARTS = story.parts || [];
const partOf = (id, where) => {
  if (id == null) return null;
  const i = PARTS.findIndex((p) => p.id === id);
  if (i < 0)
    throw new Error(
      `${where}: part "${id}" isn't in story.parts (${PARTS.map((p) => p.id).join(", ") || "none"})`,
    );
  return { ...PARTS[i], n: i + 1 };
};
/** A test item: "text", or { text, detail?, part? } (detail only goes in the PR comment). */
const item = (it) => (typeof it === "string" ? { text: it } : it);
const VIDEO = path.join(dir, "video");
const MEDIA = path.join(VIDEO, "media");
const OUT = path.join(dir, "out");
fs.rmSync(MEDIA, { recursive: true, force: true });
fs.mkdirSync(MEDIA, { recursive: true });
fs.mkdirSync(OUT, { recursive: true });

// ---------- layout constants (1920x1080) ----------
const VW = 1440; // recorded viewport, CSS px
const WIN = { x: 320, y: 70, w: 1280, h: 800, bar: 40 };
const K = WIN.w / VW;
const FADE = 0.45;
const problems = [];
const warn = (m) => problems.push(m);

// ---------- helpers ----------
const esc = (s) =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
const accentize = (s) =>
  esc(s).replace(/\*([^*]+)\*/g, '<em class="acc">$1</em>');
const spoken = (s) =>
  s
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
const num = (n) => +n.toFixed(3);
const stamp = (t) => `${fmtTime(t)}.${Math.floor((t % 1) * 10)}`;
// Checklist items all arrive within ~2.5 s, so the list can be read while it's being talked about.
const itemAt = (i, n) => 0.6 + i * Math.min(0.45, 2 / Math.max(1, n));
// Lanes: a bar as long as the whole axis takes this long to draw.
const LANE_DRAW = 1.8;
const laneTimes = (sc) => {
  const groups = sc.groups || [];
  const max = Math.max(1, ...groups.flatMap((g) => g.lanes.map((l) => l.to)));
  const span = Math.max(2, (sc.lines?.at?.(-1)?.end ?? 4) - 2);
  return groups.map((g, i) => {
    const at = Array.isArray(sc.at)
      ? sc.t(sc.at[i])
      : 0.8 + (i * span) / Math.max(1, groups.length);
    const end = Math.max(...g.lanes.map((l) => l.to));
    return { at, done: at + 0.3 + (end / max) * LANE_DRAW, max };
  });
};
const link = (src, name) => {
  const dst = path.join(MEDIA, name);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  try {
    fs.linkSync(src, dst);
  } catch {
    fs.copyFileSync(src, dst);
  }
  return `media/${name}`;
};
const frameAt = (video, t, name) => {
  const out = path.join(MEDIA, name);
  execFileSync("ffmpeg", [
    "-v",
    "error",
    "-y",
    "-ss",
    String(Math.max(0, t)),
    "-i",
    video,
    "-frames:v",
    "1",
    "-q:v",
    "2",
    out,
  ]);
  return `media/${name}`;
};
const clipInfo = {};
const staleClips = {};
function clip(id) {
  if (clipInfo[id]) return clipInfo[id];
  const base = path.join(dir, "footage", id);
  const video = path.join(base, "footage.mp4");
  if (!fs.existsSync(video))
    throw new Error(
      `clip "${id}" has no footage yet (node record.mjs --only ${id})`,
    );
  const stale = clipStaleness(dir, id, BASE);
  if (stale) {
    staleClips[id] = stale;
    const fix = clipDoubtDetail(dir, id);
    warn(
      `clip "${id}" may not show HEAD: ${stale}.${fix ? ` ${fix[0].toUpperCase()}${fix.slice(1)}.` : ""} Re-record it (node record.mjs --only ${id}) unless the change can't show in it; the PR comment lists it.`,
    );
  }
  const ev = JSON.parse(
    fs.readFileSync(path.join(base, "events.json"), "utf8"),
  );
  return (clipInfo[id] = {
    id,
    base,
    video,
    ev,
    src: link(video, `${id}.mp4`),
  });
}
function stillSrc(id, still, sceneId) {
  if (!still)
    throw new Error(
      `${sceneId}: "${id}" needs a still name: "${id}/<name>" (rec.still("<name>"))`,
    );
  const png = path.join(dir, "footage", id, `${still}.png`);
  if (!fs.existsSync(png))
    throw new Error(
      `${sceneId}: no still ${id}/${still}.png (rec.still("${still}") in clips/${id}.mjs)`,
    );
  return link(png, `${id}-${still}.png`);
}
function markOf(c, name) {
  const e = c.ev.events.find((x) => x.name === name);
  if (!e)
    throw new Error(
      `clip "${c.id}" has no mark "${name}" (marks: ${c.ev.events.map((x) => x.name).join(", ")})`,
    );
  return e;
}
function boxOf(ref, defaultClip) {
  const [markName, key] = ref.includes(".") ? ref.split(".") : [ref, null];
  const e = markOf(defaultClip, markName);
  const boxes = e.boxes || {};
  const b = key ? boxes[key] : Object.values(boxes)[0];
  if (!b)
    throw new Error(
      `clip "${defaultClip.id}" mark "${markName}" has no box "${key ?? ""}"`,
    );
  return b;
}

// ---------- narration ----------
function lineAudio(line) {
  const key = lineKey(line);
  const p = linePaths(key);
  if (!fs.existsSync(p.json))
    throw new Error(
      `Line not synthesized yet: "${line.say.slice(0, 60)}…" (run voice.mjs)`,
    );
  return {
    key,
    words: JSON.parse(fs.readFileSync(p.json, "utf8")),
    mp3: p.mp3,
  };
}

// ---------- timeline ----------
let T = 0;
const timeline = [];
const audio = [];
const captions = [];
for (const [i, s] of story.scenes.entries()) {
  const sc = { ...s, start: num(T), lines: [] };
  const lead = i === 0 ? 0.6 : FADE + 0.1;
  // Footage window: which part of the clip plays, and how fast.
  if (s.type === "footage") {
    const c = clip(s.clip);
    const at = (v, d) =>
      v == null
        ? d
        : typeof v === "number"
          ? v
          : markOf(c, v.replace(/^mark:/, "")).t;
    sc.from = at(s.from, 0);
    sc.to = at(s.to, c.ev.duration);
    sc.rate = s.rate || 1;
    sc.clipStart = 0.35;
    sc.clipLen = (sc.to - sc.from) / sc.rate;
  }
  const t = (ref, fallback) => {
    if (ref == null) return fallback;
    if (typeof ref === "number") return ref;
    if (ref.startsWith("mark:")) {
      if (s.type !== "footage")
        throw new Error(`${s.id}: "${ref}" only works in footage scenes`);
      return (
        sc.clipStart +
        (markOf(clip(s.clip), ref.slice(5)).t - sc.from) / sc.rate
      );
    }
    if (ref.startsWith("word:")) {
      // "word:Now" = the only "now" in the scene; "word:Now#2" = its second occurrence.
      const [word, nth] = ref.slice(5).split("#");
      const norm = (x) => x.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
      const hits = sc.lines.flatMap((l) =>
        l.words
          .filter((x) => norm(x.word) === norm(word))
          .map((x) => ({ t: l.start + x.start, who: l.who })),
      );
      if (!hits.length)
        throw new Error(
          `${s.id}: word "${word}" is not in this scene's narration`,
        );
      if (nth == null && hits.length > 1)
        warn(
          `${s.id}: "${ref}" is said ${hits.length} times (${hits.map((h) => `${h.who} at ${h.t.toFixed(1)}s`).join(", ")}); using the first. Write "word:${word}#2" etc. to pick one.`,
        );
      const hit = hits[(Number(nth) || 1) - 1];
      if (!hit)
        throw new Error(
          `${s.id}: "${ref}" — "${word}" is only said ${hits.length} times`,
        );
      return hit.t;
    }
    throw new Error(
      `${s.id}: can't read time "${ref}" (number, "mark:name" or "word:text")`,
    );
  };
  let cur = lead;
  let prevWho = null;
  for (const line of s.lines || []) {
    const { key, words, mp3 } = lineAudio(line);
    if (prevWho) cur += prevWho === line.who ? 0.25 : 0.45;
    const start = Math.max(cur, t(line.at, 0));
    // A line waiting for its moment leaves the viewer in silence; past ~3 s it feels broken.
    if (prevWho && start - cur > 3)
      warn(
        `${s.id}: ${(start - cur).toFixed(1)}s of silence at ${stamp(T + cur)} before "${spoken(line.say).slice(0, 40)}…" — move its "at" earlier, or say something over the wait`,
      );
    const len = (words.at(-1)?.end ?? 0) + 0.05;
    sc.lines.push({
      who: line.who,
      text: spoken(line.say),
      start: num(start),
      end: num(start + len),
      words,
    });
    audio.push({ src: link(mp3, `vo/${key}.mp3`), at: num(sc.start + start) });
    captions.push({
      who: line.who,
      text: spoken(line.say),
      at: num(sc.start + start),
      len: num(len),
    });
    cur = start + len;
    prevWho = line.who;
  }
  let end = cur + 0.75;
  if (s.type === "footage")
    end = Math.max(end, sc.clipStart + sc.clipLen + 0.5);
  if (s.type === "compare")
    end = Math.max(end, (typeof s.at === "number" ? s.at : 1.4) + 2.6); // the sweep finishes
  if (s.type === "gallery")
    end = Math.max(end, 0.7 + (s.items?.length || 1) * 0.6 + 1.5);
  // Everything is on screen within a second; 8 s is enough to take it in.
  if (s.type === "summary") end = Math.max(end, 8);
  if (s.type === "checklist") {
    const n = (s.items || []).length;
    end = Math.max(end, itemAt(n - 1, n) + 0.4 + 5); // the whole list stays up at least 5 s
  }
  if (s.type === "map")
    end = Math.max(
      end,
      (Array.isArray(s.at)
        ? Math.max(...s.at.map((x) => t(x, 0)))
        : 0.9 + (PARTS.length - 1) * 0.5) + 2.5,
    );
  if (s.type === "lanes") {
    sc.t = t; // the lines are in, so lane times can use word: refs
    end = Math.max(end, Math.max(...laneTimes(sc).map((g) => g.done)) + 2.5);
  }
  if (s.type === "footage" && sc.lines[0]?.start > 5)
    warn(
      `${s.id}: ${sc.lines[0].start.toFixed(1)}s of footage before anyone speaks — trim with from, or say what's happening`,
    );
  // The last frame holds after the clip: fine for a still result, but anything moving stops.
  if (
    s.type === "footage" &&
    !s.endsStill &&
    cur > sc.clipStart + sc.clipLen + 6
  )
    warn(
      `${s.id}: narration runs ${(cur - sc.clipStart - sc.clipLen).toFixed(1)}s past the clip, so its last frame sits frozen — if anything should still move (a spinner, the cursor), record a longer rec.wait() at the end or slow it with rate; if it ends on a finished result, set "endsStill": true`,
    );
  if (s.type === "footage" && sc.clipLen > cur + 6)
    warn(
      `${s.id}: the clip plays ${sc.clipLen.toFixed(1)}s but narration ends at ${cur.toFixed(1)}s — trim with from/to or speed up with rate`,
    );
  sc.duration = num(Math.max(end + (s.hold || 0), 2.5));
  if (s.type === "summary" && sc.duration > 12)
    warn(
      `${s.id}: At a glance runs ${sc.duration.toFixed(0)}s — keep it to 8–10 s: one or two lines on what changes how someone reviews, no stock question`,
    );
  if (s.part != null) partOf(s.part, s.id);
  sc.t = t;
  timeline.push(sc);
  T += sc.duration - FADE;
}
const TOTAL = num(T + FADE);
if (TOTAL > 300)
  warn(
    `The video runs ${fmtTime(TOTAL)}: 5 minutes is the most. Cut scenes, or merge "How it works" and "What it touches"`,
  );
// The opening line is the problem, not the PR's number or title: those are on screen already.
const opening = story.scenes.find((s) => s.lines?.length)?.lines[0];
const NUMBER_WORDS =
  /\b(?:eleven|twelve|thirteen|fourteen|fifteen|sixteen)[ -](?:hundred|oh|o|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)/i;
if (
  opening &&
  (/\b\d{3,5}\b|\b(PR|pull request)\s*#/i.test(spoken(opening.say)) ||
    NUMBER_WORDS.test(spoken(opening.say)) ||
    /^(this|the|our) (PR|pull request)\b/i.test(spoken(opening.say)))
)
  warn(
    `The first line is about the PR itself ("${spoken(opening.say).slice(0, 50)}…"): open with the problem it solves`,
  );
// Every outcome is either shown in a scene or disclosed (it goes under "Still to verify").
const sceneIds = new Set(story.scenes.map((s) => s.id));
if (!story.outcomes?.length)
  warn(
    "story.outcomes is empty: list what users, editors or devs will notice, each shown in a scene or marked notShown with the reason",
  );
for (const o of story.outcomes || []) {
  const shown = [o.shown].flat().filter(Boolean);
  if (!shown.length && !o.notShown)
    warn(
      `outcome "${o.what}": name the scene that shows it (shown) or say why none can (notShown)`,
    );
  for (const id of shown)
    if (!sceneIds.has(id))
      warn(`outcome "${o.what}": there's no scene "${id}"`);
}

// ---------- scene renderers (return { html, js }) ----------
const pill = (tone, text) => `<div class="pill ${tone}">${esc(text)}</div>`;
const browser = (url, inner, extra = "") =>
  `<div class="win" ${extra}><div class="bar"><i></i><i></i><i></i><span class="url">${esc(url || story.liveHost || "")}</span></div><div class="vp">${inner}</div></div>`;

function focusPlan(sc, c) {
  const vpW = WIN.w,
    vpH = WIN.h;
  const starts = (sc.focus || []).map((f) => sc.t(f.at, sc.clipStart + 0.5));
  const talkEnd = sc.lines.at(-1)?.end ?? 0;
  return (sc.focus || []).map((f, i) => {
    const b = boxOf(f.box, c);
    const bx = b.x * K,
      by = b.y * K,
      bw = b.w * K,
      bh = b.h * K;
    let z =
      f.zoom === undefined || f.zoom === "fit"
        ? Math.min((vpW * 0.72) / bw, (vpH * 0.66) / bh)
        : Number(f.zoom);
    z = Math.max(1, Math.min(z, 2.4));
    const cx = bx + bw / 2,
      cy = by + bh / 2;
    // align: "left" keeps the box's start in view instead of its middle: long terminal lines and
    // table rows, where a centred zoom would cut off the beginning of every line.
    const left = f.align === "left";
    const tx = Math.min(
      0,
      Math.max(vpW - vpW * z, left ? 40 - bx * z : vpW / 2 - cx * z),
    );
    const ty = Math.min(0, Math.max(vpH - vpH * z, vpH / 2 - cy * z));
    const start = starts[i];
    // Without hold/until, stay zoomed while the narration lasts: until the next focus, or until
    // the last line ends. Zooming out mid-sentence leaves an unreadable full-size frame on screen.
    const end =
      f.until != null
        ? sc.t(f.until)
        : f.hold != null
          ? start + f.hold
          : Math.max(
              start + 3,
              Math.min(starts[i + 1] ?? Infinity, talkEnd + 0.4),
            );
    // The zoom takes about a second to land: a focus shorter than that is caught mid-pan.
    if (end - start < 1.2)
      warn(
        `${sc.id}: focus ${i + 1} (${f.box}) ${end <= start ? `ends at ${end.toFixed(1)}s, before it starts at ${start.toFixed(1)}s` : `lasts only ${(end - start).toFixed(1)}s`}, so the frame is caught mid-pan — check its at/until/hold (a word spoken before the mark?)`,
      );
    const pad = 10;
    const ring = {
      x: tx + bx * z - pad,
      y: ty + by * z - pad,
      w: bw * z + 2 * pad,
      h: bh * z + 2 * pad,
    };
    // A box wider than the zoomed view: the ring stops at the window's edge.
    ring.w = Math.min(ring.w, vpW - 12 - ring.x);
    return {
      i,
      z,
      tx,
      ty,
      start,
      end,
      ring,
      text: f.text,
      dim: f.dim !== false,
    };
  });
}

function labelPos(ring) {
  // Beside the ring where there is room; otherwise on the viewport edge farther from it,
  // so the note never covers what it points at.
  const right = WIN.w - (ring.x + ring.w),
    left = ring.x;
  const top = Math.max(16, Math.min(ring.y, WIN.h - 140));
  if (right > 380) return `left:${ring.x + ring.w + 18}px;top:${top}px`;
  if (left > 380) return `right:${WIN.w - ring.x + 18}px;top:${top}px`;
  const cy = ring.y + ring.h / 2;
  return cy < WIN.h / 2
    ? `left:50%;bottom:24px;transform:translateX(-50%)`
    : `left:50%;top:24px;transform:translateX(-50%)`;
}

const render = {
  title(sc) {
    const st = story.stats || {};
    const meta = [
      st.author && `by ${st.author}`,
      st.files && `${st.files} files`,
      st.additions != null && `+${st.additions} / −${st.deletions}`,
    ]
      .filter(Boolean)
      .map(esc)
      .join(" · ");
    return {
      html: `<div class="title-wrap">
        <div class="kicker" data-enter="fade-up 0.6 0.1">${esc(sc.kicker || `PR #${pr}${story.ticket ? " · " + story.ticket : ""}`)}</div>
        <h1 data-split="words" data-stagger="0.06" data-enter="rise 0.7 0.25">${accentize(sc.title || story.title)}</h1>
        ${sc.subtitle ? `<p class="sub" data-enter="fade-up 0.6 0.9">${esc(sc.subtitle)}</p>` : ""}
        ${meta ? `<div class="meta" data-enter="fade 0.6 1.3">${meta}</div>` : ""}
      </div>`,
      js: "",
    };
  },

  footage(sc) {
    const c = clip(sc.clip);
    const first = frameAt(c.video, sc.from + 0.02, `${sc.id}-first.jpg`);
    const last = frameAt(
      c.video,
      Math.max(0, sc.to - 0.05),
      `${sc.id}-last.jpg`,
    );
    const plan = focusPlan(sc, c);
    sc.focusTimes = plan.map((f) => ({
      start: num(f.start),
      end: num(f.end),
      text: f.text,
    }));
    const tone = sc.tone || "neutral";
    const label =
      sc.label ||
      {
        before: `Before · ${BASE_NAME}`,
        after: "After · this PR",
        neutral: "",
      }[tone];
    let js = `gm.timeline('#${sc.id}')`;
    let rings = "";
    plan.forEach((f, k) => {
      const next = plan[k + 1];
      js += `.to('#${sc.id}-zoom', { x: ${num(f.tx)}, y: ${num(f.ty)}, scale: ${num(f.z)}, duration: 0.8, ease: 'power2.inOut' }, ${num(Math.max(0, f.start - 0.4))})`;
      if (!next || next.start - f.end > 1.2)
        js += `.to('#${sc.id}-zoom', { x: 0, y: 0, scale: 1, duration: 0.75, ease: 'power2.inOut' }, ${num(f.end)})`;
      const r = f.ring;
      rings += `<div class="ring${f.dim ? " dim" : ""}" style="left:${num(r.x)}px;top:${num(r.y)}px;width:${num(r.w)}px;height:${num(r.h)}px" data-start="${num(f.start + 0.45)}" data-duration="${num(Math.max(0.6, f.end - f.start - 0.45))}" data-enter="fade 0.3" data-exit="fade 0.25"></div>`;
      if (f.text)
        rings += `<div class="note" style="${labelPos(r)}" data-start="${num(f.start + 0.6)}" data-duration="${num(Math.max(0.6, f.end - f.start - 0.6))}" data-enter="fade-up 0.35" data-exit="fade 0.25">${accentize(f.text)}</div>`;
    });
    return {
      html: `${label ? pill(tone, label) : ""}
        ${browser(
          sc.url,
          `<div class="zoom" id="${sc.id}-zoom">
            <img class="frame" src="${first}" data-duration="${num(sc.clipStart + 0.05)}">
            <video src="${c.src}" data-start="${sc.clipStart}" data-from="${num(sc.from)}" data-rate="${sc.rate}" data-duration="${num(sc.clipLen)}" muted></video>
            <img class="frame" src="${last}" data-start="${num(sc.clipStart + sc.clipLen - 0.05)}">
          </div>${rings}`,
        )}`,
      js: plan.length ? js + ";" : "",
    };
  },

  compare(sc) {
    // A still (clip/name) is shown whole (contain): a close-up from rec.still(name, { crop }) fills
    // the window. A clip plays. `focus: { box: "mark.key", clip?, zoom? }` zooms both sides alike.
    const media = (ref, side) => {
      const [id, still] = ref.split("/");
      const c = clip(id);
      if (still)
        return `<img class="frame still" src="${stillSrc(id, still, sc.id)}">`;
      // `from` (seconds, or "mark:name" looked up in each side's own clip) skips the clip's start.
      const from =
        sc.from == null
          ? 0
          : typeof sc.from === "number"
            ? sc.from
            : markOf(c, sc.from.replace(/^mark:/, "")).t;
      const len = c.ev.duration - from;
      // The last frame holds after the clip ends, only if the scene is still on screen by then.
      const last =
        0.3 + len < sc.duration
          ? `<img class="frame" src="${frameAt(c.video, c.ev.duration - 0.05, `${sc.id}-${side}-last.jpg`)}" data-start="${num(0.3 + len)}">`
          : "";
      return `<img class="frame" src="${frameAt(c.video, from + 0.05, `${sc.id}-${side}-first.jpg`)}">
        <video src="${c.src}" data-start="0.35" data-from="${num(from)}" data-duration="${num(len)}" muted></video>
        ${last}`;
    };
    let zoom = "";
    if (sc.focus) {
      const c = clip(sc.focus.clip || sc.after.split("/")[0]);
      const b = boxOf(sc.focus.box, c);
      const bx = b.x * K,
        by = b.y * K,
        bw = b.w * K,
        bh = b.h * K;
      let z = sc.focus.zoom ?? Math.min((WIN.w * 0.6) / bw, (WIN.h * 0.6) / bh);
      z = Math.max(1, Math.min(z, 3));
      const tx = Math.min(
        0,
        Math.max(WIN.w - WIN.w * z, WIN.w / 2 - (bx + bw / 2) * z),
      );
      const ty = Math.min(
        0,
        Math.max(WIN.h - WIN.h * z, WIN.h / 2 - (by + bh / 2) * z),
      );
      zoom = ` style="transform:translate(${num(tx)}px,${num(ty)}px) scale(${num(z)})"`;
    }
    const wrap = (inner) => `<div class="zoom"${zoom}>${inner}</div>`;
    const [lb, la] = sc.labels || [`Before · ${BASE_NAME}`, "After · this PR"];
    if ((sc.layout || "sweep") === "side") {
      return {
        html: `<div class="side">
          <div class="side-col">${pill("before", lb)}${browser(sc.url, wrap(media(sc.before, "b")), 'style="position:relative;left:0;top:0;width:880px"')}</div>
          <div class="side-col" data-enter="fade-left 0.6 0.5">${pill("after", la)}${browser(sc.url, wrap(media(sc.after, "a")), 'style="position:relative;left:0;top:0;width:880px"')}</div>
        </div>`,
        js: "",
      };
    }
    const at = sc.t(sc.at, 1.4);
    const split = sc.split ?? 0;
    return {
      html: `${pill("before", lb)}<div class="pill after right" data-start="${num(at)}" data-enter="fade 0.4">${esc(la)}</div>
        ${browser(sc.url, `<div class="layer">${wrap(media(sc.before, "b"))}</div><div class="layer after-layer" id="${sc.id}-after">${wrap(media(sc.after, "a"))}</div><div class="divider" id="${sc.id}-div"></div>`)}`,
      js: `gm.timeline('#${sc.id}')
        .fromTo('#${sc.id}-after', { clipPath: 'inset(0 0 0 100%)' }, { clipPath: 'inset(0 0 0 ${split}%)', duration: 1.3, ease: 'power2.inOut' }, ${num(at)})
        .fromTo('#${sc.id}-div', { x: ${WIN.w} }, { x: ${num((WIN.w * split) / 100)}, duration: 1.3, ease: 'power2.inOut' }, ${num(at)})
        ${split === 0 ? `.to('#${sc.id}-div', { opacity: 0, duration: 0.3 }, ${num(at + 1.3)})` : ""};`,
    };
  },

  gallery(sc) {
    // The same change in several places: one cell per place, each a still or a before → after pair.
    const items = sc.items || [];
    if (items.length > 6)
      warn(
        `${sc.id}: ${items.length} gallery items — 6 at most, split into two scenes`,
      );
    const cols = items.length <= 2 ? items.length : items.length <= 4 ? 2 : 3;
    const span = Math.max(1.5, (sc.lines.at(-1)?.end ?? 3) - 1);
    // Room for the images in one card (template/style.css .gallery/.gcard, minus the padding).
    const W = cols === 1 ? 1268 : cols === 2 ? 830 : 530;
    const H = cols === 1 || items.length === 2 ? 388 : cols === 2 ? 218 : 188;
    // How large a still shows, relative to its size in the app (stills are 2x PNGs).
    const pngSize = (ref) => {
      const [id, still] = ref.split("/");
      const b = fs.readFileSync(path.join(dir, "footage", id, `${still}.png`));
      return { w: b.readUInt32BE(16) / 2, h: b.readUInt32BE(20) / 2 };
    };
    const fit = (sz, w, h) => Math.min(w / sz.w, h / sz.h);
    const cells = items
      .map((it, i) => {
        const refs = [it.before, it.after || it.still].filter(Boolean);
        for (const r of refs) stillSrc(r.split("/")[0], r.split("/")[1], sc.id); // a clear error first
        const sizes = refs.map(pngSize);
        // A before → after pair sits side by side, or stacked when the stills are wide (cards,
        // rows, toasts): whichever shows them larger.
        const side = Math.min(
          ...sizes.map((z) => fit(z, (W - 50) / sizes.length, H)),
        );
        const stacked = Math.min(
          ...sizes.map((z) => fit(z, W, (H - 62) / sizes.length)),
        );
        const stack = sizes.length > 1 && stacked > side;
        const scale = stack ? stacked : side;
        if (scale < 1.4)
          warn(
            `${sc.id}: "${it.label}" shows at ${scale.toFixed(1)}× its size in the app, too small to read at player size — crop closer (rec.still with crop), use fewer items, or show it as footage with a focus`,
          );
        const at =
          it.at != null
            ? sc.t(it.at)
            : 0.7 + (i * span) / Math.max(1, items.length);
        const img = (ref, tag) => {
          const [id, still] = ref.split("/");
          return `<div class="gimg">${tag ? `<span class="gtag ${tag === "After" ? "after" : ""}">${tag}</span>` : ""}<img src="${stillSrc(id, still, sc.id)}"></div>`;
        };
        const body = it.before
          ? `${img(it.before, "Before")}<div class="garrow">→</div>${img(it.after, "After")}`
          : img(it.after || it.still, "");
        return `<div class="gcell" data-start="${num(at)}" data-enter="fade-up 0.45"><div class="glabel">${accentize(it.label)}</div><div class="gcard${stack ? " stack" : ""}">${body}</div></div>`;
      })
      .join("");
    return {
      html: `${sc.heading ? `<h2 class="heading" data-enter="fade-up 0.5">${accentize(sc.heading)}</h2>` : ""}<div class="gallery cols-${cols} n-${items.length}">${cells}</div>`,
      js: "",
    };
  },

  code(sc) {
    const lines = String(sc.code).replace(/\n$/, "").split("\n");
    if (lines.length > 16)
      warn(
        `${sc.id}: ${lines.length} code lines — keep it under ~14 so it stays readable`,
      );
    const focus = new Set();
    for (const part of String(sc.focus || "")
      .split(",")
      .filter(Boolean)) {
      const [x, y] = part.split("-").map(Number);
      for (let n = x; n <= (y || x); n++) focus.add(n);
    }
    const KW =
      /\b(const|let|var|function|return|if|else|for|of|in|import|from|export|default|await|async|type|interface|new|true|false|null|undefined|extends|class|switch|case)\b/;
    const hl = (src) => {
      let html = "";
      const re =
        /(\/\/.*$|\/\*.*?\*\/|#.*$)|("(?:\\.|[^"])*"|'(?:\\.|[^'])*'|`(?:\\.|[^`])*`)|(\b\d+(?:\.\d+)?\b)|([A-Za-z_$][\w$]*)|(\s+)|(.)/g;
      for (const m of src.matchAll(re)) {
        if (m[1]) html += `<span class="c">${esc(m[1])}</span>`;
        else if (m[2]) html += `<span class="s">${esc(m[2])}</span>`;
        else if (m[3]) html += `<span class="n">${esc(m[3])}</span>`;
        else if (m[4])
          html +=
            KW.test(m[4]) && m[4].match(KW)[0] === m[4]
              ? `<span class="k">${m[4]}</span>`
              : /^[A-Z]/.test(m[4])
                ? `<span class="t">${m[4]}</span>`
                : esc(m[4]);
        else html += esc(m[0]);
      }
      return html;
    };
    const rows = lines
      .map((l, i) => {
        const d = /^[+-] /.test(l) || /^[+-]$/.test(l) ? l[0] : " ";
        const body = d === " " ? l : l.slice(2);
        return `<div class="ln ${d === "+" ? "add" : d === "-" ? "del" : ""} ${focus.size && !focus.has(i + 1) ? "unfocus" : ""}"><span class="g">${d === " " ? i + 1 : d}</span><span class="code">${hl(body) || "&nbsp;"}</span></div>`;
      })
      .join("");
    const at = sc.t(sc.at, 1.6);
    return {
      html: `<div class="codecard" data-enter="rise 0.6 0.2"><div class="codehead"><span>${esc(sc.file || "")}</span>${sc.caption ? `<em>${esc(sc.caption)}</em>` : ""}</div><div class="codebody" id="${sc.id}-body">${rows}</div></div>`,
      js: focus.size
        ? `gm.timeline('#${sc.id}').fromTo('#${sc.id} .unfocus', { opacity: 1 }, { opacity: 0.28, duration: 0.5 }, ${num(at)});`
        : "",
    };
  },

  api(sc) {
    const pretty = (v) =>
      esc(typeof v === "string" ? v : JSON.stringify(v, null, 2));
    const at = sc.t(sc.at, 1.4);
    const ok = Number(sc.status) < 400;
    return {
      html: `<div class="api">
        <div class="apicard" data-enter="rise 0.6 0.2">
          <div class="apihead"><span class="method m-${esc(String(sc.method || "GET").toLowerCase())}">${esc(sc.method || "GET")}</span><span class="apiurl">${esc(sc.url)}</span><span class="send" id="${sc.id}-send">Send</span></div>
          ${sc.request ? `<div class="apilabel">Body</div><pre>${pretty(sc.request)}</pre>` : `<div class="apilabel muted">No body</div>`}
        </div>
        <div class="apicard resp" data-start="${num(at + 0.45)}" data-enter="fade-left 0.5">
          <div class="apihead"><span class="status ${ok ? "ok" : "bad"}">${esc(sc.status)}</span><span class="apiurl muted">${esc(sc.statusText || (ok ? "OK" : "Error"))}${sc.ms ? ` · ${esc(sc.ms)} ms` : ""}</span></div>
          <pre>${pretty(sc.response ?? "")}</pre>
          ${sc.note ? `<div class="apinote">${accentize(sc.note)}</div>` : ""}
        </div>
      </div>`,
      js: `gm.timeline('#${sc.id}').to('#${sc.id}-send', { scale: 0.9, duration: 0.12 }, ${num(at)}).to('#${sc.id}-send', { scale: 1, duration: 0.25, ease: 'back.out(2)' }, ${num(at + 0.12)});`,
    };
  },

  flow(sc) {
    const n = sc.nodes.length;
    if (n > 6) warn(`${sc.id}: ${n} flow nodes — 5 or fewer read best`);
    const span = Math.max(1.5, (sc.lines.at(-1)?.end ?? 3) - 1.2);
    const times = sc.nodes.map((_, i) =>
      Array.isArray(sc.at) ? sc.t(sc.at[i]) : 0.8 + (i * span) / Math.max(1, n),
    );
    const nodes = sc.nodes
      .map((label, i) => {
        const arrow = i
          ? `<div class="arrow" data-start="${num(times[i] - 0.15)}" data-enter="wipe-right 0.35"></div>`
          : "";
        return `${arrow}<div class="node ${sc.highlight === i ? "hi" : ""}" data-start="${num(times[i])}" data-enter="pop 0.45">${accentize(label)}</div>`;
      })
      .join("");
    return {
      html: `${sc.heading ? `<h2 class="heading" data-enter="fade-up 0.5">${accentize(sc.heading)}</h2>` : ""}<div class="flow">${nodes}</div>${sc.caption ? `<p class="caption-under" data-start="${num(times.at(-1) + 0.6)}" data-enter="fade 0.5">${accentize(sc.caption)}</p>` : ""}`,
      js: "",
    };
  },

  impact(sc) {
    const changed = (sc.changed || [])
      .map(
        (c, i) =>
          `<div class="imp" data-start="${num(0.6 + i * 0.45)}" data-enter="fade-up 0.45"><b>${accentize(c.name)}</b>${c.note ? `<span>${accentize(c.note)}</span>` : ""}</div>`,
      )
      .join("");
    const base = 0.8 + (sc.changed || []).length * 0.45;
    const same = (sc.untouched || [])
      .map(
        (u, i) =>
          `<div class="chip" data-start="${num(base + i * 0.2)}" data-enter="fade 0.35">${esc(u)}</div>`,
      )
      .join("");
    return {
      html: `<div class="impact">
        <div class="col"><h3 data-enter="fade 0.4">What it touches</h3>${changed}</div>
        ${same ? `<div class="col muted-col"><h3 data-start="${num(base - 0.2)}" data-enter="fade 0.4">Left alone</h3><div class="chips">${same}</div></div>` : ""}
      </div>`,
      js: "",
    };
  },

  // Numbered, not ticked: a ticked box reads as "already done", and QA can refer to "item 3".
  // Each item says what to do and what should happen; `detail` only goes in the PR comment.
  checklist(sc) {
    const n = sc.items.length;
    if (n > 6) warn(`${sc.id}: ${n} test items — 5 read best on screen`);
    const items = sc.items
      .map(item)
      .map((it, i) => {
        const p = partOf(it.part, `${sc.id} item ${i + 1}`);
        return `<li data-start="${num(itemAt(i, n))}" data-enter="fade-up 0.4"><span class="num">${i + 1}</span><span>${p ? `<span class="ipart">${esc(p.name)}</span>` : ""}${accentize(it.text)}</span></li>`;
      })
      .join("");
    const before = (sc.before || []).map((b) => accentize(item(b).text));
    return {
      html: `<div class="check"><h2 data-enter="fade-up 0.5">${accentize(sc.heading || "Worth testing")}</h2>${before.length ? `<p class="before" data-enter="fade 0.5 0.3"><b>Before you start:</b> ${before.join(" · ")}</p>` : ""}<ul>${items}</ul>
        <div class="foot" data-enter="fade 0.6 1">PR #${pr}${story.ticket ? " · " + esc(story.ticket) : ""}${story.branch ? " · " + esc(story.branch) : ""}</div></div>`,
      js: "",
    };
  },

  // The diff at a glance, from git (DIFF): lines by kind as removed|added bars, then what a reviewer
  // should know. Nothing here is typed by the agent except `heading` and `startWith`.
  summary(sc) {
    const d = DIFF;
    const rows = d.groups.filter((g) => g.id !== "generated");
    const max = Math.max(1, ...rows.flatMap((g) => [g.add, g.del]));
    const w = (n) => (n ? num(Math.max(5, (n / max) * 170)) : 0);
    const md = (t) => esc(t).replace(/`([^`]+)`/g, "<code>$1</code>");
    // All of it within about a second: it's read, not narrated line by line.
    const at = (i) => num(0.15 + i * 0.06);
    const row = (
      g,
      i,
    ) => `<div class="drow" data-start="${at(i)}" data-enter="fade-up 0.3">
        <span class="dlabel">${esc(g.label)}</span>
        <span class="dbars"><span class="dbar del"><i id="${sc.id}-d${i}" style="width:${w(g.del)}px"></i></span><span class="daxis"></span><span class="dbar add"><i id="${sc.id}-a${i}" style="width:${w(g.add)}px"></i></span></span>
        <span class="dnum"><b class="plus${g.add ? "" : " zero"}">+${g.add}</b> <b class="minus${g.del ? "" : " zero"}">−${g.del}</b></span>
        <span class="dfiles">${g.files} ${g.files === 1 ? "file" : "files"}</span></div>`;
    const gen = d.generated
      ? `<div class="drow gen" data-start="${at(rows.length)}" data-enter="fade-up 0.4"><span class="dlabel">Generated</span><span class="dgen">${esc(d.generated.parts.join(" · ") || `${d.generated.files} files`)}</span></div>`
      : "";
    const icon = { warn: "!", ok: "✓", info: "•" };
    const all = d.files?.map((f) => f.file) || [];
    const items = notes(d, {
      startWith: sc.startWith,
      name: (f) => shortName(f, all),
    })
      .slice(0, 7)
      .map(
        (n, i) =>
          `<li class="${n.tone}" data-start="${num(0.35 + i * 0.08)}" data-enter="fade-up 0.3"><span class="dic">${icon[n.tone]}</span><span>${md(n.text).replace(/\((\+\d+ −\d+)\)/, '<span class="nowrap">($1)</span>')}</span></li>`,
      )
      .join("");
    const grow = rows
      .flatMap((_, i) =>
        [`${sc.id}-d${i}`, `${sc.id}-a${i}`].map(
          (id) =>
            `.fromTo('#${id}', { scaleX: 0 }, { scaleX: 1, duration: 0.6, ease: 'expo.out' }, ${num(at(i) + 0.1)})`,
        ),
      )
      .join("");
    const head = esc(headline(d))
      .replace(/^\+(\d+)/, '<b class="plus">+$1</b>')
      .replace(/ −(\d+)/, ' <b class="minus">−$1</b>');
    return {
      html: `<div class="dsum"><h2 data-enter="fade-up 0.5">${accentize(sc.heading || "At a glance")}</h2>
        <p class="dhead" data-enter="fade 0.4 0.1">${head}</p>
        <div class="dcols"><div class="drows">${rows.map(row).join("")}${gen}</div><ul class="dnotes">${items}</ul></div></div>`,
      js: grow ? `gm.timeline('#${sc.id}')${grow};` : "",
    };
  },

  // The parts of a PR that does several things, numbered, each with its measured size.
  map(sc) {
    if (PARTS.length < 2)
      warn(`${sc.id}: a map needs story.parts with two or more parts`);
    const files = DIFF?.files || [];
    const times = PARTS.map((_, i) =>
      Array.isArray(sc.at) ? sc.t(sc.at[i]) : 0.9 + i * 0.5,
    );
    const cards = PARTS.map((p, i) => {
      const mine = p.files?.length
        ? files.filter((f) => matches(f.file, p.files))
        : [];
      const size = mine.length
        ? `+${mine.reduce((n, f) => n + f.add, 0)} −${mine.reduce((n, f) => n + f.del, 0)} · ${mine.length} ${mine.length === 1 ? "file" : "files"}`
        : "";
      return `<div class="part" data-start="${num(times[i])}" data-enter="fade-up 0.45"><span class="pnum">${i + 1}</span><div class="pbody"><b>${accentize(p.name)}</b>${p.what ? `<span>${accentize(p.what)}</span>` : ""}${size ? `<em>${esc(size)}</em>` : ""}</div></div>`;
    }).join("");
    return {
      html: `<div class="map"><div class="kicker" data-enter="fade-up 0.5 0.1">${esc(sc.kicker || `PR #${pr}${story.ticket ? " · " + story.ticket : ""}`)}</div>
        <h1 data-enter="rise 0.6 0.2">${accentize(sc.heading || story.title)}</h1>
        <div class="parts n-${PARTS.length}">${cards}</div></div>`,
      js: "",
    };
  },

  // Work on a shared time axis: what runs one after another vs side by side, a request waterfall.
  lanes(sc) {
    const groups = sc.groups || [];
    const times = laneTimes(sc);
    const max = times[0]?.max || 1;
    const W = 1060;
    const unit = sc.unit ? ` ${sc.unit}` : "";
    const step =
      [1, 2, 5, 10, 15, 30, 60, 120].find((x) => max / x <= 8) || max;
    const ticks = Array.from(
      { length: Math.floor(max / step) + 1 },
      (_, i) => i * step,
    )
      .map(
        (v) =>
          `<span style="left:${num((v / max) * W)}px">${v}${v === 0 ? "" : unit}</span>`,
      )
      .join("");
    let js = `gm.timeline('#${sc.id}')`;
    const html = groups
      .map((g, gi) => {
        const { at, done } = times[gi];
        const total =
          g.total ??
          `${Math.max(...g.lanes.map((l) => l.to)) - Math.min(...g.lanes.map((l) => l.from))}${unit}`;
        const rows = g.lanes
          .map((l, li) => {
            const id = `${sc.id}-g${gi}l${li}`;
            js += `.fromTo('#${id}', { scaleX: 0 }, { scaleX: 1, duration: ${num(Math.max(0.35, ((l.to - l.from) / max) * LANE_DRAW))}, ease: 'power1.inOut' }, ${num(at + 0.3 + (l.from / max) * LANE_DRAW)})`;
            return `<div class="lrow"><span class="llabel">${accentize(l.label)}</span><span class="ltrack"><i class="lbar ${g.tone || ""} ${l.tone || ""}" id="${id}" style="left:${num((l.from / max) * W)}px;width:${num(((l.to - l.from) / max) * W)}px">${l.note ? `<span>${esc(l.note)}</span>` : ""}</i></span></div>`;
          })
          .join("");
        // The total's data-start counts from its group's, not from the scene's.
        return `<div class="lgroup ${g.tone || ""}" data-start="${num(at)}" data-enter="fade-up 0.45"><div class="lhead"><b>${accentize(g.label)}</b><span class="ltotal" data-start="${num(done - at)}" data-enter="pop 0.4">${accentize(String(total))}</span></div>${rows}</div>`;
      })
      .join("");
    return {
      html: `<div class="lanes">${sc.heading ? `<h2 data-enter="fade-up 0.5">${accentize(sc.heading)}</h2>` : ""}${html}<div class="laxis" data-enter="fade 0.4 0.6">${ticks}</div>${sc.caption ? `<p class="caption-under" data-start="${num(Math.max(...times.map((x) => x.done)) + 0.4)}" data-enter="fade 0.5">${accentize(sc.caption)}</p>` : ""}</div>`,
      js: js + ";",
    };
  },

  chart(sc) {
    const max = Math.max(...sc.bars.map((b) => b.value)) || 1;
    const bars = sc.bars
      .map(
        (b, i) =>
          `<div class="brow"><span class="blabel">${esc(b.label)}</span><div class="btrack"><div class="bfill ${b.tone || ""}" id="${sc.id}-b${i}" style="width:${num((b.value / max) * 100)}%"></div></div><span class="bval" data-count="0 ${b.value}" data-count-delay="${num(0.6 + i * 0.35)}" data-count-suffix="${esc(sc.unit || "")}" data-count-decimals="${String(b.value).includes(".") ? 1 : 0}">0</span></div>`,
      )
      .join("");
    return {
      html: `<div class="chart"><h2 data-enter="fade-up 0.5">${accentize(sc.heading || "")}</h2>${bars}${sc.caption ? `<p class="caption-under">${accentize(sc.caption)}</p>` : ""}</div>`,
      js: `gm.timeline('#${sc.id}')${sc.bars.map((_, i) => `.fromTo('#${sc.id}-b${i}', { scaleX: 0 }, { scaleX: 1, duration: 1, ease: 'expo.out' }, ${num(0.6 + i * 0.35)})`).join("")};`,
    };
  },

  cards(sc) {
    const pts = (sc.points || [])
      .map(
        (p, i) =>
          `<li data-start="${num(0.8 + i * 0.6)}" data-enter="fade-up 0.45"><span>${accentize(p)}</span></li>`,
      )
      .join("");
    return {
      html: `<div class="cards"><h2 data-enter="fade-up 0.5">${accentize(sc.heading || "")}</h2><ul>${pts}</ul></div>`,
      js: "",
    };
  },
};

// ---------- assemble ----------
const CHAPTER = {
  title: "Intro",
  map: "Intro",
  lanes: "Timeline",
  footage: "Demo",
  compare: "Before & after",
  gallery: "Before & after",
  code: "How it works",
  api: "API",
  flow: "How it works",
  impact: "What it touches",
  checklist: "What to test",
  summary: "At a glance",
  chart: "Numbers",
  cards: "Context",
};
const chapters = [];
for (const sc of timeline) {
  const base = sc.chapter || CHAPTER[sc.type];
  const p = partOf(sc.part, sc.id);
  const name = p ? `${p.n} · ${p.name}: ${base}` : base;
  if (chapters.at(-1)?.title !== name)
    chapters.push({ title: name, start: num(sc.start), part: p?.id });
  sc.chapterName = name;
  sc.chapterHtml = p
    ? `<span class="cpart">${p.n}</span>${esc(p.name)} · ${esc(base)}`
    : esc(base);
}

let scenesHtml = "";
let js = `gm.timeline(null, { global: true }).fromTo('#progress', { scaleX: 0 }, { scaleX: 1, duration: ${TOTAL}, ease: 'linear' }, 0);\n`;
for (const sc of timeline) {
  const r = render[sc.type];
  if (!r)
    throw new Error(
      `${sc.id}: unknown scene type "${sc.type}" (${Object.keys(render).join(", ")})`,
    );
  const out = r(sc);
  const body = ["footage", "compare"].includes(sc.type)
    ? out.html
    : `<div class="stage">${out.html}</div>`;
  scenesHtml += `<section class="scene t-${sc.type}" id="${sc.id}" data-start="${sc.start}" data-duration="${sc.duration}" data-enter="fade 0.45" data-exit="fade 0.45">
  <div class="chapter">${sc.chapterHtml}</div>
  ${body}
</section>\n`;
  js += out.js + "\n";
}
const capsHtml = captions
  .map(
    (c) =>
      `<div class="cap ${c.who}" data-start="${c.at}" data-duration="${num(c.len + 0.25)}" data-enter="fade 0.2" data-exit="fade 0.2"><span class="who">${esc(VOICES[c.who].name)}</span><span class="txt">${esc(c.text)}</span></div>`,
  )
  .join("\n");
const audioHtml = audio
  .map((x) => `<audio src="${x.src}" data-start="${x.at}"></audio>`)
  .join("\n");
const ticks = chapters
  .slice(1)
  .map((c) => `<i style="left:${num((c.start / TOTAL) * 100)}%"></i>`)
  .join("");

const html = `<!doctype html>
<!-- Generated by the infi-pr-video skill's build.mjs from story.json — edit the story, not this file. -->
<html data-width="1920" data-height="1080" data-fps="30" data-duration="${TOTAL}">
<head><meta charset="utf-8"><link rel="stylesheet" href="style.css"></head>
<body>
<div class="bg"></div>
<div class="topbar"><div class="track"><div id="progress"></div>${ticks}</div><div class="prchip">PR #${pr}${story.ticket ? ` · ${esc(story.ticket)}` : ""}</div></div>
${scenesHtml}
<div class="caps">${capsHtml}</div>
${audioHtml}
<script>
${js}
</script>
</body></html>`;
fs.writeFileSync(path.join(VIDEO, "index.html"), html);
// The skill's look, then the project's colours (config `theme`).
const THEME = CONFIG.theme || {};
const cssVar = (name, value) =>
  value && /^[#\w(),.%\s-]+$/.test(value) ? `  --${name}: ${value};\n` : "";
fs.writeFileSync(
  path.join(VIDEO, "style.css"),
  `${fs.readFileSync(
    path.join(
      path.dirname(new URL(import.meta.url).pathname),
      "..",
      "assets",
      "style.css",
    ),
    "utf8",
  )}\n/* Project theme (infi-pr-video config) */\n:root {\n${cssVar("accent", THEME.accent)}${cssVar("accent-soft", THEME.accentSoft || (THEME.accent && `color-mix(in srgb, ${THEME.accent} 12%, white)`))}${cssVar("dev", THEME.dev)}}\n`,
);

const head = (() => {
  try {
    return sh("git", ["rev-parse", "HEAD"]);
  } catch {
    return null;
  }
})();
const tl = timeline.map((sc) => ({
  id: sc.id,
  type: sc.type,
  chapter: sc.chapterName,
  start: sc.start,
  end: num(sc.start + sc.duration),
  lines: sc.lines.map((l) => ({
    who: l.who,
    start: num(sc.start + l.start),
    end: num(sc.start + l.end),
    text: l.text,
  })),
  focus: (sc.focusTimes || []).map((f) => ({
    start: num(sc.start + f.start),
    end: num(sc.start + f.end),
    text: f.text,
  })),
  ...(sc.type === "footage"
    ? {
        clip: sc.clip,
        clipPlays: [
          num(sc.start + sc.clipStart),
          num(sc.start + sc.clipStart + sc.clipLen),
        ],
      }
    : {}),
}));
fs.writeFileSync(
  path.join(OUT, "timeline.json"),
  JSON.stringify({ total: TOTAL, chapters, scenes: tl }, null, 1),
);
for (const p of problems) console.warn(`⚠ ${p}`);
console.log(
  `Composition: ${path.join(VIDEO, "index.html")} — ${fmtTime(TOTAL)} (${TOTAL}s), ${timeline.length} scenes, ${captions.length} lines`,
);
console.log(
  `Chapters: ${chapters.map((c) => `${fmtTime(c.start)} ${c.title}`).join(" · ")}`,
);
if (a["no-render"]) process.exit(0);

// ---------- render ----------
const t0 = Date.now();
const raw = path.join(OUT, "render.mp4");
const r = spawnSync(
  "npx",
  [
    "-y",
    "givemotion@0.1.8",
    "render",
    path.join(VIDEO, "index.html"),
    "-o",
    raw,
    "--quality",
    a.draft ? "draft" : "standard",
    "--cache-key",
    `pr-${pr}`,
  ],
  { stdio: ["ignore", "inherit", "inherit"] },
);
if (r.status !== 0) throw new Error("givemotion render failed (see above)");
const final = path.join(OUT, `pr-${pr}.mp4`);
// Screen content at crf 27 with speech-grade mono audio is ~1.7 MB a minute and looks the same as
// the raw render: quicker to upload, and quicker to start playing on the PR.
// Mono first, then loudness, then a limiter: downmixing after loudnorm (-ac 1) summed two equal
// channels and pushed peaks ~3 dB over the ceiling.
const channels =
  Number(
    sh("ffprobe", [
      "-v",
      "error",
      "-select_streams",
      "a:0",
      "-show_entries",
      "stream=channels",
      "-of",
      "csv=p=0",
      raw,
    ]),
  ) || 1;
const AUDIO = `${channels > 1 ? "pan=mono|c0=0.5*c0+0.5*c1," : ""}loudnorm=I=-16:TP=-1.5:LRA=11,alimiter=limit=0.71:level=false`;
execFileSync("ffmpeg", [
  "-v",
  "error",
  "-y",
  "-i",
  raw,
  "-c:v",
  "libx264",
  "-preset",
  "slow",
  "-tune",
  "animation",
  "-pix_fmt",
  "yuv420p",
  "-crf",
  "27",
  "-af",
  AUDIO,
  "-ar",
  "48000",
  "-c:a",
  "aac",
  "-b:a",
  "64k",
  "-movflags",
  "+faststart",
  final,
]);
// Measured on the final AAC, which is what plays.
const meter = spawnSync(
  "ffmpeg",
  [
    "-hide_banner",
    "-nostats",
    "-i",
    final,
    "-af",
    "ebur128=peak=true:framelog=quiet",
    "-f",
    "null",
    "-",
  ],
  { encoding: "utf8" },
).stderr;
const loud = {
  lufs: Number(meter.match(/Integrated loudness:\s+I:\s+(-?[\d.]+) LUFS/)?.[1]),
  peak: Number(meter.match(/Peak:\s+(-?[\d.]+) dBFS/)?.[1]),
};
if (loud.peak > -1) {
  warn(`Audio peaks at ${loud.peak} dBTP after encoding (want ≤ −1)`);
  console.warn(`⚠ ${problems.at(-1)}`);
}
const titleScene =
  timeline.find((s) => ["title", "map"].includes(s.type)) || timeline[0];
execFileSync("ffmpeg", [
  "-v",
  "error",
  "-y",
  "-ss",
  String(titleScene.start + Math.min(2.2, titleScene.duration - 0.6)),
  "-i",
  final,
  "-frames:v",
  "1",
  "-q:v",
  "3",
  path.join(OUT, "poster.jpg"),
]);
const shots = [];
for (const sc of tl) {
  const late = [
    "checklist",
    "summary",
    "impact",
    "cards",
    "flow",
    "chart",
    "map",
    "lanes",
  ].includes(sc.type);
  shots.push([
    num(late ? sc.end - 1 : sc.start + Math.min(2, (sc.end - sc.start) / 2)),
    `${sc.id} ${sc.type}`,
  ]);
  for (const f of sc.focus) shots.push([num(f.start + 0.9), `${sc.id} focus`]);
  if (sc.type === "compare" || sc.type === "gallery")
    shots.push([num(sc.end - 1), `${sc.id} end`]);
}
await sheet(
  final,
  shots.map((s) => s[0]),
  path.join(OUT, "sheet.jpg"),
  shots.map((s) => `${s[1]} ${s[0].toFixed(1)}s`),
  { width: 640 },
);
const len = duration(final);
fs.writeFileSync(
  path.join(OUT, "summary.json"),
  JSON.stringify(
    {
      pr,
      sha: head,
      version: VIDEO_VERSION,
      builtAt: new Date().toISOString(),
      seconds: num(len),
      chapters,
      file: final,
      poster: path.join(OUT, "poster.jpg"),
      problems,
      staleClips,
      audio: loud,
      diff: DIFF,
      startWith: story.scenes.find((s) => s.type === "summary")?.startWith,
    },
    null,
    1,
  ),
);
console.log(
  `\n✔ ${final} — ${fmtTime(len)}, ${(fs.statSync(final).size / 1e6).toFixed(1)} MB, ${loud.lufs} LUFS / ${loud.peak} dBTP — rendered in ${((Date.now() - t0) / 1000).toFixed(0)}s`,
);
console.log(
  `Review: ${path.join(OUT, "sheet.jpg")} (one frame per scene and focus) and ${path.join(OUT, "timeline.json")}`,
);
