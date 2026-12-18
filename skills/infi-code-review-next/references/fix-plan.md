# Fix plan, fail-safe fixes and autofix

Fixes are their own list, separate from findings: one fix often closes several findings, and
one cluster may have several ways to fix it.

## Fix plan

- **IDs** are letters: `A`, `B`, `C`… (`F1` is a frequency, `#1` a finding). Each finding names
  the fix that closes it; each fix lists every finding it closes, across categories. A fix
  that closes a 🐛 defect and a 🧹 duplication at once is the normal good case.
- **Size** is lines changed (added + removed) in the diff the fix would produce. Estimate it
  by naming the edits — "1 signature + 3 call sites + 1 query" — then round to ~5, ~10, ~20,
  ~40, ~80, ~150 or ~300. Give production and test lines separately (`~20 + ~40 test`) and the
  number of files. The bucket comes from production lines: **XS** ≤10 · **S** ≤50 · **M** ≤200
  · **L** >200. Never give time estimates.
- **Alternatives.** When more than one reasonable fix exists — a local patch, a cause-level
  fix, a 🪂 fail-safe fix — list each with its own size and mark exactly one **⭐
  recommended** with a one-clause reason. A fix with no alternative gets no ⭐. Pick the ⭐ in
  this order:
  1. The **🪂 fail-safe fix**, when it qualifies to be recommended (below).
  2. Otherwise the **smallest fix that restores the invariant at every known site**: a
     single-site cluster gets the local patch; a cluster whose 2+ sites are reached in normal
     use, or with likely missing symptoms, gets the cause-level fix even when it is bigger.
     When ownership tracing found overlapping owners, consolidating ownership is usually the
     cause-level fix.
- **Verify with**: 🔬 red test (name the file, following the project's test layout), 🎭 e2e,
  🔧 the check that currently fails, or 👀 when nothing executable fits.
- **Order**: blocking fixes first by the highest P they close, then the rest; a fix another
  depends on goes first.
- **Totals** for the header: blocking work (fixes closing any `blocks` finding) and all fixes,
  each as count and LoC, counting the ⭐ option of each.

## 🪂 Fail-safe fixes for rare edge cases

Handling every edge case correctly is how a small change turns into hundreds of lines: a
second storage path for a state one user in a thousand reaches, a parser for input no real
caller sends, a recovery path for an interruption a retry would fix. Often it is safer and
cheaper to **detect the edge case early and refuse it explicitly**. The finding doesn't
vanish: wrong or silent behaviour becomes a clear, recoverable refusal.

A fail-safe fix detects the condition at the earliest point and does one of:

- **Fail closed** — reject at the boundary (a validation error, a 4xx with a stable error
  code, a typed exception) before any work starts. Use it where wrong output would corrupt or
  leak data or mislead the user: imports, writes, permissions, cross-tenant access, money,
  anything the card marks critical.
- **Fail open** — skip the auxiliary feature for that input and keep the main path working:
  previews, thumbnails, analytics, debug tooling, cosmetic enhancements. The main response
  must never break because a helper hit an edge case.
- **Declare out of scope** — record the unsupported case where the project records decisions
  (the PR description, an ADR, a decision log) and pin the refusal with a test.

**Required.** Every fix for a 🐛 or 🧪 finding at **F2/F3** whose handling option is **S or
larger** lists a 🪂 alternative, or says in one clause why no safe refusal exists ("refusing
would drop paid orders"). Reviewers propose it alongside full handling without being asked.

**Safe means all of these hold** — otherwise it is not a fail-safe fix:

1. **Nothing half-done.** It refuses before any irreversible side effect, or inside a
   transaction that rolls back: no partial writes, orphaned files or locked state.
2. **Never silent.** The user sees an explicit, actionable message with a way forward
   ("Prepare a new package", "Narrow the date range"), translated where the project
   translates, and the refusal is logged or counted, so its real frequency gets measured
   instead of guessed.
3. **The right direction.** Fail closed for integrity, security and data; fail open for
   auxiliary features. Never fail closed on a card-critical flow (checkout, payment) unless
   the alternative is corruption or a security hole.
4. **Actually rare.** Not for F0/F1: if normal use hits the case, refusing it is a user-facing
   bug. Handle it.

Record for each 🪂 option: what the user sees and does next; what it gives up; and the
**residual**, the finding re-measured with the refusal in place as `S<n>/F<n> → P<n>` (a crash
or corruption usually becomes `S2` or `S3`; F stays the same).

**Recommend it (⭐)** when it is safe, the finding is F2/F3, its residual is P3 or at least one
level below the finding's P, and full handling is M or larger or at least three times the 🪂
option's LoC. Also recommend it when the user already deferred or scoped out that case.
Otherwise list it as a ↳ alternative.

**The reverse case.** When the diff itself spends S-or-larger code handling an F2/F3 edge case
that could be refused safely, file a 🧹 `design` finding whose fix is the 🪂 simplification —
its LoC is mostly removed lines.

## Autofix eligibility 🤖

A fix is an autofix candidate when **all** of these hold for its ⭐ option:

- Size **XS or S** (≤50 production lines; tests may add more).
- **Determined**: one obvious implementation, no product decision, no open ❓ or decision
  attached.
- It changes **no** public API or exported types, schema, migration, dependency, lockfile, CI
  config, secret or env file, translation catalog, or committed test snapshot, and deletes no
  file.
- It closes at least one of:
  - a 🐛 **P0/P1 defect**, provided a red test can be written and observed failing first —
    or, when the bug isn't testable, the finding is confidence 100. A ⭐ 🪂 fix qualifies only
    when today's behaviour for that case is already broken (a crash, corruption, a leak, a
    silently wrong result); if the case works acceptably today, refusing it is a product
    decision and stays a proposal. Its red test reproduces the edge case; once fixed it
    asserts the explicit refusal;
  - a 📝 **stale or missing doc** inside the repository (not the PR description).

Everything else stays a proposal, including 🧹 code health and PR-description edits.

## Autofix

Run it after the Final Gate, before delivering the report, without asking — choosing this
skill opts in. Skip it when the run is report-only, started by CI, or on someone else's PR,
and defer it when `infi-prepare-pr` started the run (SKILL.md Scope step 8); say which.

**Preconditions** — if one fails, apply nothing and mark every candidate
`🤖⏭️ skipped (<reason>)`:

- The checkout's `HEAD` equals the pinned review head.
- The working tree hasn't changed since the review started (same `git status` and
  `git diff HEAD`).
- No merge, rebase or cherry-pick is in progress.

**Procedure**, one fix at a time in fix-plan order:

1. Save a copy of every file the fix will touch, so this fix alone can be reverted.
2. For a 🐛: write the red test with the project's test stack and run it. If it **passes**,
   the defect isn't real as described: restore the files, mark
   `🤖↩️ reverted (red test passed)`, and drop or downgrade the finding with 🔬 evidence.
   Recompute the verdict before the report and receipt: the finding was disproved on the
   reviewed snapshot, so it no longer counts.
3. Apply the fix. Keep to the ⭐ option; don't widen it.
4. Run the fix's own verification (the red test now green, the failing check now passing).
   On failure, try once to correct it within the same size bucket; otherwise restore and mark
   `🤖↩️ reverted (<reason>)`.
5. Mark `🤖✅ applied`.

After the last fix, re-run the cheap checks (and the tests the fixes touched). If a check that
passed during the review now fails, find the responsible fix, restore its files, mark it
reverted, and re-run. Report the final results.

Rules:

- Edit only the checkout's working tree. Never stage, commit, push or edit the PR. New test
  files stay untracked; list them. (`infi-prepare-pr` commits applied fixes itself, as part
  of the branch's work.)
- Applied fixes never change the verdict, which describes the reviewed snapshot; only a
  finding that autofix disproved does. The report adds an **After autofix** line: which
  findings are now closed locally and what blocking work remains.
- A reverted or skipped fix keeps its finding open, with the reason.

## Checks before delivering

- Every finding except a pure ❓ names a fix, and every fix lists the findings it closes.
- Every fix has a production/test LoC estimate and a bucket that matches it.
- Exactly one ⭐ per fix with alternatives, with a reason; no ⭐ on a fix without one.
- Every 🐛/🧪 fix at F2/F3 whose handling is S or larger lists a 🪂 option or says why none is
  safe; every 🪂 names what the user sees, what it gives up and its residual, and meets all
  four safety conditions.
- Every 🤖✅ fix met every eligibility rule, had its files saved, passed its own verification,
  and the checks were re-run after the last one.
