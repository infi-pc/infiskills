---
name: infi-code-review-next
description: >-
  Review a PR, branch, or base ref with one reviewer for small, low-risk changes,
  a full team for broader or higher-risk changes, or a focused rerun after fixes.
  Verify findings, size fixes in lines of code — offering a 🪂 fail-safe refusal
  when handling a rare edge case would cost more than it is worth — and apply
  eligible small fixes to the working tree. Use when the user asks for review-next, a sized fix plan
  or an autofix review, or when the project's review workflow invokes this skill.
---

# Code Review (next)

## Goal

Find real, actionable problems in changed code, tell the user **how sure we are** and
**how big each fix is**, and quietly fix the small, obvious ones. Prefer a short,
high-signal report over exhaustive commentary. You are the **review orchestrator**: you
scope the diff, select reviewers, verify and synthesize their findings,
plan the fixes, then apply the ones that qualify for autofix. Reviewers find; you judge.

## Scope

1. If the user names a PR, branch, or `base:<ref>`, review that diff. Otherwise resolve the
   open pull request on the current branch. For a PR, record its number and full base/head
   SHAs before reviewing (pass the explicit PR selector when one was supplied):
   ```bash
   gh pr view --json number,state,baseRefName,baseRefOid,headRefOid,title,body,url
   ```
   Require `state=OPEN` for the default PR target. If the branch has no open PR, discover
   the repository default with
   `git symbolic-ref refs/remotes/origin/HEAD` or `gh repo view --json defaultBranchRef`,
   and pin that base and the local `HEAD`. Record that assumption. Use `main` only when no
   default can be discovered. Explicit branch/base targets also resolve to full SHAs once.
2. Fetch missing commit objects from the appropriate remotes without changing the checkout,
   and verify they match the recorded SHAs. Use those pinned objects for every diff and log:
   ```bash
   git merge-base <base-sha> <review-head-sha>  # record as <merge-base-sha>
   git diff <merge-base-sha> <review-head-sha>
   git diff --stat <merge-base-sha> <review-head-sha>
   git log <merge-base-sha>..<review-head-sha> --oneline
   ```
   Do not mix a live `gh pr diff` with local `HEAD`: either can differ from the pinned PR.
3. Compare `git rev-parse HEAD` and `git status --short` with the selected target. Source
   inspection and checks must use the same snapshot as the diff. A clean checkout at the
   pinned head can be used directly. Otherwise create a temporary detached worktree at
   `<review-head-sha>` and give every reviewer that path. Never inspect or run checks in a
   divergent checkout and attribute the results to the PR. If the pinned source cannot be
   obtained, report the review as incomplete; checks that cannot run there are "not run."
4. For automatic reviews of a push and reruns after fixes, review only the pinned commit.
   Use the clean detached worktree from step 3 if local edits exist. For other reviews, include tracked
   uncommitted changes only when the original checkout's `HEAD` equals
   the pinned review head. Capture them with `git diff --binary HEAD` (staged and unstaged
   together), record the patch's SHA-256, and apply it in the temporary worktree with
   `git apply --index <patch-file>` so newly added files enter its diff too. For this
   snapshot, generate the diff and file map with `git diff <merge-base-sha>` and
   `git diff --stat <merge-base-sha>` **in that worktree**; inspect and check it there too.
   Mark the report and receipt `dirty=yes` and include the patch digest. If local `HEAD`
   differs, review the pinned target and state that local commits and uncommitted changes
   were excluded; do not transplant a patch based on another revision.
5. Do not switch the original checkout's branch, commit, push, open PRs, or file tickets.
   Until the **Autofix** step, leave its working tree and index exactly as found. Autofix
   is the only step that edits the original checkout, and only under its preconditions.
   Review tracked changes by default; mention untracked files only if they appear relevant.
6. Infer intent from the request, PR title/body, recent commits, plan docs, and the diff.
   Do not infer a new platform, trust, or concurrency guarantee from a hypothetical edge
   case. Do not block on questions unless scope is impossible to infer — record them as
   ❓ Questions instead.
7. If the user says "report only", "no fixes", or "don't touch my files", skip Autofix and
   say so in the report.

## Choose the review mode

Follow the project's instructions for when to start a review. For an automatic run,
reuse a completed clean review for the same PR, merge base and head if one exists.
Start a new review while CI runs. Local autofixes become eligible for a rerun once the
caller pushes them under its existing authorization.

- **Lightweight.** Use for a small change with one clear purpose and limited impact.
  Assign one fresh read-only reviewer the entire diff, affected callers, applicable
  project rules, and tests. Run the focused check that exercises the change. A short
  diff that changes billing, permissions, stored data compatibility, or another
  high-risk behavior gets a full review.
- **Full.** Use the team below for broad or higher-risk changes, or when the user asks
  for a full review. If a lightweight review uncovers wider impact, expand it.
- **Rerun.** After review fixes are pushed, use the previous review's findings and
  pinned head. Check that it covered the same PR and merge base, was completed on a
  clean snapshot, and that its head is an ancestor of the new head. If there is no
  such baseline, review the entire current PR using lightweight or full mode.
  Otherwise give one fresh reviewer the complete diff from the reviewed head to the
  new head, the prior findings, affected callers, and relevant tests. Verify each
  claimed fix on the new head and check the whole delta for regressions. If the delta
  broadens the scope or risk, review the entire PR in full mode.

On every rerun, keep prior finding IDs, mark findings resolved or still open with the
evidence, and add any new findings. The new verdict includes all outstanding findings.
Record the mode and merge-base SHA in the report and PR receipt. For a rerun also
record the previous head SHA so the reviewed range can be reconstructed.

## Context card reviewers need

Build this card before dispatching anyone, from the repo rather than from this skill.
Give every reviewer the same card, verbatim — findings are wrong without it.

Read project instructions from the selected review snapshot (`CLAUDE.md`, `AGENTS.md`,
`CONTRIBUTING.md`, `.cursorrules`, and docs the change points at) and the CI or package
manifest. For lightweight and rerun modes, include just the context and checks relevant
to the selected scope. For a full review, the card has seven parts:

- **Surfaces and blast radius.** Name each user-facing surface and who is hurt when it
  breaks. The same crash is more severe on a public surface than on an operator-only one.
  Who is hurt moves severity. How often the path runs is a separate measurement.
- **Invariants always in force.** Guarantees the project documents: tenant scoping, auth
  boundaries, cache rules, "a save is visible on the next read." Quote the source. Do not
  invent one the docs do not state.
- **Severity escalations.** Flows the project treats as critical (checkout, payments,
  publishing, anything it says is revenue-bearing or irreversible). Escalating one of
  these is an S move. Write it as `S1 → S0 (card: <flow>)`.
- **Path-to-lens routing.** Start from the default table below. Add a row when the project
  docs name a path that needs its own lens.
- **Standards checklist.** Rules you can cite: type discipline, layering, migrations, i18n,
  test commands, docs that must stay in sync, PR conventions. If the instructions name
  none, the card says so.
- **Cheap checks.** The project's lint, typecheck, and unit-test commands. Run them during
  the review. Record the exact command and result. A check you did not run is "not run."
- **Verification environments.** How to reach real data and run the app: the local
  database and how to query it read-only, the command that starts the app locally, the
  e2e test command and its fixtures. Record which ones are actually available. Remote
  databases (staging, production) are listed only when the user named them for this
  review — see **Real-data rules**.

Carry the pinned base/head SHAs, merge-base SHA, review worktree path, and any included
patch digest into every reviewer prompt. `dirty` describes the reviewed snapshot, not
unrelated edits left in the original checkout. This skill does not ship another project's
surfaces, invariants, or ticket prefix.

## Full review team

Use a fresh read-only subagent per focus. Launch them in a single message so they run
concurrently. Give each: the diff, the intent, the changed-file list, the context card
above, the Finding Contract below, and one focus. They return findings only — no
summaries, no edits. Each finding carries a category, a proposed fix with a LoC estimate
(plus the 🪂 fail-safe alternative for rare edge cases — see **Fix plan**), and the
verification level the reviewer actually reached. 🐛 and 🧪 findings lead with
their **P**, backed by the S, the F, and the invariant. P must be the matrix result for the
S/F pair they named — a reviewer that hands you a P with no S/F behind it has guessed, so
re-derive it yourself before it reaches the report.

First settle the fan-out size. **Full capacity** means one fresh subagent per warranted
focus, all in parallel — the default. **Constrained mode** (a handed worker budget, or a
diff so large that per-focus reviewers would each need the whole tree) combines compatible
lenses into fewer reviewers: assign each an explicit, disjoint lens group and require a
separate findings pass per lens in that group. Cover every mandatory lens; combine
warranted optional lenses the same way rather than dropping them. Each reviewer starts
fresh and is used once — never resume a finished reviewer for a second lens.

Always cover these focuses:

- **correctness** — logic bugs, edge cases, state, error handling, intent mismatch,
  behaviour changes the PR description does not mention.
- **testing** — missing or weak tests for changed behaviour, and guarantees that nothing
  enforces locally. Use the test layers the context card names. A missing test is a
  verification gap. It is a defect only when the code shows one.
- **maintainability** — show the cost of an ordinary future change: which callers must
  coordinate, which representations must agree, or which check gets duplicated. Also flag
  new code that ignores an established pattern, and docs the change made wrong. File
  length is a search hint, not a defect.
- **project-standards** — the checklist on the context card, plus whether the PR
  description matches the diff.

Add focused reviewers only when the diff warrants them. The context card may add rows.
Otherwise route by changed paths:

| Changed paths | Add reviewer |
| --- | --- |
| Tenant, account, or organization scoping on reads, writes, or cache keys | **multi-tenancy** — only when the card says the project isolates tenants. Cross-tenant leakage, cache-key isolation |
| Auth, session, permission checks, request handlers, user input, secrets | **security** — authn/authz, validation at the boundary, secret exposure, injection |
| Queries inside loops, caching, hot paths, work added to a request | **performance** — N+1, unbatched queries, cache misuse, repeated work |
| Exported types, request and response schemas, public routes, event payloads | **api-contract** — breaking shape changes, unversioned edits, coupled clients |
| Retries, timeouts, background jobs, upstream calls, partial failure | **reliability** — idempotency, failure when a dependency is down, observability |
| Migrations, schema changes, backfills | **data-migration** — destructive or blocking changes, missing backfill, compatibility with the deployed app |
| UI components, styles, client state | **frontend** — accessibility, responsiveness, state that races the user |
| Locale catalogs, translation calls, new user-facing strings | **i18n** — only when the project ships translations. Empty or hardcoded strings the project gates on |
| Large or high-risk change | **adversarial** — try to break the feature as each actor the card names |

If subagents are unavailable, run the same focuses yourself.

## Categories — what the user does about a finding

Every finding belongs to exactly one category. The category decides how it is ranked,
whether it can gate the merge, and whether it can be autofixed. Reviewer focus does not
decide the category: a security reviewer can file a 📝 doc issue, and a maintainability
reviewer can find a 🐛 defect.

| Category | The question it answers | Ranked by | Can gate merge |
| --- | --- | --- | --- |
| 🐛 **Defects** | Does it behave wrong now? Correctness, security holes, performance regressions, reliability, data and migration damage, contract breaks, accessibility failures, inconsistency that changes behaviour | P from the S×F matrix | Yes |
| 🧪 **Verification gaps** | Can we tell whether it is right? Missing or weak tests, checks that could not run, guarantees only a remote guard enforces | P from the S×F matrix (hazards: fixed P3) | Only on a card-critical flow or a project rule |
| 🧹 **Code health** | Is it right but costly to change? Duplication, coupling, inconsistency with established patterns, naming, dead code, optimisation without a regression, rare edge cases handled with far more code than a 🪂 refusal would take | Payoff ÷ LoC, no P | Only when a cited project rule says so (`conditional`) |
| 📝 **Docs** | Does the written record match the code? Stale or missing code comments, README, `CLAUDE.md`/`AGENTS.md`, API docs, and a PR description that misstates the diff | Stale > missing > PR description, no P | Only when a cited project rule says so (`conditional`) |
| ❓ **Questions** | Is this intended? Behaviour changes the PR does not mention, intent the reviewer cannot infer | What hinges on the answer, no P | `conditional` when one answer would make it a P0/P1 defect |

Placement rules for the borderline cases:

- **Inconsistency** that makes two paths behave differently (one handler validates, its
  sibling does not) is a 🐛 defect. Inconsistency that only costs effort later is 🧹,
  kind `mechanical`.
- **Performance** is a 🐛 defect when the diff makes something measurably or provably
  slower on a real path. "This could be faster" without a regression is 🧹, kind `design`.
- **Project standards** is a tag, not a category. A broken "migrations must be reversible"
  rule is a 🐛 defect; a broken naming rule is 🧹. Cite the rule in either case.
- **Undeclared behaviour change** is ❓ until intent is known. If the PR description
  simply forgot to mention an intended change, the follow-up is a 📝 fix.

## Finding Contract

Each finding includes:

- `category` — 🐛 `defect`, 🧪 `gap`, 🧹 `health`, 📝 `docs`, or ❓ `question`.
- `file:line` — exact location (for PR description issues: `PR description`).
- `title` — one short clause: the consequence in plain words. Its subject is not a bare
  identifier.
- `why` — observable impact, not just code style.
- `invariant` — one clause naming the guarantee the code breaks, and its basis: a user
  decision, public docs, a test, or an inference. An inference stays a ❓ question. This
  is the clustering key — symptoms share an invariant, not necessarily a file. Say when
  the cause is older than the diff and this change only adds another instance.
- `verified` — the strongest evidence actually observed (see **Verification levels**).
- `confidence` — `50` plausible but not fully provable; `75` verified against surrounding
  code and likely to affect real usage; `100` mechanically certain from code, tests,
  types, a failing check you ran, or an explicit repo rule. Confidence is your judgment;
  `verified` is what you executed. "👀 code only, 100" is fine for a type error you can
  read; "🗄️ real data, 50" is not — executed evidence that leaves doubt means the finding
  is not what you think.
- `fix` — a proposed fix (see **Fix plan**): approach, LoC estimate, and alternatives
  when they exist — including the 🪂 fail-safe option for F2/F3 edge cases. Every finding
  except a pure ❓ question has one.
- `merge_gate`: `blocks` (must fix before merge), `conditional` (merge only with explicit
  acceptance, mitigation, or follow-up), `non_blocking`.

Category-specific fields:

- 🐛 and 🧪: `severity` (S), `frequency` (F), `priority` (P), `blast_radius`.
- 🧹: `kind` (`mechanical` — safe, could be automated; `design` — needs judgment) and
  `payoff` (`high` — removes coordination every ordinary change in this area needs;
  `medium` — removes a trap some changes will hit; `low` — local readability).
- 📝: `kind` (`stale` — now wrong; `missing` — new behaviour undocumented where the
  project documents such things; `pr-description`).
- ❓: `hinges_on` — what changes depending on the answer.

### Severity, frequency, priority (🐛 and 🧪 only)

- `severity` (S) — how bad **one hit** is:
  - `S0` irreversible data loss or corruption, exploitable vulnerability, the public
    surface down, cross-tenant exposure when the project isolates tenants, or a critical
    flow the context card names.
  - `S1` user-facing bug, contract break, serious operational risk.
  - `S2` meaningful edge case, performance issue, missing coverage.
  - `S3` low-risk polish.
- `frequency` (F) — how often realistic usage crosses the failure path. Derive it from the
  triggering conditions, not gut feel: name what must be true for the path to execute.
  When a 🗄️ read-only query can count the triggering condition (how many tenants enable
  the flag, how many rows have the null), use the count and cite it.
  - `F0` every-use — normal use of the feature hits it.
  - `F1` common — typical workflows hit it regularly.
  - `F2` occasional — specific but realistic conditions.
  - `F3` rare — unusual timing, narrow race, exotic state, hand-crafted URL.
- `priority` (P) — computed from the risk matrix, never assigned by feel:

  |        | F0  | F1  | F2  | F3  |
  | ------ | --- | --- | --- | --- |
  | **S0** | P0  | P0  | P0  | P0  |
  | **S1** | P0  | P1  | P1  | P2  |
  | **S2** | P1  | P2  | P2  | P3  |
  | **S3** | P2  | P3  | P3  | P3  |

  The S0 row never discounts. `S1/F0` promotes. S and F are independent measurements.
  **Never bend one to reach a nicer P.** "It's only a config edge case" is an F argument;
  "this flow is card-critical" is an S argument.

  **P leads; S/F lives in the detail.** Tables and headers carry the bare `P`; each detail
  bullet records `S<n>/F<n> → P<n>`.

- `blast_radius`: `end-users`, `critical-flow`, `tenant`, `single-tenant`, `operators`,
  `ops-only`, `developer-only`, or `unknown`. The card may name a tighter one.

Calibration:

- **Who is hurt moves S, not F.** Apply the card's escalations and write the move.
- **Cross-tenant reads or mutations are `S0`** when the card says the project isolates
  tenants, however contrived the trigger. Put the contrivance in F.
- **A shared surface raises F, not S.**
- **Missing test coverage** is usually `S2`, with F from the frequency of the untested
  path. A card-critical flow with no test may be `S1`.

### Verification levels

Record the strongest level you **actually executed** for each finding. A test you wrote
but did not run, or a repro you did not execute, is 👀.

| | Level | Meaning |
| --- | --- | --- |
| 🗄️ | **Real data** | Reproduced against real state: the local database, or a remote one the user authorised (see below). Name the query or request |
| 🎭 | **E2E** | Reproduced through the running app or the project's e2e suite, with seeded or mocked data |
| 🔬 | **Test run** | A red unit or integration test was written and observed failing |
| 🔧 | **Tool** | A typecheck, lint, build, or cheap-check failure shows it mechanically |
| 👀 | **Code only** | Established by reading the code and its callers |

Spend executed verification where it matters:

- For every candidate P0/P1 🐛 defect, try the cheapest level that would prove it — 🔧,
  then 🔬, then 🎭 or 🗄️ when the bug depends on real state. Stop at the first level that
  proves or disproves it. A red test that passes kills or downgrades the finding.
- Everything else defaults to 👀 unless a cheap check already covers it. Do not start the
  app or query a database for P2/P3 findings, code health, or docs.
- Reviewers that cannot execute (read-only) report 👀 and propose the red test; you
  upgrade the level when you run it.

### Real-data rules

- **Local only by default.** The local database the card names may be queried read-only
  (`SELECT`, read endpoints, read-only connections). Anything that writes goes through the
  project's test database or fixtures, never the developer's working local data.
- **Remote databases need explicit permission.** Query staging or production only when
  the user named that environment for this review, or after you ask and they approve.
  Ask only when the finding is a candidate P0/P1 that local data cannot settle, and say
  what you would run. Approval covers this review only.
- **Remote access is strictly read-only**: no writes, migrations, cache flushes, job
  triggers, or requests with side effects. Keep queries narrow (`LIMIT`, counts,
  aggregates) and do not copy personal data into the report or receipt — report counts
  and shapes, not rows.
- If the card has no reachable local database, real-data verification is unavailable;
  say so once in the report header, not per finding.

### Suppress

- Style issues a formatter or linter already owns. Never report formatting.
- Generic "consider" advice without a concrete failure mode or change cost.
- Pre-existing issues not made worse by the diff.
- Findings made impossible by _local_ structure — the type system, the immediate caller,
  an adjacent guard, a test that pins the behaviour.
- Personal preference not backed by project instructions or user impact.
- Redesign proposals that do not show the cost of an ordinary future change.
- Edge cases the user already deferred or declared out of scope, in this session, the PR
  description, or a project decision log. Do not re-raise them as blocking. If one can
  still crash, corrupt, or leak, file it once with the 🪂 fail-safe fix as ⭐ and cite the
  deferral.

### Guarded hazards — report only the ones worth a small fix

When the counterexample check shows a failure is real in the code but prevented only by a
_remote_ precondition — an entry-point gate, middleware, a wrapper every current caller
happens to use — do not file it as a live defect, and do not hand the user reading
material either. Decide:

- **Keep** it only if its severity with the guard removed (`S-if-unguarded`) is S0 or S1
  **and** the guard is fragile: it lives in one place, it is enforced by convention, or no
  test pins it. File it as a 🧪 **verification gap** with a fixed `P3`, gate
  `non_blocking`, tagged `guarded`. Its fix is the cheapest local enforcement — a
  🪂 fail-safe assertion at the vulnerable site (fail closed with an explicit error), or a
  test that pins the remote guard — usually XS. A finding the reviewer itself calls "not
  live today" belongs here, not under 🐛. The detail names the guard (`file:line`), `S-if-unguarded`, and the change
  that would remove the guard (a new route, caller, or refactor).
- **Drop** everything else, and report only the count ("3 guarded hazards dropped:
  robust guards"). The S0 row's no-discount rule does not apply here; unreachable code is
  not a live risk.

## Synthesis

Before reporting:

1. Deduplicate overlapping findings and assign each its category.
2. **Cluster by invariant.** Findings that violate the same guarantee are one root-cause
   cluster: one lead finding with every known symptom site listed. Then hunt the cluster's
   _missing_ symptoms — the other callers, the other surface on the card, the error
   branch, the manual path next to an automatic one.
3. Run a counterexample check: what nearby path, guard, caller, middleware, wrapper, test,
   or config would make the finding false? Inspect it. A _local_ counterexample kills the
   finding; a _remote_ guard sends it through **Guarded hazards**.
4. Verify each surviving finding against the code yourself, and run the executed
   verification the levels above call for. Record the level reached.
5. For every P0 and confidence-100 P1, include proof: an executed `red_test` or `repro`
   (with its verification level), or `reason_unprovable`. A proposed test is labelled
   proposed.
6. Drop findings below confidence `75`, except important P0/P1 risks surfaced with
   uncertainty — or turn them into ❓ questions when the doubt is about intent.
7. Separate pre-existing issues from diff-introduced issues.
8. Recalibrate S, F, and gate after clustering. Rank a cluster from one symptom's complete
   S/F pair. **Recompute P from the matrix.**
9. Build the **Fix plan**: add the 🪂 option wherever it is required, pick each ⭐, and
   mark autofix candidates.
10. Rank inside each category: 🐛 and 🧪 by P, then confidence, then path; 🧹 by payoff,
    then smaller LoC first; 📝 stale → missing → PR description; ❓ by what hinges on the
    answer, P0/P1-relevant first.

## Fix plan

Fixes are their own list, separate from findings, because one fix often closes several
findings and one cluster may have several ways to fix it.

- **IDs** are letters: `A`, `B`, `C`… (`F1` is a frequency, `#1` a finding). Each finding
  names the fix that closes it; each fix lists every finding it closes, across categories.
  A fix that closes a 🐛 defect and a 🧹 duplication at once is the normal good case.
- **Size** is lines of code changed (added + removed) in the diff the fix would produce.
  Estimate it by naming the edits — "1 signature + 3 call sites + 1 query" — then round to
  ~5, ~10, ~20, ~40, ~80, ~150, or ~300. Give production and test lines separately
  (`~20 + ~40 test`) and the number of files. The bucket comes from production lines:
  **XS** ≤10 · **S** ≤50 · **M** ≤200 · **L** >200. LoC is the only size measure: never
  give time estimates.
- **Alternatives.** When there is more than one reasonable fix — a local patch, a
  cause-level fix, a 🪂 fail-safe fix (below) — list each with its own size and mark
  exactly one **⭐ recommended**, with a one-clause reason. A fix with no alternative gets
  no ⭐. Pick the ⭐ in this order:
  1. The **🪂 fail-safe fix**, when it qualifies to be recommended (see below).
  2. Otherwise the **smallest fix that restores the invariant at every known site**: a
     single-site cluster gets the local patch; a cluster whose 2+ sites are reached in
     normal use, or with likely missing symptoms, gets the cause-level fix even when it is
     bigger.
- **Verify with** — how the fix will be shown to work: 🔬 red test (name the file), 🎭 e2e,
  🔧 the check that currently fails, or 👀 when nothing executable fits.
- **Order** — blocking fixes first by the highest P they close, then the rest. A fix that
  another depends on goes first.
- **Totals** for the header: blocking work (fixes that close any `blocks` finding) and all
  fixes, each as count and LoC. Count the ⭐ option of each fix.

### 🪂 Fail-safe fixes for rare edge cases

Handling every edge case correctly is how a small change turns into hundreds of lines:
a second storage path for a state one user in a thousand reaches, a parser that copes
with input no real caller sends, a recovery path for an interruption that a re-run would
fix. Often it is safer and cheaper to **detect the edge case early and refuse it
explicitly**. The finding does not vanish: wrong or silent behaviour becomes a clear,
recoverable refusal.

**A fail-safe fix** detects the condition at the earliest point and does one of:

- **Fail closed** — reject at the boundary (validation error, a 4xx with a stable error
  code, a typed exception) before any work starts. Use it where wrong output would
  corrupt data, leak data, or mislead the user: imports, writes, permissions, money,
  anything the card marks critical.
- **Fail open** — skip the auxiliary feature for that input and keep the main path
  working: debug tooling, analytics, previews, cosmetic enhancements. The main response
  must never break because a helper hit an edge case.
- **Declare out of scope** — document the unsupported case where the project records
  such decisions, and pin the refusal with a test so it stays explicit.

**Required.** Every fix for a 🐛 or 🧪 finding at **F2/F3** whose handling option is
**S or larger** must list a 🪂 alternative, or say in one clause why no safe refusal
exists ("refusing would drop paid orders"). Reviewers propose it alongside full handling;
they do not wait to be asked.

**Safe means all of these hold** — otherwise it is not a fail-safe fix, do not offer it:

1. **Nothing half-done.** It refuses before any irreversible side effect, or inside a
   transaction that rolls back. No partial writes, no orphaned files, no locked state.
2. **Never silent.** The caller sees an explicit, actionable message with a way forward
   ("Prepare a new package", "Narrow the date range"), and the refusal is logged or
   counted, so the real frequency gets measured instead of guessed.
3. **The right direction.** Fail closed for integrity, security, and data; fail open for
   auxiliary features. Never fail closed on a card-critical flow (checkout, payment)
   unless the alternative is corruption or a security hole.
4. **Actually rare.** Not for F0/F1 — if normal use hits the case, refusing it is a
   user-facing bug. Handle it.

**Record for each 🪂 option:**

- What the user sees and does next.
- What it gives up — the case that is no longer supported.
- **Residual** — the finding re-measured with the refusal in place, as
  `S<n>/F<n> → P<n>`. A crash or corruption usually becomes `S2` or `S3` (clear error,
  easy recovery); F stays the same.

**Recommend it (⭐)** when it is safe, the finding is F2/F3, its residual is P3 or at
least one level below the finding's P, and full
handling is M or larger, or at least three times the 🪂 option's LoC. Also recommend it
by default when the user already deferred or scoped out that edge case (see
**Suppress**). Otherwise list it as a ↳ alternative.

**The reverse case.** When the diff itself spends S-or-larger code handling an F2/F3 edge
case that could be refused safely, file a 🧹 `design` finding whose fix is the 🪂
simplification — its LoC is mostly removed lines.

### Autofix eligibility 🤖

A fix is an autofix candidate when **all** of these hold for its ⭐ recommended option:

- Size is **XS or S** (≤50 production lines; tests may add more).
- It is **determined**: one obvious implementation, no product decision, no open ❓
  question attached to it.
- It changes **no** public API or exported types, schema, migration, dependency,
  lockfile, CI config, secret, or environment file, and deletes no file.
- It closes at least one of:
  - a 🐛 **P0/P1 defect**, provided a red test can be written and observed failing first —
    or, when the bug is not testable, the finding is confidence 100. A ⭐ 🪂 fail-safe fix
    qualifies only when today's behaviour for that case is already broken (a crash,
    corruption, a leak, a silently wrong result), so refusing is strictly better. If the
    case works acceptably today, refusing it is a product decision: leave it a proposal.
    Its red test reproduces the edge case; once fixed, the test asserts the explicit
    refusal;
  - a 📝 **stale or missing doc** inside the repository (not the PR description).

Everything else stays a proposal, including 🧹 code health and PR-description edits.

## Autofix

Run autofix automatically after synthesis, before delivering the report. Do not ask for
confirmation — the user opted in by choosing this skill. Skip it only when the user said
"report only" or similar, or when a precondition fails.

**Preconditions** — check all; if one fails, apply nothing and mark every candidate
`🤖⏭️ skipped (<reason>)`:

- The original checkout's `HEAD` equals the pinned review head.
- The working tree still matches the reviewed snapshot: with `dirty=no`,
  `git diff --binary HEAD` is empty; with `dirty=yes`, its SHA-256 equals the recorded
  patch digest. Anything else means the user edited files since the review began.
- No merge, rebase, or cherry-pick is in progress.

**Procedure**, one fix at a time in fix-plan order:

1. Before editing, save a copy of every file the fix will touch, so this fix alone can be
   reverted without disturbing the user's other changes.
2. For a 🐛 defect: write the red test with the project's test stack and run it. If it
   **passes**, the defect is not real as described — restore the saved files, mark the fix
   `🤖↩️ reverted (red test passed)`, and downgrade or drop the finding (record that it
   was disproved, upgrading its evidence to 🔬).
3. Apply the fix. Keep it to the recommended option; do not widen it.
4. Run the fix's own verification (the red test, now green; the failing check, now
   passing). On failure, try once to correct it within the same size bucket; otherwise
   restore the saved files and mark `🤖↩️ reverted (<reason>)`.
5. Mark `🤖✅ applied`.

After the last fix, re-run the cheap checks from the context card. If a check that passed
during the review now fails, find the responsible fix, restore its files, mark it reverted,
and re-run. Report the final check results.

Rules:

- Edit only the original checkout's working tree. Do not stage, commit, push, or edit the
  PR. New test files stay untracked; list them.
- Never let autofix change the review's verdict: the verdict describes the reviewed
  snapshot. The report adds an **After autofix** line saying which findings are now closed
  locally and what blocking work remains.
- A reverted or skipped fix keeps its finding open, with the reason.

## Report Format

Lead with the verdict and size, then findings by category. Omit empty categories and
empty P subsections. If there are no findings, say so plainly and mention residual gaps.

```markdown
## Review Results

**Scope:** <diff scope>
**Intent:** <what the change appears to do>
**Surface:** <surfaces from the context card>
**Reviewers:** correctness, testing, ...
**Checks:** <command> ✅ · <command> ✅ (or "not run")
**Real data:** local DB (read-only) | not available | <remote env, authorised by user>

> **Verdict:** ⛔ Not ready — reviewed `<short-sha>`
> **Size:** blocking 1 fix · ~40 LoC (+30 test) · all fixes 6 · ~100 LoC (+75 test)
> **Autofix:** 🤖 1 applied (D) · 1 reverted (C: red test passed) — uncommitted
> **After autofix:** #7 closed locally · remaining blocking: A (#1, #2)

### 🐛 Defects

#### 🔥 P0 — Critical

| #   | File                  | Issue                              | Gate   | Verified    | Fix |
| --- | --------------------- | ---------------------------------- | ------ | ----------- | --- |
| 1   | `orders/search.ts:42` | Search shows other tenants' orders | blocks | 🗄️ local DB | A   |
| 2   | `orders/export.ts:88` | CSV export includes other tenants  | blocks | 👀 code     | A   |

- **#1** — `S0/F2 → P0`. **Impact:** <observable impact>. **Invariant:** <guarantee broken;
  other symptom sites>. **Checked:** <counterexample inspected>. **Proof:** <executed red
  test / repro / query, or reason unprovable>. **Confidence:** 100.

#### 🟠 P2 — Moderate

| #   | File                  | Issue                                   | Gate         | Verified | Fix |
| --- | --------------------- | --------------------------------------- | ------------ | -------- | --- |
| 10  | `orders/export.ts:30` | Huge exports run the server out of memory | non_blocking | 👀 code  | G   |

- **#10** — `S1/F3 → P2`. **Impact:** an export above ~200k rows builds the whole CSV in
  memory and crashes the worker. **Checked:** nothing upstream limits rows or streams the output.

### 🧪 Verification gaps

| #   | File               | Gap                                       | P   | Gate         | Fix |
| --- | ------------------ | ----------------------------------------- | --- | ------------ | --- |
| 3   | `orders/export.ts` | Export scoping has no test                | P1  | conditional  | B   |
| 4   | `lib/records.ts:88`| Unscoped fallback relies on one middleware| P3  | non_blocking | E   |

- **#4** — `guarded` by `middleware.ts:31` · **S-if-unguarded:** S0 · **Removed by:** a new
  route that skips the middleware.

### 🧹 Code health

| #   | File                 | Future cost                              | Kind       | Payoff | Fix |
| --- | -------------------- | ---------------------------------------- | ---------- | ------ | --- |
| 5   | `orders/*.ts:10-60`  | Scoping must be changed in 3 handlers    | mechanical | high   | A   |

### 📝 Docs

| #   | Where            | Issue                                   | Kind           | Fix   |
| --- | ---------------- | --------------------------------------- | -------------- | ----- |
| 7   | `docs/orders.md` | Says export ignores archived orders     | stale          | D 🤖✅ |
| 8   | PR description  | Doesn't mention the new default sort    | pr-description | F     |

### ❓ Questions

- **#6** — `orders/search.ts:71` — Search now sorts by updated date, not created date. Was
  that intended? **Hinges on:** if not intended, every saved search reorders (🐛 S1/F0 → P0).

### 🛠️ Fix plan

| Fix | Closes   | Approach                                     | Size | LoC           | Verify with          | Auto     |
| --- | -------- | -------------------------------------------- | ---- | ------------- | -------------------- | -------- |
| A   | #1 #2 #5 | ⭐ Scope queries in the repository layer — 3 sites share the leak | M | ~40 + ~30 test | 🔬 `search.test.ts` | — |
|     |          | ↳ Patch the two call sites                   | XS   | ~6            |                      |          |
| B   | #3       | Add export scoping test                      | XS   | 0 + ~30 test  | —                    | —        |
| C   | — (#9 disproved) | Default a missing currency in totals | XS   | ~4 + ~15 test | 🔬 `totals.test.ts`  | 🤖↩️ reverted (red test passed) |
| D   | #7       | Correct archived-order behaviour in docs     | XS   | ~3            | 👀                   | 🤖✅      |
| E   | #4       | Assert the tenant id at the fallback query   | XS   | ~3 + ~10 test | 🔬 guard-pinning test | —       |
| F   | #8       | Proposed PR description paragraph (below)    | XS   | —             | —                    | proposal |
| G   | #10      | ⭐ 🪂 Refuse exports over 50k rows with "narrow the date range", before the query runs — residual `S3/F3 → P3`; gives up single-file exports of huge ranges | XS | ~8 + ~15 test | 🔬 `export.test.ts` | proposal |
|     |          | ↳ Stream the CSV in chunks                   | M    | ~120 + ~40 test |                    |          |

**Fix order:** A → B → E → G → F (D applied)
```

Rules:

- Category order is fixed: 🐛 → 🧪 → 🧹 → 📝 → ❓ → 🛠️ Fix plan.
- Inside 🐛, group by `#### 🔥 P0 — Critical`, `#### 🔴 P1 — High`, `#### 🟠 P2 — Moderate`,
  `#### 🔵 P3 — Low`. 🧪 carries a `P` column instead of subsections. 🧹, 📝 and ❓ carry
  no P.
- 🧹 shows at most five rows. Put the rest in one closing bullet: `+N lower-payoff items:`
  followed by `file:line — clause` entries.
- Finding numbers are stable and shared across all categories; fix letters are stable too.
- The Issue / Gap / Future cost cell is one short clause, about eight words, in plain
  words; its subject is not a bare identifier. Put the mechanism in the detail bullet.

  | Don't | Do |
  | --- | --- |
  | `normalizeIds` sorts before slicing | Past the cap, the wrong items survive |

- Detail bullets are required for every 🐛 finding, 🧪 findings at P0–P2, and `guarded`
  gaps. Order: the triple first (🐛/🧪), then **Impact**, **Invariant**, **Checked**,
  **Proof**, **Confidence** when relevant. 🧹 and 📝 rows need a bullet only when the
  table cell cannot carry the point.
- The Fix column shows the letter plus its autofix state: `🤖✅`, `🤖↩️`, `🤖⏭️`, or nothing.
  The Fix plan's Auto column says `🤖✅ applied`, `🤖↩️ reverted (<reason>)`,
  `🤖⏭️ skipped (<reason>)`, `proposal`, or `—`.
- For a PR-description fix, include the proposed replacement text after the fix plan. Do
  not edit the PR description; the user applies it or asks you to.
- Verdict, judged on the reviewed snapshot:
  - `⛔ Not ready` — a `blocks` finding whose ⭐ fix is M or L, or that waits on a ❓ answer.
  - `🟡 Ready with fixes` — every `blocks` finding has an XS/S ⭐ fix (a 🪂 fail-safe
    fix counts), or only `conditional` findings remain.
  - `✅ Ready to merge` — nothing blocks or is conditional.
  Autofix does not change the verdict — the After autofix line reports what is now closed
  locally.

## Publish the receipt

**Every PR must carry at least one documented review before it merges.** When the diff
under review belongs to an open PR, post a receipt after delivering the report. Skip this
only when there is no PR yet — then post it once the PR exists.

Receipts are **append-only**: post a new comment per run. Keep the receipt **small** — a
record that a review happened, what it concluded, and how big the remaining work is.

```bash
gh pr comment <n> --body "$(cat <<'BODY'
## 🔍 Code Review (next)

**Verdict:** ⛔ Not ready
**Reviewed commit:** `<full-head-sha>`
**Uncommitted changes:** no
**Reviewers:** correctness, testing, maintainability, project-standards, multi-tenancy
**Findings:** 🐛 2 P0 · 🧪 1 P1, 1 P3 · 🧹 1 · 📝 2 · ❓ 1 — 2 blocking
**Size:** blocking ~40 LoC (+30 test) · all fixes ~90 LoC (+60 test)
**Autofix:** 1 fix applied locally, uncommitted (closes #7)
**Checks:** <commands actually run>

<details><summary>Findings</summary>

| #   | Cat | P   | File                  | Issue                              | Gate   | Verified | Fix |
| --- | --- | --- | --------------------- | ---------------------------------- | ------ | -------- | --- |
| 1   | 🐛  | P0  | `orders/search.ts:42` | Search shows other tenants' orders | blocks | 🗄️       | A   |

**#1** — `S0/F2 → P0`. **Impact:** one tenant can see another's orders in search.
**Invariant:** every read is scoped to the request's tenant. **Fix A** (⭐, M, ~40 LoC):
scope queries in the repository layer.

| Fix | Closes   | Size | LoC  | Auto |
| --- | -------- | ---- | ---- | ---- |
| A   | #1 #2 #5 | M    | ~40  | —    |
| D   | #7       | XS   | ~3   | 🤖✅ |

</details>

<!-- infi-code-review sha=<full-head-sha> verdict=not-ready blocking=2 dirty=no skill=next fixes=5 blocking_loc=40 autofixed=1 -->
BODY
)"

gh pr edit <n> --add-label agent-reviewed
```

What goes in the collapsed block:

- The findings table, one row per finding, with category and `P` (blank for 🧹/📝/❓) —
  always.
- Per-finding bullets only for `blocks` findings: the triple, **Impact**, **Invariant**,
  and the ⭐ fix with size.
- The fix table (letter, closes, size, LoC, auto state) — always.
- `guarded` gaps: one line each (site, guard, `S-if-unguarded`). Count of dropped hazards
  in one line.
- Omit **Checked**, **Proof**, the scope/intent preamble, PR-description proposals, and
  the fix order. If the receipt still runs long, cut prose, never rows.

Rules:

- `**Reviewed commit:**` and trailer `sha` use the pinned review head. With uncommitted
  changes included, set `**Uncommitted changes:** yes`, `dirty=yes`, and add
  `**Included patch SHA-256:** <digest>`.
- The trailing HTML comment is machine-readable. Keep `sha`, `verdict`, `blocking`, and
  `dirty` exactly as the original skill spells them so existing searches still work, and
  add `skill=next`, `fixes`, `blocking_loc`, and `autofixed`. `verdict` is one of `ready`,
  `ready-with-fixes`, `not-ready`.
- **Autofix** in the receipt always says "applied locally, uncommitted". The verdict covers
  the reviewed commit, not the autofixed tree.
- Never include rows or personal data from a database in the receipt — counts only.
- Do not write reports to files in the repo, a gist, or a side branch.
- Apply the **`agent-reviewed`** label on every receipt (idempotent).
- Re-read the PR's base/head SHAs before posting. If either differs from the pinned pair,
  say the review covers an earlier range and keep the original reviewed SHA.
- Do not post a receipt for a review you did not complete, and do not claim reviewers,
  checks, verification levels, or autofixes that did not happen.
- If `gh` fails, report the failure and hand the user the report.

## Final Gate

Before delivering, re-check that every finding is actionable, diff-related, accurately
cited, in the right category, and not duplicate/speculative/lint-only — and that no check
result, verification level, or autofix outcome was assumed rather than observed.

Verify the reviewed source still matches the pinned head plus the recorded patch, if any
(before autofix ran). If it changed during the review, repeat the affected inspection and
checks against the recorded snapshot before issuing its verdict.

Priority arithmetic (🐛 and 🧪):

- Every finding has an explicit S and F, each justified by something in the code or data,
  visible in its detail bullet.
- P equals the matrix result. If a P "feels wrong", fix the measurement and recompute.
- No S was softened and no F inflated to land on a comfortable P.
- `guarded` gaps are P3 and non-blocking; nothing unreachable is filed as a live defect.

Fix plan:

- Every finding except a pure ❓ names a fix, and every fix lists the findings it closes.
- Every fix has a production/test LoC estimate and a bucket that matches it.
- Exactly one ⭐ per fix with alternatives, with a reason; no ⭐ on a fix without one.
- Every 🐛/🧪 fix at F2/F3 whose handling is S or larger lists a 🪂 option, or says why
  none is safe. Every 🪂 option names what the user sees, what it gives up, and its
  residual `S/F → P`, and meets all four safety conditions.
- Every 🤖✅ fix met every eligibility rule, had its saved files, passed its own
  verification, and the cheap checks were re-run after the last one.
- No time estimates anywhere.

Readability:

- Read each Issue cell as someone who knows what the change is for and has never opened
  the file. Rewrite a cell whose subject is a bare identifier.
- The header's Size line lets the user answer "how much work is left?" without reading
  further.
