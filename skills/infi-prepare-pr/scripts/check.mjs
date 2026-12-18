// Is this branch's PR ready for a human reviewer? node check.mjs [--json] [--no-gates] [--offer]
//
// Prints one line per requirement (✅ done · 🟡 decide · ⏳ in progress · ❌ to do · ➖ not needed) and the
// next steps. Read-only except the project's gates (config `gates`), which may regenerate files
// (an i18n extract, a codegen step): their changes show up as uncommitted files.
// Exit code 0 = ready, 2 = not yet.
//
// --offer: for a PR that's out of draft, print the one line to end a reply with when the review or
// the video covers an older commit than the head (an offer to refresh them), or nothing. Skips the
// gates and always exits 0. Agents offer the refresh rather than starting it (SKILL.md step 8).
//
// Config, first hit wins (paths from the repository root): $INFI_PREPARE_PR_CONFIG,
// .agents/prepare-pr.config.mjs, prepare-pr.config.mjs. No file is fine; see SKILL.md "Configure".
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { pushState } from "./history.mjs";

// ---- helpers ----
function parseArgs(argv = process.argv.slice(2)) {
  if (argv.includes("--help") || argv.includes("-h")) {
    const head = [];
    for (const line of fs.readFileSync(process.argv[1], "utf8").split("\n")) {
      if (!line.startsWith("//")) break;
      head.push(line.replace(/^\/\/ ?/, ""));
    }
    console.log(head.join("\n"));
    process.exit(0);
  }
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith("--")) continue;
    const [k, v] = argv[i].slice(2).split("=");
    if (v !== undefined) out[k] = v;
    else if (argv[i + 1] && !argv[i + 1].startsWith("--")) out[k] = argv[++i];
    else out[k] = true;
  }
  return out;
}
const sh = (cmd, argv, opts = {}) =>
  execFileSync(cmd, argv, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    ...opts,
  }).trim();
/** Output of a command, or null when it fails. */
const run = (cmd, argv, opts) => {
  try {
    return sh(cmd, argv, opts);
  } catch {
    return null;
  }
};
/** Output of a command even when it exits non-zero (gh pr checks exits 8 while checks run). */
const output = (cmd, argv) => {
  try {
    return sh(cmd, argv);
  } catch (e) {
    return String(e.stdout ?? "").trim();
  }
};
const globToRegExp = (glob) => {
  const body = glob
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*\*\//g, "\u0001")
    .replace(/\*\*/g, "\u0000")
    .replace(/\*/g, "[^/]*")
    .replace(/\?/g, "[^/]")
    .replace(/\u0001/g, "(?:.*/)?")
    .replace(/\u0000/g, ".*");
  return new RegExp(`^${body}${glob.includes("*") ? "" : "(/.*)?"}$`);
};
/** `*.{ts,tsx}` → [`*.ts`, `*.tsx`] (one level of braces, enough for globs in a config). */
const expand = (glob) => {
  const m = glob.match(/^(.*?)\{([^{}]*)\}(.*)$/);
  return m ? m[2].split(",").flatMap((alt) => expand(m[1] + alt + m[3])) : [glob];
};
const matches = (file, globs = []) =>
  globs.flatMap(expand).some((g) => globToRegExp(g).test(file));

const a = parseArgs();
const REPO = run("git", ["rev-parse", "--show-toplevel"]) || process.cwd();

// ---- config ----
const DEFAULTS = {
  /** The branch PRs merge into. Default: the repository's default branch. */
  base: undefined,
  /**
   * The ticket the PR description must reference, or null for none. `pattern` is a regex source
   * ("ABC-\\d+", "#\\d+"); `none` is the escape hatch for chores ("[no-ticket]").
   */
  ticket: null,
  /** Conventional Commits titles (`type(scope): summary`): true, false, or "auto" (from the base's history). */
  conventional: "auto",
  /** Branch names must match this regex source; null checks nothing. */
  branchPattern: null,
  /**
   * Local gates CI would otherwise fail on later: { name, run, when?, fix? }. `run` is a shell
   * command; `when` globs limit it to PRs that touch matching files; `fix` is the next step shown
   * when it fails.
   */
  gates: [],
  /**
   * Files a later commit may change without making the code review stale. Not agent instructions
   * (AGENTS.md, CLAUDE.md, rules, skills): those change behaviour and need a review.
   */
  reviewExempt: ["docs/**", "**/README.md", "CHANGELOG.md"],
  /** The PR video row (infi-pr-video). false: never needed. */
  video: true,
  /** CI check names that never block (advisory jobs). */
  ignoreChecks: [],
};
const CONFIG_FILES = [".agents/prepare-pr.config.mjs", "prepare-pr.config.mjs"];
async function loadConfig() {
  const named = process.env.INFI_PREPARE_PR_CONFIG;
  const file = named
    ? path.resolve(REPO, named)
    : CONFIG_FILES.map((f) => path.join(REPO, f)).find((f) =>
        fs.existsSync(f),
      );
  if (named && !fs.existsSync(file)) throw new Error(`No config file at ${file}`);
  if (!file) return { ...DEFAULTS, file: null };
  const mod = await import(pathToFileURL(file).href);
  let user = mod.default ?? mod.config ?? {};
  if (typeof user === "function") user = await user({ repo: REPO });
  return { ...DEFAULTS, ...user, file };
}
const CONFIG = await loadConfig();

// The PR video skill, when installed beside this one: its file kinds decide whether a PR needs a
// video, and its changedSince ignores files that only came in with a merge of the base.
let video = null;
let videoError = null;
const VIDEO_LIB = new URL("../../infi-pr-video/scripts/lib.mjs", import.meta.url);
if (CONFIG.video !== false && fs.existsSync(VIDEO_LIB)) {
  try {
    video = await import(VIDEO_LIB.href);
  } catch (e) {
    videoError = String(e.message || e).split("\n")[0];
  }
}

const items = [];
// `outdated`: why the row doesn't cover the head (an older commit, or no review yet), which a new
// run fixes. `--offer` names only these, not findings left on purpose or a skipped video.
const add = (key, state, text, next, extra = {}) =>
  items.push({ key, state, text, next, ...extra });
const ICON = { ok: "✅", decide: "🟡", wait: "⏳", todo: "❌", skip: "➖" };
/** Commit statuses agents post; they're verdicts, not CI (config `agentStatuses` adds more). */
const AGENT_STATUSES = ["agent-review", ...(CONFIG.agentStatuses || [])];
const TYPES = "feat|fix|chore|ci|docs|refactor|test|perf|build|style|revert";
const CONVENTIONAL = new RegExp(`^(${TYPES})(\\([^)]+\\))?!?: \\S`);

// ---- base branch ----
let defaultBranchName;
const defaultBranch = () => (defaultBranchName ??= findDefaultBranch());
const findDefaultBranch = () => {
  const ref = run("git", ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"]);
  if (ref) return ref.replace(/^origin\//, "");
  return (
    run("gh", [
      "repo",
      "view",
      "--json",
      "defaultBranchRef",
      "--jq",
      ".defaultBranchRef.name",
    ]) || "main"
  );
};
let pr = null;
const prJson = run("gh", [
  "pr",
  "view",
  "--json",
  "number,title,body,baseRefName,isDraft,state,headRefOid,url,author",
]);
if (prJson) pr = JSON.parse(prJson);
// An open PR's own base wins (a stacked PR targets its parent branch); config.base is for new PRs.
const BASE =
  (pr?.state === "OPEN" && pr.baseRefName) || CONFIG.base || defaultBranch();
const ORIGIN_BASE = `origin/${BASE}`;
run("git", ["fetch", "--quiet", "origin", BASE]);
const baseKnown = run("git", ["rev-parse", "--verify", "--quiet", ORIGIN_BASE]) !== null;

const conventional =
  CONFIG.conventional === "auto"
    ? (() => {
        const subjects = (
          run("git", ["log", "--format=%s", "-40", "--no-merges", ORIGIN_BASE]) ||
          ""
        )
          .split("\n")
          .filter(Boolean);
        return (
          subjects.length >= 5 &&
          subjects.filter((s) => CONVENTIONAL.test(s)).length >=
            subjects.length * 0.6
        );
      })()
    : Boolean(CONFIG.conventional);
const ticketRe = CONFIG.ticket?.pattern
  ? new RegExp(CONFIG.ticket.pattern, "i")
  : null;
const ticketNone = CONFIG.ticket?.none || null;

// ---- branch ----
const branch = sh("git", ["branch", "--show-current"]);
const head = sh("git", ["rev-parse", "HEAD"]);
const ticketFromBranch = ticketRe ? branch.match(ticketRe)?.[0] : null;
if ([BASE, defaultBranch(), ""].includes(branch)) {
  add(
    "branch",
    "todo",
    `on ${branch || "a detached HEAD"}`,
    `Create a branch${conventional ? " (<type>/<slug>)" : ""}.`,
  );
} else if (!baseKnown) {
  add(
    "branch",
    "todo",
    `${branch}: can't compare with ${ORIGIN_BASE} (fetch failed, or no remote named origin)`,
    `Fix the remote (git fetch origin ${BASE}); until then the review, video and gate rows can't tell what changed.`,
  );
} else {
  const named = CONFIG.branchPattern
    ? new RegExp(CONFIG.branchPattern).test(branch)
    : true;
  const behind = Number(
    run("git", ["rev-list", "--count", `HEAD..${ORIGIN_BASE}`]) ?? 0,
  );
  let conflicts = [];
  if (behind) {
    try {
      sh("git", [
        "merge-tree",
        "--write-tree",
        "--name-only",
        ORIGIN_BASE,
        "HEAD",
      ]);
    } catch (e) {
      // stdout: the tree id, the conflicted paths, a blank line, then messages.
      const lines = String(e.stdout ?? "")
        .split("\n")
        .slice(1);
      conflicts = lines.slice(
        0,
        lines.indexOf("") === -1 ? undefined : lines.indexOf(""),
      );
    }
  }
  const notes = [
    named ? null : `name doesn't match ${CONFIG.branchPattern}`,
    behind ? `${behind} commits behind ${BASE}` : `up to date with ${BASE}`,
  ].filter(Boolean);
  if (conflicts.length)
    add(
      "branch",
      "todo",
      `${branch}: conflicts with ${BASE} in ${conflicts.join(", ")}`,
      `Ask before merging or rebasing ${BASE} in.`,
    );
  else add("branch", "ok", `${branch} (${notes.join("; ")})`);
}

// ---- working tree ----
const dirty = sh("git", ["status", "--porcelain"]).split("\n").filter(Boolean);
if (dirty.length)
  add(
    "commit",
    "todo",
    `${dirty.length} uncommitted file(s): ${dirty
      .slice(0, 5)
      .map((l) => l.replace(/^\s*\S+\s+/, ""))
      .join(", ")}${dirty.length > 5 ? ", …" : ""}`,
    "Commit this branch's work (never .env files or credentials).",
  );
else add("commit", "ok", "working tree clean");

// ---- pushed ----
const upstream = run("git", [
  "rev-parse",
  "--abbrev-ref",
  "--symbolic-full-name",
  "@{u}",
]);
if (!upstream) add("push", "todo", "not pushed yet", "git push -u origin HEAD");
else {
  const [behindRemote, ahead] = (
    run("git", ["rev-list", "--left-right", "--count", `${upstream}...HEAD`]) ||
    "0 0"
  )
    .split(/\s+/)
    .map(Number);
  const state = behindRemote
    ? pushState((argv) => sh("git", argv), upstream)
    : "";
  if (upstream === ORIGIN_BASE)
    add(
      "push",
      "todo",
      `this branch tracks ${upstream}, so a plain push would go to ${BASE}`,
      `git push -u origin HEAD:${branch} (pushes to its own branch and tracks it).`,
    );
  else if (state === "rewrote")
    add(
      "push",
      "todo",
      `HEAD rewrote ${behindRemote} commit(s) already pushed to ${upstream} (an amend or a rebase)`,
      "Pushing needs a force-push (git push --force-with-lease): ask the user first. Don't pull, which would undo the rewrite.",
    );
  else if (behindRemote)
    add(
      "push",
      "todo",
      `${upstream} has ${behindRemote} commit(s) this checkout lacks`,
      "Pull them (git pull --rebase) before pushing; ask if they conflict. Never force-push over them.",
    );
  else if (ahead)
    add("push", "todo", `${ahead} commit(s) not pushed`, "git push");
  else add("push", "ok", `pushed to ${upstream}`);
}

// ---- changed files (what the PR touches) ----
const mergeBase = run("git", ["merge-base", ORIGIN_BASE, "HEAD"]);
const lines = (out) => (out || "").split("\n").filter(Boolean);
// The PR's files: committed since the merge base, plus uncommitted and untracked work (the gates
// run before committing, and a fresh branch may have nothing committed yet).
const changed = [
  ...new Set([
    ...(mergeBase
      ? lines(run("git", ["diff", "--name-only", `${mergeBase}...HEAD`]))
      : []),
    ...lines(run("git", ["diff", "--name-only", "HEAD"])),
    ...lines(run("git", ["ls-files", "--others", "--exclude-standard"])),
  ]),
];
/**
 * The PR's own files changed between a commit and HEAD (a merge of the base doesn't count), or
 * null when that commit isn't in this history.
 */
const changedSince = (sha) => {
  if (!sha || run("git", ["merge-base", "--is-ancestor", sha, "HEAD"]) === null)
    return null;
  if (video?.changedSince) return video.changedSince(sha, ORIGIN_BASE);
  return (run("git", ["diff", "--name-only", `${sha}..HEAD`]) || "")
    .split("\n")
    .filter(Boolean);
};

// ---- PR ----
const ticketHint = ticketRe
  ? ` plus ${ticketFromBranch ? `a reference to ${ticketFromBranch}` : "the ticket"}${ticketNone ? ` (or ${ticketNone})` : ""}`
  : "";
if (!pr || pr.state !== "OPEN") {
  add(
    "pr",
    "todo",
    pr ? `PR #${pr.number} is ${pr.state.toLowerCase()}` : "no PR yet",
    `Open a draft against ${BASE}: ${conventional ? 'title "<type>(<scope>): <summary>", ' : ""}body says why${ticketHint}.`,
  );
} else {
  const problems = [];
  if (conventional && !CONVENTIONAL.test(pr.title))
    problems.push("title isn't <type>(<scope>): <summary>");
  if (
    ticketRe &&
    !ticketRe.test(pr.body || "") &&
    !(ticketNone && (pr.body || "").includes(ticketNone))
  )
    problems.push(
      `description has no ticket reference${ticketNone ? ` or ${ticketNone}` : ""}`,
    );
  const label = `#${pr.number}${pr.isDraft ? " (draft)" : ""} → ${pr.baseRefName} · ${pr.title}`;
  if (problems.length)
    add(
      "pr",
      "todo",
      `${label}: ${problems.join("; ")}`,
      "Fix with gh pr edit (title/body/base).",
    );
  else add("pr", "ok", label);
}
const open = pr && pr.state === "OPEN";

const repo = open
  ? run("gh", [
      "repo",
      "view",
      "--json",
      "nameWithOwner",
      "--jq",
      ".nameWithOwner",
    ])
  : null;
const comments = (marker) => {
  if (!open || !repo) return [];
  const out = run("gh", [
    "api",
    `repos/${repo}/issues/${pr.number}/comments`,
    "--paginate",
    "--jq",
    `[.[] | select(.body | contains("${marker}")) | {body, html_url, created_at, user: .user.login, association: .author_association}]`,
  ]);
  // Only comments by people who can push (or the PR's author) count: anyone can paste a trailer.
  return lines(out)
    .flatMap((l) => JSON.parse(l))
    .filter(
      (c) =>
        ["OWNER", "MEMBER", "COLLABORATOR"].includes(c.association) ||
        c.user === pr.author?.login,
    );
};
const trailer = (body, name) =>
  Object.fromEntries(
    [
      ...(
        body.match(new RegExp(`<!-- ${name} ([^>]*)-->`))?.[1] ?? ""
      ).matchAll(/(\w+)=(\S+)/g),
    ].map((m) => [m[1], m[2]]),
  );

// ---- CI (checks on the pushed head) ----
if (!open) add("ci", "wait", "starts when the PR is open");
else {
  let checks = null;
  let raw = "";
  let ciError = "";
  try {
    raw = sh("gh", ["pr", "checks", String(pr.number), "--json", "name,bucket,link"]);
  } catch (e) {
    // gh exits 8 while checks are pending, with the JSON on stdout.
    raw = String(e.stdout ?? "").trim();
    ciError = String(e.stderr ?? "").trim();
  }
  try {
    checks = JSON.parse(raw || "null");
  } catch {}
  // gh exits 8 while checks run and says "no checks reported" when there are none; anything else
  // that leaves no JSON is an error, not "no CI".
  if (!checks && /no checks reported/i.test(ciError)) checks = [];
  checks = checks?.filter((c) => !AGENT_STATUSES.includes(c.name)) ?? null;
  const by = (b) => (checks ?? []).filter((c) => c.bucket === b);
  const stale = pr.headRefOid !== head;
  const advisory = (c) => CONFIG.ignoreChecks.includes(c.name);
  const failed = [...by("fail"), ...by("cancel")].filter((c) => !advisory(c));
  const ignored = by("fail").filter(advisory).length
    ? ` · ignored advisory failures: ${by("fail")
        .filter(advisory)
        .map((c) => c.name)
        .join(", ")}`
    : "";
  if (!checks)
    add(
      "ci",
      "todo",
      `couldn't read CI checks: ${ciError.split("\n")[0] || "gh pr checks failed"}`,
      "Check gh (gh auth status; gh pr checks needs --json support) and re-run.",
    );
  else if (!checks.length) add("ci", "skip", "no CI checks on this PR");
  else if (failed.length)
    add(
      "ci",
      "todo",
      `failed: ${failed.map((c) => `${c.name} (${c.link})`).join(", ")}${ignored}`,
      "Read the failed job's log (gh run view <run-id> --log-failed) and fix, or re-run once if it is flaky.",
    );
  else if (by("pending").length)
    add(
      "ci",
      "wait",
      `${by("pass").length}/${checks.length - by("skipping").length} passed, running: ${by(
        "pending",
      )
        .map((c) => c.name)
        .join(", ")}${stale ? " (for the previous push)" : ""}${ignored}`,
    );
  else
    add(
      "ci",
      stale ? "wait" : "ok",
      `${by("pass").length} checks passed${stale ? " on the previous push; the new one hasn't reported yet" : ""}${ignored}`,
    );
}

// ---- agent code review on the head ----
// Receipts from infi-code-review-next (skill=next) and infi-code-review share the trailer prefix.
const receipts = comments("<!-- infi-code-review ");
if (!open) add("review", "todo", "no PR to review yet", "Open the PR first.");
else if (!receipts.length)
  add(
    "review",
    "todo",
    "no code review receipt",
    "Run infi-code-review-next on the head (step 4).",
    { outdated: "there's no code review yet" },
  );
else {
  const last = receipts.at(-1);
  const t = trailer(last.body, "infi-code-review");
  // A receipt for a commit this checkout doesn't have yet (a teammate pushed): pull first.
  const aheadOfUs =
    t.sha &&
    t.sha !== head &&
    run("git", ["merge-base", "--is-ancestor", head, t.sha]) !== null;
  const since = t.dirty === "yes" ? null : changedSince(t.sha);
  const prodSince =
    since?.filter((f) => !matches(f, CONFIG.reviewExempt)) ?? null;
  const verdict = `${t.verdict ?? "?"}${Number(t.blocking) ? `, ${t.blocking} blocking` : ""}${Number(t.questions) ? `, ${t.questions} decision(s)` : ""}`;
  // 🟡 "Ready if…": nothing blocks, but the receipt lists decisions (Q1…) the author makes
  // before merging. Mergeable, so it doesn't hold back "ready".
  const blocked = t.verdict === "not-ready" || Number(t.blocking) > 0;
  const decide =
    !blocked && (t.verdict === "conditional" || Number(t.questions) > 0);
  // The review also posts an `agent-review` commit status on the commit it reviewed. A status
  // belongs to one commit, so a later docs-only push leaves the head without one.
  const status = run("gh", [
    "api",
    `repos/${repo}/commits/${head}/status`,
    "--jq",
    '.statuses[] | select(.context == "agent-review") | .state',
  ]);
  const onHead = status
    ? `agent-review ${status} on the head`
    : t.sha === head
      ? "no agent-review status"
      : "the head has no agent-review status yet";
  if (t.dirty === "yes")
    add(
      "review",
      "todo",
      `last receipt (${last.html_url}) reviewed uncommitted changes, so it covers no commit`,
      "Re-run infi-code-review-next on the pushed head (step 4).",
      { outdated: "the code review covers uncommitted changes, not a commit" },
    );
  else if (aheadOfUs)
    add(
      "review",
      "todo",
      `last receipt covers ${t.sha.slice(0, 7)}, a newer commit this checkout lacks`,
      "Pull the branch (git pull --rebase), then run this check again.",
    );
  else if (t.sha && (t.sha === head || (prodSince && !prodSince.length)))
    add(
      "review",
      blocked ? "todo" : decide ? "decide" : "ok",
      `${verdict} at ${t.sha.slice(0, 7)} (${last.html_url}) · ${onHead}`,
      blocked
        ? `${Number(t.deferred) ? `Apply the ${t.deferred} deferred autofix(es) from the receipt, then show` : "Show"} the blocking findings and ask whether to fix them (step 6).`
        : decide
          ? `${Number(t.deferred) ? `Apply the ${t.deferred} deferred autofix(es) from the receipt. ` : ""}Show the receipt's decisions (Q1…) and ask, for each, to fix or accept it (step 6).`
          : Number(t.deferred)
            ? `Apply the ${t.deferred} deferred autofix(es) from the receipt (step 6).`
            : undefined,
    );
  else
    add(
      "review",
      "todo",
      `last receipt covers ${t.sha?.slice(0, 7) ?? "?"} (${verdict}); ${prodSince ? `${prodSince.length} file(s) to review changed since` : "not in this history (rebased?)"}`,
      prodSince
        ? `Re-run infi-code-review-next on the head with since:${t.sha} (step 4).`
        : "Re-run infi-code-review-next on the whole PR (step 4).",
      {
        outdated: `the code review covers ${t.sha?.slice(0, 7) ?? "an older commit"}`,
      },
    );
}

// ---- PR video ----
const SHOWN_SKIP = ["none", "tests", "i18n"];
if (CONFIG.video === false) add("video", "skip", "not used in this project");
else if (videoError)
  add(
    "video",
    "todo",
    `infi-pr-video failed to load: ${videoError}`,
    "Fix the PR video config (node <infi-pr-video>/scripts/config.mjs shows it).",
  );
else if (!video)
  add("video", "skip", "infi-pr-video isn't installed beside this skill");
else if (!changed.some((f) => video.kindOf(f)[0] !== "none"))
  add("video", "skip", "not needed: nothing here reaches production");
else {
  const posts = comments("<!-- infi-pr-video ");
  const t = posts.length ? trailer(posts.at(-1).body, "infi-pr-video") : null;
  if (!t?.video || !t.sha)
    add(
      "video",
      "todo",
      posts.length ? "comment exists but links no video" : "no PR video yet",
      "Run infi-pr-video in a subagent (step 4).",
      { outdated: "there's no PR video yet" },
    );
  else {
    const since = changedSince(t.sha);
    const shown =
      since?.filter((f) => !SHOWN_SKIP.includes(video.kindOf(f)[0])) ?? null;
    if (t.sha === head || (shown && !shown.length))
      add("video", "ok", `covers ${t.sha.slice(0, 7)} · ${t.video}`);
    else
      add(
        "video",
        "todo",
        `covers ${t.sha.slice(0, 7)}; ${shown ? `${shown.length} shown file(s) changed since` : "not in this history"}`,
        "Update it with infi-pr-video in a subagent (step 4).",
        { outdated: `the video covers ${t.sha.slice(0, 7)}` },
      );
  }
}

// ---- the project's local gates ----
for (const gate of CONFIG.gates || []) {
  const name = gate.name || gate.run;
  if (a["no-gates"] || a.offer) add(name, "skip", "skipped (--no-gates)");
  else if (gate.when && !changed.some((f) => matches(f, gate.when)))
    add(name, "skip", "no matching changes");
  else if (
    (() => {
      try {
        execFileSync("sh", ["-c", gate.run], {
          cwd: REPO,
          stdio: "ignore",
          timeout: (gate.timeout ?? 600) * 1000,
        });
        return true;
      } catch {
        return false;
      }
    })()
  )
    add(name, "ok", "passed");
  else
    add(
      name,
      "todo",
      `failed: ${gate.run}`,
      gate.fix || `Run \`${gate.run}\`, fix what it reports, then commit.`,
    );
}

const ready = items.every((i) => ["ok", "decide", "skip"].includes(i.state));
if (a.offer) {
  const outdated = items.filter((i) => i.outdated).map((i) => i.outdated);
  if (open && !pr.isDraft && outdated.length)
    console.log(
      `PR #${pr.number} is at ${head.slice(0, 7)}, but ${outdated.join(" and ")}. Want me to refresh ${outdated.length > 1 ? "them" : "it"} (infi-prepare-pr)?`,
    );
  process.exit(0);
}
if (a.json) {
  console.log(
    JSON.stringify(
      {
        ready,
        branch,
        base: BASE,
        head,
        config: CONFIG.file ? path.relative(REPO, CONFIG.file) : null,
        viewer: run("gh", ["api", "user", "--jq", ".login"]),
        pr: pr && {
          number: pr.number,
          url: pr.url,
          isDraft: pr.isDraft,
          author: pr.author?.login,
        },
        items,
      },
      null,
      1,
    ),
  );
} else {
  console.log(
    `PR readiness · ${branch} @ ${head.slice(0, 7)} → ${BASE}${pr ? ` · ${pr.url}` : ""}\n`,
  );
  const width = Math.max(7, ...items.map((i) => i.key.length));
  for (const i of items)
    console.log(`  ${ICON[i.state]} ${i.key.padEnd(width)} ${i.text}`);
  const next = items.filter((i) => i.next && i.state === "todo");
  const decisions = items.filter((i) => i.next && i.state === "decide");
  console.log(
    ready
      ? `\nReady for a human reviewer.${decisions.map((i) => `\n  - ${i.key}: ${i.next}`).join("")}`
      : `\nNext:\n${[...next, ...decisions].map((i) => `  - ${i.key}: ${i.next}`).join("\n") || "  - wait for the ⏳ items"}`,
  );
}
process.exit(ready ? 0 : 2);
