---
name: infi-prepare-pr
description: Get the current branch's PR ready for a human reviewer, and keep it ready. Everything committed and pushed, the PR open with a proper title (and ticket, when the project uses one), CI green, an infi-code-review-next receipt (verdict label and agent-review commit status) on the latest commit with its small fixes applied, and the PR video made and posted. Review and video run in parallel subagents while CI runs. Use when the user says "prepare the PR", "get this PR ready", "make it ready for review", "open a PR for this", "ship this branch", "is my PR ready", "refresh the review and video" or "infi-prepare-pr", or says yes to your offer to run it. Offer it (don't start it) when a change is finished, and after a round of pushes to a PR that is out of draft whose review or video covers an older commit.
---

# Prepare a PR

Take a finished change on the current branch and get it **ready for a human reviewer**. That
means five things:

1. Everything is committed and pushed.
2. The PR is open against its base, with a title that follows the project's convention and,
   when the project uses tickets, a ticket reference.
3. CI is green on the head commit.
4. An agent code review covers the head: its receipt is on the PR, with the verdict label
   (`agent-approved` / `agent-ready-if` / `agent-needs-changes`) and an `agent-review` status
   on the commit. Its eligible small fixes are applied and pushed.
5. The PR video covers the head and is posted on the PR. PRs that touch only docs, agent
   settings or CI don't need one.

`scripts/check.mjs` checks all five in a few seconds. Run it first, again whenever something
lands, and once more at the end. It is the source of truth: don't report "ready" from memory.

```bash
C=<this skill's directory>/scripts
node $C/check.mjs          # readiness table + next steps; exit 0 = ready, 2 = not yet
node $C/check.mjs --json   # the same, for scripts
node $C/check.mjs --no-gates   # skip the project's local gates (a quick re-check)
node $C/check.mjs --offer      # out of draft: the line offering to refresh a stale review or video (step 8)
```

Each row is ✅ done, 🟡 decide, ⏳ in progress, ❌ to do, or ➖ not needed. A row stays current
across later commits that can't affect it:

- **Review**: a commit after the receipt that touches only files in `reviewExempt` (by default
  `docs/**`, READMEs and `CHANGELOG.md`) keeps the review current. Code, scripts, CI, agent
  instructions and skills need a new review.
- **Video**: anything that doesn't reach production keeps it current: docs, agent settings,
  CI, tests and translation catalogs (the kinds `infi-pr-video` classifies).

Files that only came in with a merge of the base don't count either: they were reviewed and
filmed in their own PRs. Anything else makes the row stale, and the "Next" list says what to do.

**Time:** CI, the review and the video run at the same time, so most of the work is waiting. Do
the local steps quickly and start the parallel work as early as possible.

## Configure

No configuration is needed. `check.mjs` reads an optional `.agents/prepare-pr.config.mjs` or
`prepare-pr.config.mjs` at the repository root (or the file `$INFI_PREPARE_PR_CONFIG` names):

```js
export default {
  base: "develop", // for new PRs; an open PR keeps its own base (stacked PRs). Default: the repo's default branch
  ticket: { pattern: "ABC-\\d+", none: "[no-ticket]" }, // default: no ticket required
  conventional: "auto", // Conventional Commits titles: true | false | "auto" (from the base's history)
  branchPattern: "^(feat|fix|chore)/[a-z0-9-]+$", // default: not checked
  gates: [
    // local checks CI would fail on 10 minutes later; `when` limits them to matching files
    { name: "i18n", run: "pnpm run i18n:check", when: ["**/*.{ts,tsx}"], fix: "Fill every locale, then commit the catalogs.", timeout: 600 },
  ],
  reviewExempt: ["docs/**", "**/README.md", "**/locales/**"], // later commits that keep the review current
  video: true, // false: this project has no PR videos
  ignoreChecks: ["Audit"], // advisory CI jobs that never block
  agentStatuses: ["agent-qa"], // commit statuses other agents post (verdicts, not CI)
};
```

The project's own instructions (`AGENTS.md`, `CLAUDE.md`, `CONTRIBUTING.md`) still decide the
branch names, commit message style, lint and format commands, and which tracker tickets live
in. Read them in step 1.

## 1. Check

Run `check.mjs` and read the table. If a PR exists that someone else opened (`pr.author` differs
from `viewer` in `--json`), stop and ask before pushing to it or posting on it. Read the project's instructions
for commit style, local gates and ticket conventions.

## 2. Fix what's local, in this order

Invoking this skill is the user's request to commit, push and open the PR for **this branch's
work**. Anything beyond that needs a question first (see "Ask first").

- **On the base branch:** branch off with a name that follows the project's convention
  (`<type>/<ticket>/<slug>` or `<type>/<slug>` when it has none). If the project uses tickets
  and you don't know this one, look for it with the tracker's CLI from what the change does,
  or ask. Don't rename an existing branch that has a PR.
- **Uncommitted files:** commit only what belongs to this change. If unrelated edits are mixed
  in, ask which ones go.
  - Never commit `.env*`, credentials or local agent settings (`.claude/settings.local.json`).
  - Message in the project's style, ending with the attribution line your harness uses.
  - Before committing, run the gates CI would otherwise fail on later: the project's lint and
    format check on the changed files (format them, then re-stage), and its typecheck in the
    background (fix what it finds before step 4 starts).
- **A gate row ❌:** do what its "Next" line says, then commit the result with the change.
- **Behind the base:** a note only, unless the row is ❌ for conflicts. Then ask whether to
  merge the base in. Never rebase or force-push without asking.
- **Push:** `git push -u origin HEAD`. If the remote has commits this checkout lacks (a
  teammate's, or a bot's), run `git pull --rebase` first, ask if that conflicts, and never
  force-push over them. The exception is when `check.mjs` says HEAD rewrote pushed commits (an
  amend or a rebase): don't pull, which would undo it; pushing needs `--force-with-lease`, so
  ask first. If the branch tracks the base branch itself, push with
  `git push -u origin HEAD:<branch>`.

## 3. Open the PR

```bash
gh pr create --draft --base <base> --title "<title in the project's convention>" --body "$(cat <<'BODY'
<Why this change exists, then what it changes, in plain language for a teammate without
context. High level; as short as the change allows.>

<Closes TICKET-123, when the project uses tickets>

<attribution line your harness uses for PR descriptions>
BODY
)"
```

- Open it as a **draft**. CI runs on drafts too, and nobody gets pulled in before the review
  and video are there. Step 7 asks before marking it ready.
- If the PR exists but the PR row is ❌ (wrong title, base or missing ticket), fix it with
  `gh pr edit`.

## 4. Start the review and the video (parallel, background)

As soon as the head is pushed and the PR exists, start whichever of these the table says are
missing or stale, as **background subagents** in one message. Don't wait for CI; it runs on
its own. Neither changes the working tree: the review defers its autofixes to you, and the
video works in its own cache directory. But the video's dev server serves this checkout, so it
films whatever the working tree holds.

**Review**, when its row is ❌:

> Run the `infi-code-review-next` skill on PR #N (head `<sha>`). This run is started by
> `infi-prepare-pr`: defer Autofix, and don't fast-forward, install or build in this checkout
> (the video's dev server serves it). Post the receipt, the verdict label and the `agent-review`
> commit status exactly as the skill says. Reply with the verdict, then every blocking finding
> in full (file:line, impact, fix), every open decision (`Q1…`) as written, every deferred
> autofix candidate in full (fix letter, files, the ⭐ approach, the red test or check that
> verifies it), then the remaining findings one line each.

If a receipt exists for an earlier head that is still in this branch's history, review only
what's new: add `since:<receipt sha>` (the "Next" line prints it). The review reruns from that
head, checks earlier findings and open decisions, and posts a receipt for the current head.
When the receipt's commit is gone (a rebase), review the whole PR.

If the review comes back **⚠️ Incomplete** (no receipt), don't start it again: report what
evidence it was missing and ask the user how to proceed.

**Video**, when its row is ❌ (➖ means no video is needed):

> Run the `infi-pr-video` skill for PR #N on this checkout, and publish with
> `publish.mjs --post`. Reply with the video link, the length, and anything you couldn't show
> or verify.

If the change has nothing a reviewer could see or test (dev tooling only, such as a removed
`package.json` script), ask the user whether to skip the video, or make a short one for the
developers who'll use it, and say which in the report. The video skill updates an existing
video in a few minutes rather than remaking it.

**While they run, leave the working tree alone: no edits, no commits.** They review and record
the pushed head; an edit ends up in the footage and a new commit makes both stale. Queue any
fixes, the review's autofixes included, until both have reported back.

## 5. Watch CI

Start `gh pr checks <N> --watch --interval 30` in the background. You'll be told when it exits,
so don't poll. It also lists the `agent-review` commit status (and any `agentStatuses` the config
names): those are agents' verdicts, not CI, so a failing one there isn't a CI failure
(`check.mjs` leaves them out). On a failure:

- **Lint, format, typecheck and other mechanical jobs:** fix them in step 6, after the
  autofixes (which need the reviewed head), in the same round of commits. Not before the
  review and video report back: the video films the working tree.
- **Tests and e2e:** read the log with `gh run view <run-id> --log-failed`.
  - If the failure involves this change, it is a real bug: show the user the excerpt and
    propose a fix.
  - If it is unrelated (a different area, a timeout, a known flaky spec), re-run the failed
    jobs once with `gh run rerun <run-id> --failed`. If it fails again, report it.
- **Deploys and previews:** report them with the log excerpt; it's usually infrastructure.
- **Advisory jobs** the config lists in `ignoreChecks` (or that aren't required and fail on
  the base too, such as a dependency audit when the PR doesn't change the lockfile): mention
  them in the report and move on.

## 6. Act on what comes back

Once the review **and** the video have reported back:

- **Autofix** (the review's `🤖⏸️ deferred` candidates, listed in its reply and in the
  receipt's "Deferred autofixes" block; `check.mjs` counts them): apply them without asking — they are
  small, determined fixes to this branch's own work, which this skill is already authorized
  to commit. Follow the **Autofix** section of `infi-code-review-next`'s
  `references/fix-plan.md`: one fix at a time, red test first for a defect (a red test that
  passes means the finding was wrong: restore the files and drop it), the fix's own
  verification, then the cheap checks once at the end, reverting any fix that breaks them.
  - Preconditions: `HEAD` is still the reviewed head, the working tree is clean, and the PR is
    this user's own. If one fails, skip autofix and list the candidates as proposals.
  - Commit the applied fixes as one commit (`fix: apply review autofixes (A, D)` or the
    project's style), listing the closed findings in the body. Then fix any mechanical CI
    failures (step 5) and go through "After any fix" below.
  - If a red test disproved a finding, there may be nothing to commit, but the receipt still
    counts it: re-run the review with `since:<reviewed sha>` so the verdict drops it.
- **Blocking findings** (⛔, ❌ in `check.mjs`) that autofix didn't close: show them to the
  user and ask whether to fix them. List the non-blocking findings briefly.
  - If the user decides to leave a blocking finding, that's their call. The review row stays
    ❌; note their decision in the final report.
- **Review decisions** (🟡 in `check.mjs`: `verdict=conditional`): nothing blocks, but the
  receipt's "Decide before merge" section lists questions (`Q1…`). Show each one as written —
  the question, when merging is fine, when to fix and the fix's size, the recommendation — and
  ask the user to fix or accept it.
  - Fixes go through "After any fix" below.
  - With the user's go-ahead, post their answers as one PR comment in their words
    (`Q1: fix` / `Q2: accept — <reason>`), then re-run the review with
    `since:<reviewed sha>` (no new commit needed). It reads the answers, records accepted
    decisions with the reason, and moves to ✅ once every question is answered.
- **After any fix:**
  1. Run the local gates (step 2), commit and push.
  2. Re-run the review with `since:<last reviewed sha>` (it verifies the fixes and checks only
     the new commits plus earlier findings and open decisions).
  3. Update the video if `check.mjs` says it's stale. The video skill reuses everything still
     valid; fixes that change no behaviour usually don't make it stale.
  4. CI restarts on its own.
- **Video gaps:** if the video agent couldn't show something, pass that on. QA needs to know
  what isn't covered.

## 7. Report and hand off

Run `check.mjs` once more and give the user:

- the table, with links to the PR, the receipt and the video;
- the autofixes applied (fix letters, findings closed, the commit) and any that were reverted;
- anything still ⏳ or ❌, and why, and any 🟡 review decisions left open;
- decisions they made along the way, such as accepted findings.

Then ask before each of these, separately:

- marking the PR ready (`gh pr ready <N>`);
- requesting reviewers;
- posting anywhere else (for example a chat channel).

## 8. After a round of pushes, once the PR is out of draft

Reviewers and QA work from the review, its `agent-review` status and the video, so they should
cover the code that's actually on the PR. Once the PR is out of draft, **offer to run this
skill again when a round of work is finished**, yours or a teammate's. Don't start it on your
own: a run posts on the PR and takes a while, and only the user knows when the round is done.

- When you finish a change and hand back, run `check.mjs --offer` (a few seconds, no gates)
  and end your reply with the line it prints, such as "PR #1273 is at 3f2a1b0, but the code
  review covers a10b7b4. Want me to refresh it (infi-prepare-pr)?". It prints nothing when the
  review and the video still cover the head; then there's nothing to offer.
- Offer once per round, at the end: not after every commit, and not while the user is still
  mid-task or has said no for this round.
- Run it when the user says yes, or straight away when they asked to prepare, ship or refresh
  the PR.

A run is quick, because only what's stale is redone:

- `check.mjs` says which rows the round made stale.
- **Review:** re-run with `since:<last receipt sha>`. It posts a receipt, label and status for
  the new head. A status belongs to one commit, so even a docs-only push leaves the head
  without one; if `agent-review` is a required check, say so in the report.
- **Video:** the `infi-pr-video` update (no new narration when the push changes no behaviour).
- CI restarts on its own.

While a PR is a draft, run it when asked, and offer it when the work is finished (steps 1–7).

## Ask first

Ask the user before any of these:

- force-pushing, rebasing, or merging the base in;
- committing files that aren't clearly part of this change;
- pushing to or commenting on a PR someone else opened;
- fixing review findings beyond the review's eligible autofixes;
- posting decision answers on the PR;
- marking the PR ready, requesting reviewers, or posting outside the PR.
