---
name: infi-code-review-next
description: >-
  Review a PR, branch, commit, or base ref with one reviewer for small, low-risk changes,
  a full team for broader or riskier ones, or a focused rerun after fixes. Traces who owns
  each changed rule, verifies findings with the strongest cheap evidence, sorts them by
  what to do about them (defects, verification gaps, code health, docs, questions), sizes
  every fix in lines of code with a ⭐ recommended option and a 🪂 fail-safe refusal for
  rare edge cases, and applies eligible small fixes to the working tree. Posts a receipt,
  an agent-review commit status and a verdict label (Blocked / Ready if… / Approved) that
  infi-prepare-pr reads. Use when the user asks for review-next, a sized fix plan or an
  autofix review, or when the project's review workflow invokes this skill.
---

# Code Review (next)

## Goal

Find real, actionable problems in changed code. Tell the author **what goes wrong, for whom,
how sure we are, and how big each fix is**, and quietly fix the small, obvious ones. Prefer
a short, high-signal report over exhaustive commentary. A clean review can be one sentence.

You are the **review orchestrator**: you pin the snapshot, pick the mode, fan out reviewers,
verify and synthesize their findings, plan the fixes, then apply the ones that qualify for
autofix. Reviewers find; you judge. Only you delegate, publish and edit files.

Nothing here is specific to one repository. The project supplies its surfaces, critical
flows, rules and commands through the context card you build from its instructions.

## Reference files — when to read each

All paths are relative to this skill's directory. Paste their contents into reviewer
prompts, never paths: reviewers start at the repo root, where skill-relative paths don't
resolve.

| File                      | Read it                                                                                         |
| ------------------------- | ----------------------------------------------------------------------------------------------- |
| `references/reviewers.md` | In every review, before dispatching (how to build the context card, lenses, routing).          |
| `references/fix-plan.md`  | At synthesis step 10 (fix sizing, ⭐ choice, 🪂 fail-safe fixes, autofix eligibility and steps). |
| `references/receipt.md`   | Before posting the PR receipt.                                                                  |

## Workflow

1. **Scope**: pin the snapshot (below).
2. **Start the cheap checks** in the background in this checkout: the project's lint,
   typecheck and unit-test commands (from its instructions or package manifest). They finish
   while you review and turn speculation into confidence-100 findings. Skip one only if it
   can't run here, and say why on the **Checks** line.
3. **Choose the mode**: lightweight, full, or rerun (below).
4. **Read** `references/reviewers.md`, build the context card, and **map the change** (below).
5. **Review**: dispatch reviewers.
6. **Synthesize**: dedupe, cluster, disprove, verify, compute P, plan fixes.
7. **Final Gate**, before anything is delivered, applied or posted.
8. **Autofix** the eligible fixes, unless the run is report-only or deferred (Scope step 8).
9. **Report** in the shape from [Report](#report).
10. **Publish the receipt** on the PR (`references/receipt.md`). Receipts are append-only,
    so never post one before the Final Gate has passed.

## Scope

1. If the user names a PR, branch, commit or `base:<ref>`, review that. Otherwise resolve the
   open PR on the current branch. `since:<sha>` is not a target: it names the reviewed head of
   an earlier receipt and asks for a **rerun** from there (see [modes](#choose-the-review-mode)).
   The PR, its base and the merge base still resolve as usual. For a PR, pin it once:
   ```bash
   gh pr view <n> --json number,state,baseRefName,baseRefOid,headRefOid,title,body,url,files
   ```
   Without a PR, diff the branch against the repository's default branch
   (`git symbolic-ref refs/remotes/origin/HEAD`, else `gh repo view --json defaultBranchRef`;
   `main` only when neither answers), or the requested refs; compare a commit with its
   parent. A stacked PR diffs against its own base. Resolve every ref to a full SHA once and
   record it.
2. Fetch missing objects without touching the checkout, then use the pinned objects for
   every diff and log. Never mix a live `gh pr diff` with local `HEAD`:
   ```bash
   git merge-base <base-sha> <head-sha>          # record as <merge-base-sha>
   git diff <merge-base-sha> <head-sha>          # the diff to review
   git diff --stat <merge-base-sha> <head-sha>   # file map, drives routing
   git log <merge-base-sha>..<head-sha> --oneline
   ```
3. **Review what would ship.** Checks and repros run on the PR head, not on the merge, so
   first make sure the base hasn't drifted far from it. Measure the drift and the overlap:

   ```bash
   git rev-list --count <merge-base-sha>..<base-sha>               # commits the head lacks
   git diff --stat <merge-base-sha> <base-sha> -- <PR's changed files>
   ```
   - **No overlap** (the base's new commits don't touch the PR's files or the code they
     call or rely on): review the head as usual, however many commits it is behind.
   - **Small overlap:** read those base changes, and judge the affected files from the clean
     result of `git merge-tree --write-tree <base-sha> <head-sha>`, not the head alone.
   - **Large overlap** (the base reworked behaviour the PR depends on, or a check or repro
     you'd rely on could come out differently after the merge): still review, but add a
     **Base drift** line to the report header and a ❓ question asking the author to merge
     the base before merge, and treat executed evidence on those paths as head-only.
   - **Conflicts:** report them; don't guess past them. If they block verification, the
     review is incomplete.

   Never update, rebase or merge the branch yourself.

4. **Review the latest commit, where you are.** Work in this checkout. If it is the PR's
   branch, has no uncommitted edits and is behind the pinned head, fast-forward it to exactly
   that commit (`git merge --ff-only <head-sha>`); if that changed the lockfile, run the
   project's frozen install before the checks. Under `infi-prepare-pr` the checkout is already
   at the pushed head and a dev server may be serving it for the video: never fast-forward or
   install there, and run only checks that don't write the dev server's build output.
   - If `HEAD` still isn't the pinned head, this checkout's files and checks aren't the PR's:
     read files with `git show <head-sha>:<path>`, use CI's results for the cheap checks on
     that SHA or mark them "not run", say so in the report, and post no receipt unless the
     user confirms.
   - Uncommitted edits at the pinned head are part of what you review: mark the report
     `dirty=yes` and deliver it locally only, because a receipt names a commit and
     `infi-prepare-pr` would read its verdict as covering that commit alone.
5. **Carry earlier reviews forward.** If the PR has a receipt with `skill=next` in its
   trailer posted by a repo collaborator (`author_association` OWNER, MEMBER or COLLABORATOR)
   or the PR's author — anyone can paste a trailer — read the newest one and every PR comment
   after it by the PR author or a repo collaborator. Bring its blocking findings, open decisions and accepted items into this
   run, whatever the mode or `base:`: keep their numbers, check each on the reviewed head
   (resolved, still open, or answered) and count the open ones in the verdict. Answers:
   `Q1: fix` stays open until the fix lands; `Q2: accept — <reason>` makes it `non_blocking`,
   tagged `accepted` with the reason and who accepted it.
6. Apart from that fast-forward and its install, do not switch branches, commit, push, open
   PRs, or file tickets. Until **Autofix**, leave the working tree and index exactly as found.
   Review tracked changes; mention untracked files only if they look relevant.
7. Infer intent from the request, PR title and body, commits, the linked ticket (whatever
   tracker the PR body or branch names, through its CLI if one is installed), plan docs and
   the diff. Don't infer a new platform, trust or concurrency guarantee from a hypothetical
   edge case. Record open intent as ❓ Questions rather than blocking on them.
8. **When Autofix runs:**
   - "Report only", "no fixes", "don't touch my files", a run started by CI, or a review of
     someone else's PR: skip Autofix and say so.
   - A run started by `infi-prepare-pr`: **defer** it. Mark each candidate
     `🤖⏸️ deferred (infi-prepare-pr)`, list it in full in your reply and in the receipt's
     **Deferred autofixes** block (fix letter, files, the ⭐ approach, the red test or check
     that verifies it), and count it in the trailer's `deferred`, so `infi-prepare-pr` can
     apply it once nothing else is reading the working tree, even in a later session.

## Choose the review mode

Reuse a completed review of the same PR, merge base and head, with no uncommitted edits,
when one exists and no answers to its decisions were posted after it.

- **Lightweight**: a small change with one clear purpose and limited impact. One fresh
  read-only reviewer gets the whole diff, affected callers, the context card and tests, and
  covers all four mandatory lenses. Run the focused check that exercises the change. A short
  diff that touches a card-critical flow, tenant or account scoping, auth or permissions,
  migrations, caching of shared data, or stored-data compatibility gets a full review.
- **Full**: the team below, for broad or higher-risk changes, or when asked. If a
  lightweight review uncovers wider impact, expand it.
- **Rerun**: after fixes are pushed, or after decisions were answered with no new commits;
  `since:<sha>` asks for one from that receipt's head. Requires a previous complete review with no uncommitted edits of the same PR and merge
  base whose head is an ancestor of the new head, with unchanged contracts and intent. Give
  one fresh reviewer the diff from the reviewed head to the new head, the prior findings,
  affected callers and relevant tests. Verify each claimed fix on the new head and check the
  whole delta for regressions and interactions with earlier changes. If the delta broadens
  scope or risk, or no baseline exists, review the whole PR in the right mode.

On a rerun keep prior finding numbers, fix letters and decision numbers, mark each finding
resolved, accepted or still open with evidence, and add new ones. In every mode the verdict
covers everything still outstanding, including what Scope step 5 carried forward.
Record the mode, merge base and, for a rerun, the previous head.

## Map the change before dispatching

Read the whole diff. Group edits by behaviour and compare them with the intent and the
project's rules: what should change, what must keep working, what is missing.

**Trace ownership.** For each affected rule or piece of state, find where it is decided,
what else can change it and who relies on it. The owner is a place, not a person: a function
or module, a config or database row, or another service. Overlapping owners that can diverge
are a finding; simplifying ownership is often the cause-level fix. Start from the assumption
whose failure would matter most and follow it beyond the diff to the code that decides the
outcome:

- Scoped data (tenant, account, organization, user): trace the scope through reads, writes
  and cache keys. Two scopes that usually coincide (an account and a workspace) are not the
  same scope.
- Shared code (a component, helper or schema): check every consumer the change reaches, and
  apply the rules of the surface users actually meet.
- Behaviour owned upstream (another service, a sibling repository, infrastructure): verify it
  in the owning code when the card names where it lives, at a named SHA. Update a local
  checkout only when it is clean and on the intended branch (`git pull --ff-only`); otherwise
  inspect the remote ref or use `gh`. Pass the verified SHA to reviewers. For deployment
  questions check the revision that environment actually runs.

For a large change, split the map into independent investigations by behaviour,
architectural boundary and risk, grouping questions that share evidence.

## Review team

Give every reviewer: the pinned SHAs and merge base, the checkout path (or, when the checkout
isn't at the pinned head, the instruction to read files with `git show <head-sha>:<path>`),
the diff, the intent, the file list, the context card verbatim, the
[Finding Contract](#finding-contract) through **Guarded hazards**, and one lens or one
investigation. The project-standards reviewer also gets the standards checklist verbatim.
Reviewers return findings only — no edits, no summaries — and say what they verified, with
what evidence, and what they left unchecked.

Use fresh read-only subagents, launched in one message so they run concurrently.

- **Full capacity** (default): one fresh reviewer per warranted lens, all in parallel, plus
  one per substantial independent investigation from the map.
- **Constrained mode** (a worker budget, or a diff so large each reviewer would need the
  whole tree): combine compatible lenses into explicit, disjoint groups and require a
  separate findings pass per lens. Cover every mandatory lens; combine optional ones rather
  than drop them. Each reviewer starts fresh and is used once.
- **Independent read**: for broad, high-consequence or explicitly deep reviews, add one
  reviewer who gets the diff and context but not your map or conclusions. It complements the
  lenses; it never replaces them.

Always cover **correctness**, **testing**, **maintainability** and **project-standards**; add
the routed lenses from `references/reviewers.md` when the diff warrants them. If subagents are
unavailable, run the lenses yourself and say so. Finish the review even after finding a
blocker: the author needs the whole list in one round.

## Categories — what the author does about a finding

Every finding belongs to exactly one category. The category, not the reviewer's lens,
decides ranking, gating and autofix: a security reviewer can file a 📝, a maintainability
reviewer can find a 🐛.

| Category                 | The question it answers                                                                                                                                       | Ranked by                               | Can gate merge                                      |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- | --------------------------------------------------- |
| 🐛 **Defects**           | Does it behave wrong now? Logic, security, scoping leaks, stale caches, performance regressions, migrations, contract breaks, accessibility failures          | P from the S×F matrix                   | Yes                                                 |
| 🧪 **Verification gaps** | Can we tell whether it's right? Missing or weak tests, checks that couldn't run, guarantees only a remote guard enforces                                      | P from the matrix (`guarded`: fixed P3) | Only on a card-critical flow or a cited rule        |
| 🧹 **Code health**       | Right but costly to change? Duplication, coupling, ignored established patterns, dead code, an F2/F3 edge case handled with far more code than a 🪂 refusal  | Payoff ÷ LoC, no P                      | Only when a cited project rule says so              |
| 📝 **Docs**              | Does the written record match the code? Stale comments, project instructions, READMEs, API docs, a PR description that misstates the diff                   | Stale > missing > PR description, no P  | Only when a cited project rule says so              |
| ❓ **Questions**         | Is this intended? Undeclared behaviour changes, intent the reviewer can't infer                                                                               | What hinges on the answer, no P         | `conditional` when one answer makes it a P0/P1 🐛   |

Borderline cases:

- Inconsistency that makes two paths behave differently (one handler validates, its sibling
  doesn't) is 🐛. Inconsistency that only costs effort later is 🧹 `mechanical`.
- Performance is 🐛 when the diff makes a real path measurably or provably slower. "Could be
  faster" is 🧹 `design`.
- Project standards is a tag, not a category: a broken "migrations must be generated" rule is
  🐛, a broken naming rule is 🧹, a missing ticket reference is 📝. Cite the rule either way.
- An undeclared behaviour change is ❓ until intent is known; if the PR simply forgot to say
  so, the follow-up is a 📝 fix.
- Deep restructuring and de-abstraction are a separate simplification pass. 🧹 reports only
  cost an ordinary near-term change will pay.

## Finding Contract

Each finding includes:

- `category`: 🐛 `defect`, 🧪 `gap`, 🧹 `health`, 📝 `docs`, ❓ `question`.
- `file:line`, exact (for the PR description: `PR description`).
- `title`: one short clause, the consequence in plain words, never a bare identifier.
- `why`: observable impact — who is affected, what goes wrong, and when.
- `invariant`: one clause naming the guarantee broken and its basis: project instructions, a
  test, public docs, a user decision, or an inference. An inference stays a ❓. This is the
  clustering key. Say when the cause is older than the diff and this change only adds an
  instance.
- `owner`: where the rule or state is decided, when ownership tracing found it relevant.
- `verified`: the strongest level actually executed ([levels](#verification-levels)).
- `confidence`: `50` plausible, not provable; `75` verified against surrounding code and
  likely to affect real usage; `100` mechanically certain from code, types, a failing check
  you ran, or an explicit repo rule. Confidence is judgment, `verified` is what ran: "👀, 100"
  is fine for a type error you can read; "🗄️, 50" means the finding isn't what you think.
- `fix`: approach, LoC estimate and alternatives (`references/fix-plan.md`), including the 🪂
  option for F2/F3 edge cases. Every finding except a pure ❓ has one.
- `merge_gate`: `blocks`, `conditional` or `non_blocking`, set by [Merge gates](#merge-gates).
- `decision`: for every `conditional` finding, the question the author answers
  ([Merge gates](#merge-gates)).

Per category: 🐛/🧪 add `severity`, `frequency`, `priority`, `blast_radius`. 🧹 adds `kind`
(`mechanical` | `design`) and `payoff` (`high`: removes coordination every ordinary change
here needs; `medium`: removes a trap some changes hit; `low`: local readability). 📝 adds
`kind` (`stale` | `missing` | `pr-description`). ❓ adds `hinges_on`.

### Severity, frequency, priority (🐛 and 🧪)

- `severity` (S) — how bad **one hit** is:
  - `S0` irreversible data loss or corruption, exploitable vulnerability, the public surface
    down, cross-tenant exposure when the project isolates tenants, or a critical flow the
    context card names broken.
  - `S1` user-facing bug, contract break, serious operational risk.
  - `S2` meaningful edge case, performance issue, missing coverage.
  - `S3` low-risk polish.
- `frequency` (F) — how often realistic usage crosses the path. Name what must be true for
  it to run. When a 🗄️ read-only query can count the trigger (tenants with the flag on, rows
  with the null), use the count and cite it.
  - `F0` every use: normal use of the feature hits it.
  - `F1` common: typical workflows hit it regularly; a shared component or most accounts'
    configuration.
  - `F2` occasional: specific but realistic conditions; one account's configuration, an
    error branch that does fire in production.
  - `F3` rare: unusual timing, a narrow race, exotic state, a hand-crafted URL.
- `priority` (P) — from the matrix, never by feel:

  |        | F0  | F1  | F2  | F3  |
  | ------ | --- | --- | --- | --- |
  | **S0** | P0  | P0  | P0  | P0  |
  | **S1** | P0  | P1  | P1  | P2  |
  | **S2** | P1  | P2  | P2  | P3  |
  | **S3** | P2  | P3  | P3  | P3  |

  The S0 row never discounts: a tenant leak behind a contrived URL is still P0. `S1/F0`
  promotes. S and F are independent — "only one account's config" is an F argument, "this
  flow is card-critical" is an S argument. **Never bend one to reach a nicer P.**

  **P leads, S/F explains.** Tables, verdict and receipt carry the bare P; every detail
  bullet opens with `S<n>/F<n> → P<n>`, because a rare leak gets a guard and a constant
  render-path bug gets a hotfix.

- `blast_radius`: `end-users`, `critical-flow`, `tenant`, `single-tenant`, `operators`,
  `ops-only`, `developer-only`, or `unknown`. The card may name a tighter one.

Calibration:

- **Who is hurt moves S, not F.** A crash on the public surface is worse than the same crash
  on an operator-only one. Apply the card's escalations and write the move
  (`S1 → S0 (card: <flow>)`).
- **Cross-tenant reads or mutations are `S0`** when the card says the project isolates
  tenants, however contrived the trigger; put the contrivance in F.
- **A shared surface raises F, not S.**
- **Missing coverage** is usually `S2` with F from the untested path; a card-critical flow
  with no test may be `S1`.

### Merge gates

The gate says what the author has to do, not how big the fix is (the Size line says that):

- `blocks` — the review is sure merging as-is is wrong, or a wrong guess would be: any P0;
  a ❓ whose unwanted answer would be a P0; a P1 confirmed by executed evidence
  (🔧 🔬 🎭 🗄️) or at confidence 100; a broken hard project rule (a CI gate it will fail, a
  rule the instructions call mandatory).
- `conditional` — merging may be fine, but that depends on something only the author or team
  can settle:
  - intent: a ❓ whose unwanted answer would make it a P1 🐛;
  - accepted risk: a P1 the cheapest executable check couldn't settle (say what you ran),
    or a P2 on a card-critical flow. Try that check before calling a P1 conditional:
    verifying less must never make the verdict greener;
  - evidence the review can't gather (production-only behaviour, real customer data);
  - a rollout or runbook step someone has to commit to;
  - a product decision, such as a 🪂 refusal versus full handling.
- `non_blocking` — everything else, including 🧹 and 📝 unless a cited rule says otherwise.

Every `conditional` finding carries a **decision**, written so the author can answer it
without opening the code:

> **Q1** (#3) — Do users need to switch currency mid-checkout? **Merge if:** they don't.
> **Fix if:** they do → C (XS, ~5 LoC). **Recommended:** fix — it's small, and only
> production shows the failure.

Number decisions `Q1…`, stable across reruns. A finding with no honest "merge if" is
`blocks`; one with no realistic "fix if" is `non_blocking`.

### Verification levels

Record the strongest level **actually executed**. A test written but not run, or a repro not
executed, is 👀.

|     | Level         | Meaning                                                                                              |
| --- | ------------- | ---------------------------------------------------------------------------------------------------- |
| 🗄️  | **Real data** | Reproduced against real state: the local database, or a remote one the user authorised. Name the query |
| 🎭  | **E2E**       | Reproduced through the running app (local or a preview deploy) or the project's e2e suite            |
| 🔬  | **Test run**  | A red unit or integration test written and observed failing                                          |
| 🔧  | **Tool**      | A typecheck, lint, build, test or other cheap-check failure shows it                                 |
| 👀  | **Code only** | Established by reading the code and its callers                                                      |

Spend executed verification where it matters. For each candidate P0/P1 🐛, try the cheapest
level that would settle it — 🔧, then 🔬, then 🎭 or 🗄️ when it depends on real state — and
stop at the first that proves or disproves it. A red test that passes kills or downgrades the
finding. Everything else stays 👀 unless a cheap check already covers it: don't start the app
or query a database for P2/P3, 🧹 or 📝. Read-only reviewers report 👀 and propose the red
test; you upgrade the level when you run it. Matching CI results on the pinned head count as
🔧 when you cite the run.

### Real-data rules

- **Local, read-only, by default.** The local database the card names may be queried with
  reads only (`SELECT`, read endpoints, read-only connections). Anything that writes goes
  through the project's test database or fixtures, never the developer's working data.
- **Remote needs explicit permission.** Query a preview, staging or production database only
  when the user named it for this review, or after you ask and they approve. Ask only for a
  candidate P0/P1 that local data can't settle, and say what you'd run. Approval covers this
  review only.
- **Remote is strictly read-only**: no writes, migrations, cache flushes, job triggers or
  side-effecting requests. Keep queries narrow (`LIMIT`, counts, aggregates) and never copy
  personal or customer data into the report or receipt — counts and shapes only.
- If no local database is reachable, say once in the header that real-data verification was
  unavailable.

### Suppress

- Style a formatter or linter already owns. Never report formatting.
- Generic "consider" advice without a concrete failure mode or change cost.
- Pre-existing issues the diff doesn't make worse.
- Findings made impossible by _local_ structure: types, the immediate caller, an adjacent
  guard, a test that pins the behaviour.
- Personal preference not backed by project instructions or user impact.
- Generic test requests ("add more tests") without a named untested behaviour.
- Edge cases the user already deferred or scoped out (this session, the PR description, a
  decision record). If one can still crash, corrupt or leak, file it once with the 🪂 fix as
  ⭐ and cite the deferral.

### Guarded hazards — report only the ones worth a small fix

When the counterexample check shows a failure is real in the code but prevented only by a
_remote_ precondition — an entry-point gate, middleware, a wrapper every current caller
happens to use — don't file it as a live defect, and don't hand the author reading material
either. Decide:

- **Keep** it when its severity with the guard gone (`S-if-unguarded`) is S0 or S1 **and** the
  guard is fragile: enforced in one place, by convention, or pinned by no test. File it as 🧪
  with fixed `P3`, `non_blocking`, tagged `guarded`. Its fix is the cheapest local
  enforcement — a 🪂 fail-closed assertion at the vulnerable site, or a test that pins the
  guard — usually XS. A finding the reviewer itself calls "not live today" belongs here, not
  under 🐛. Name the guard (`file:line`), `S-if-unguarded`, and the change that would remove
  it (a new route, caller, or refactor).
- **Drop** the rest and report only the count ("3 guarded hazards dropped: robust guards").
  The S0 row's no-discount rule doesn't apply here; unreachable code is not a live risk.

## Synthesis

1. Deduplicate and assign each finding its category.
2. **Cluster by invariant.** Findings that break the same guarantee are one cluster: one lead
   finding with every symptom site. Then hunt the cluster's _missing_ symptoms: other callers
   of the same helper, the other surface on the card, the error branch, the manual variant of
   an automatic path. A cluster reported with only the symptoms someone happened to find is
   how fixed bugs come back.
3. **Try to disprove each finding.** Compare before and after under the same reachable
   conditions. Find the strongest alternative explanation and the nearby path, guard, caller,
   wrapper, test or config that would make it false, and inspect it. Search tests by
   behaviour, including unchanged ones, and read what they assert. A _local_ counterexample
   kills the finding; a _remote_ guard sends it to **Guarded hazards**.
4. **Challenge what matters.** Give consequential or disputed 🐛 findings (P0/P1, or any
   `blocks`) to a fresh subagent asked to refute them, unless the independent read already
   tested them. Resolve disagreements with evidence. Without delegation, argue the opposing
   case yourself and disclose that.
5. Verify each survivor yourself and run the executed verification the levels call for.
6. For every P0 and confidence-100 P1, include proof: an executed `red_test` or `repro` with
   its level (a test, a request against the running app, a query, a trace) — or
   `reason_unprovable`. A proposed test is labelled proposed.
7. Drop findings below confidence 75, except important P0/P1 risks surfaced with stated
   uncertainty, or turn them into ❓ when the doubt is about intent.
8. Keep only issues introduced or worsened by this diff; list a pre-existing one only when
   the diff adds an instance, and say so.
9. Recalibrate S, F and gate after clustering — a cluster takes its pair from one symptom's
   complete measurement, its worst — and **recompute P from the matrix**.
10. Read `references/fix-plan.md` and build the **Fix plan**: sizes, the ⭐, required 🪂
    options, autofix candidates.
11. Rank inside each category: 🐛/🧪 by P, then confidence, then path; 🧹 by payoff, then
    smaller LoC; 📝 stale → missing → PR description; ❓ P0/P1-relevant first.

If material uncertainty remains (a conflict, an unavailable owning repo, a check that can't
run on a critical path), mark the review **incomplete** and name the evidence needed.

## Report

Lead with the verdict and size, then findings by category. Omit empty categories and empty
P subsections. With no findings, say so in one line and mention real residual gaps.

```markdown
## Review Results

**Scope:** PR #1234 `<merge-base>..<head>` · full mode
**Intent:** <what the change does> (<ticket>)
**Surface:** <surfaces from the context card>
**Reviewers:** correctness, testing, maintainability, project-standards, multi-tenancy
**Checks:** lint ✅ · typecheck ✅ · test ✅ (or "not run: <why>")
**Real data:** local DB (read-only) | not available | <remote env, authorised by user>
**Uncommitted:** yes (only when uncommitted edits were reviewed)
**Base drift:** 14 commits behind `main` · overlap in 2 files (only when the overlap is large)

> **Verdict:** ⛔ Blocked — reviewed `<short-sha>`
> **Size:** blocking 1 fix · ~40 LoC (+30 test) · 2 decisions · all fixes 5 · ~90 LoC (+60 test)
> **Autofix:** 🤖 1 applied (D) · 1 reverted (C: red test passed) — uncommitted
> **After autofix:** #7 closed locally · remaining blocking: A (#1, #2)

### 🧭 Decide before merge

- **Q1** (#3) — Is it acceptable to ship cross-tenant export without a test? **Merge if:**
  you'll add it in a follow-up this sprint. **Fix if:** not → B (XS, 0 + ~30 test).
  **Recommended:** fix — it's the only guard on a tenant path.
- **Q2** (#6) — Should search now sort by updated date instead of created date? **Merge if:**
  yes, and add it to the PR description (F). **Fix if:** no → restore the old order (XS,
  ~3 LoC); otherwise every saved search reorders. **Recommended:** confirm intent.

### 🐛 Defects

#### 🔥 P0 — Critical

| #   | File                  | Issue                              | Gate   | Verified    | Fix |
| --- | --------------------- | ---------------------------------- | ------ | ----------- | --- |
| 1   | `orders/search.ts:42` | Search shows other tenants' orders | blocks | 🗄️ local DB | A   |
| 2   | `orders/export.ts:88` | CSV export includes other tenants  | blocks | 👀 code     | A   |

- **#1** — `S0/F1 → P0`. **Impact:** any user searching orders sees other tenants' orders.
  **Invariant:** every read is scoped to the request's tenant; also #2. **Owner:**
  `lib/records.ts:30`. **Checked:** the middleware resolves the tenant but the query helper
  ignores it. **Proof:** 🗄️ two tenants, one query. **Confidence:** 100.

### 🧪 Verification gaps

| #   | File                  | Gap                                    | P   | Gate         | Fix |
| --- | --------------------- | -------------------------------------- | --- | ------------ | --- |
| 3   | `orders/export.ts`    | Export scoping has no test             | P1  | Q1           | B   |
| 4   | `lib/records.ts:88`   | Unscoped fallback relies on middleware | P3  | non_blocking | E   |

- **#4** — `guarded` by `middleware.ts:31` · **S-if-unguarded:** S0 · **Removed by:** a new
  route that skips the middleware.

### 🧹 Code health

| #   | File                | Future cost                           | Kind       | Payoff | Fix |
| --- | ------------------- | ------------------------------------- | ---------- | ------ | --- |
| 5   | `orders/*.ts:10-60` | Scoping must be changed in 3 handlers | mechanical | high   | A   |

### 📝 Docs

| #   | Where            | Issue                                | Kind           | Fix    |
| --- | ---------------- | ------------------------------------ | -------------- | ------ |
| 7   | `docs/orders.md` | Says export ignores archived orders  | stale          | D 🤖✅ |
| 8   | PR description   | Doesn't mention the new default sort | pr-description | F      |

### 🛠️ Fix plan

| Fix | Closes   | Approach                                                          | Size | LoC            | Verify with           | Auto         |
| --- | -------- | ----------------------------------------------------------------- | ---- | -------------- | --------------------- | ------------ |
| A   | #1 #2 #5 | ⭐ Scope queries in the repository layer — 3 sites share the leak | M    | ~40 + ~30 test | 🔬 `search.test.ts`   | —            |
|     |          | ↳ Patch the two call sites                                        | XS   | ~6             |                       |              |
| D   | #7       | Correct archived-order behaviour in docs                          | XS   | ~3             | 👀                    | 🤖✅ applied |
| F   | #8       | Proposed PR description paragraph (below)                         | XS   | —              | —                     | proposal     |
| G   | #10      | ⭐ 🪂 Refuse exports over 50k rows with "narrow the date range", before the query runs — residual `S3/F3 → P3`; gives up single-file exports of huge ranges | XS | ~8 + ~15 test | 🔬 `export.test.ts` | proposal |
|     |          | ↳ Stream the CSV in chunks                                        | M    | ~120 + ~40 test |                      |              |

**Fix order:** A → B → E → G → F (D applied)
```

Rules:

- Section order is fixed: 🧭 → 🐛 → 🧪 → 🧹 → 📝 → ❓ → 🛠️. 🧭 lists every decision; a
  conditional finding shows its `Q<n>` in its table's Gate column, and a conditional ❓
  appears only under 🧭. Inside 🐛 group by `#### 🔥 P0 — Critical`, `#### 🔴 P1 — High`,
  `#### 🟠 P2 — Moderate`, `#### 🔵 P3 — Low`. 🧪 carries a P column instead. 🧹, 📝 and ❓
  carry no P.
- 🧹 shows at most five rows; the rest go in one closing bullet
  (`+N lower-payoff items: file:line — clause, …`).
- Finding numbers are stable and shared across categories; fix letters are stable too.
- An Issue / Gap / Future cost cell is one plain clause of about eight words whose subject is
  not a bare identifier. "Past the cap, the wrong items survive", not "`normalizeIds` sorts
  before slicing".
- Detail bullets are required for every 🐛, 🧪 at P0–P2, and `guarded` gaps: the triple first
  (🐛/🧪), then **Impact**, **Invariant**, **Owner**, **Checked**, **Proof**, **Confidence** when
  relevant. 🧹 and 📝 rows get a bullet only when the cell can't carry the point.
- The Fix column shows the letter plus its autofix state (`🤖✅`, `🤖↩️`, `🤖⏭️`, `🤖⏸️`). The
  Fix plan's Auto column says `🤖✅ applied`, `🤖↩️ reverted (<reason>)`,
  `🤖⏭️ skipped (<reason>)`, `🤖⏸️ deferred (infi-prepare-pr)`, `proposal`, or `—`.
- For a PR description fix, include the proposed text after the fix plan; never edit the
  description.
- No time estimates anywhere — LoC is the only size.
- Verdict, judged on the reviewed snapshot (applied fixes never change it; a finding that
  autofix disproves drops out of it):
  - `⛔ Blocked` — at least one `blocks` finding, whatever its fix size.
  - `🟡 Ready if…` — nothing blocks, and at least one decision is open. Merging is fine once
    each decision is fixed or accepted.
  - `✅ Approved` — nothing blocks and no decision is open; the rest is optional. When
    decisions were accepted, the verdict line says so: `✅ Approved · 2 accepted`.
  - `⚠️ Incomplete` — material uncertainty remains; deliver locally, post no receipt.

## Publish the receipt

Every PR must carry at least one documented review before it merges. When the reviewed diff
belongs to an open PR and the review is complete, read `references/receipt.md` and post one
receipt, the `agent-review` status and the verdict label. Skip it for reviews that include
uncommitted changes, reviews whose checkout wasn't at the pinned head (unless the user
confirms), and local, dry-run, comparison or incomplete reviews; ask first on someone else's
PR. Without a PR yet, post it once the PR exists. Receipts are append-only: a new comment per
run.

Before posting, re-read the PR's base and head. If they moved, say the review covers an
earlier range and keep the original reviewed SHA, or refresh the review first.

## Final Gate

Before delivering, applying or posting, re-check:

- Every finding is actionable, introduced or worsened by the diff, accurately cited, in the
  right category, and not duplicate, speculative or lint-only.
- No check result, verification level or autofix outcome was assumed rather than observed,
  and no reviewer is listed that didn't run.
- The checkout still holds what you reviewed (same `HEAD` and uncommitted edits); if it
  changed during the review, redo the affected inspection.

Priority arithmetic (🐛 and 🧪): every finding has an explicit S and F, each justified by
something in the code or data and visible in its detail bullet; P equals the matrix result (if
it "feels wrong", fix the measurement, never P); no S was softened and no F inflated; `guarded`
gaps are P3 and non-blocking, and nothing unreachable is filed as a live defect.

Severity: for every 🐛, ask whether another tenant, user or outsider could read or change
data they shouldn't. If yes, S is S0 however unlikely the trigger; the trigger goes in F.

Gates and decisions: every `blocks` finding meets a `blocks` rule; every `conditional` one has
a decision with an honest "merge if", a "fix if" with a fix letter and size, and a
recommendation; the verdict matches what remains.

Fix plan: the checks at the end of `references/fix-plan.md` pass.

Readability: read each Issue cell as someone who knows what the change is for and has never
opened the file. The header's **Size** line answers "how much work is left?" on its own.

## Gotchas

- **Diffing against the wrong base.** Use the PR's base; a stacked PR diffs against its own.
- **Trusting a reviewer's P.** A P without S/F behind it is a guess; re-derive it.
- **Filing a remotely-guarded failure as P0, or listing every guard.** Keep only fragile
  guards in front of S0/S1, as `guarded` P3 gaps; count the rest.
- **Two scopes that usually coincide.** Scoping by one (an account) can still leak across the
  other (a workspace).
- **Autofix on a run you weren't asked to fix.** Skip it under CI or on someone else's PR;
  defer it under `infi-prepare-pr`.
- **Tying the receipt to a branch name.** `Reviewed commit` is a full SHA, always.
