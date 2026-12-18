# Receipt template

Keep the receipt **small**: a record that a review happened, what it concluded and how much
work remains. The terminal report is where the person acting on the findings reads the detail.

The trailer starts with `<!-- infi-code-review ` on purpose: `infi-prepare-pr`'s `check.mjs`
finds receipts by that prefix (shared with `infi-code-review`) and reads `sha`, `verdict`,
`blocking`, `questions` and `deferred`. Keep those keys and spellings; `skill=next` and the extra keys tell
the two skills apart. `dirty` is always `no` on a posted receipt (dirty reviews post nothing);
it stays for compatibility.

```bash
RECEIPT_URL=$(gh pr comment <n> --body "$(cat <<'BODY'
## 🔍 Code Review (next)

**Verdict:** 🟡 Ready if… — 2 decisions before merge
**Reviewed commit:** `<full-head-sha>`
**Mode:** full · merge base `<full-merge-base-sha>`
**Uncommitted changes:** no
**Reviewers:** correctness, testing, maintainability, project-standards, multi-tenancy
**Findings:** 🐛 1 P2 · 🧪 1 P1, 1 P3 · 🧹 1 · 📝 1 · ❓ 1 — 0 blocking · 2 decisions
**Size:** blocking 0 · decisions, if fixed, ~35 LoC (+30 test) · all fixes ~60 LoC (+45 test)
**Autofix:** 1 fix applied locally, uncommitted (closes #7)
**Checks:** lint ✅ · typecheck ✅ · test ✅

### 🧭 Decide before merge

Reply on this PR with `Q1: fix` or `Q1: accept — <reason>` for each, then run
`/infi-code-review-next` again (no new commit needed) to record the answers.

- **Q1** (#3) — Is it acceptable to ship cross-tenant export without a test? **Merge if:**
  you'll add it in a follow-up this sprint. **Fix if:** not → B (XS, 0 + ~30 test).
  **Recommended:** fix — it's the only guard on a tenant path.
- **Q2** (#6) — Should search now sort by updated date instead of created date?
  **Merge if:** yes, and add it to the PR description. **Fix if:** no → G (XS, ~3 LoC);
  otherwise every saved search reorders. **Recommended:** confirm intent.

<details><summary>Findings</summary>

| #   | Cat | P   | File                  | Issue                                  | Gate         | Verified | Fix |
| --- | --- | --- | --------------------- | -------------------------------------- | ------------ | -------- | --- |
| 3   | 🧪  | P1  | `orders/export.ts`    | Export scoping has no test             | Q1           | 👀       | B   |
| 6   | ❓  |     | `orders/search.ts:71` | Search sorts by updated date           | Q2           | 👀       | G   |
| 7   | 📝  |     | `docs/orders.md`      | Says export ignores archived orders    | non_blocking | 👀       | D   |

**#4** — `guarded` · `lib/records.ts:88` behind `middleware.ts:31` · **S-if-unguarded:** S0.
2 guarded hazards dropped: robust guards.

| Fix | Closes | Size | LoC          | Auto |
| --- | ------ | ---- | ------------ | ---- |
| B   | #3     | XS   | 0 + ~30 test | —    |
| D   | #7     | XS   | ~3           | 🤖✅ |
| G   | #6     | XS   | ~3           | —    |

</details>

<!-- infi-code-review sha=<full-head-sha> verdict=conditional blocking=0 questions=2 base=<full-merge-base-sha> skill=next mode=full dirty=no fixes=5 blocking_loc=0 autofixed=1 deferred=0 -->
BODY
)")

# Verdict label — exactly one of the three; swap out the others.
gh label create agent-approved --color 0E8A16 --description "Latest agent code review verdict: ready to merge" 2>/dev/null || true
gh label create agent-ready-if --color F9A825 --description "Latest agent code review verdict: ready once its decisions are made" 2>/dev/null || true
gh label create agent-needs-changes --color D93F0B --description "Latest agent code review verdict: needs changes" 2>/dev/null || true

# Commit status on the reviewed SHA — what a required check gates on. Description ≤ 140 chars.
test -n "$RECEIPT_URL" &&
gh api "repos/{owner}/{repo}/statuses/<full-head-sha>" \
  -f state=success -f context=agent-review \
  -f description="Ready if… · 2 decisions before merge" -f target_url="$RECEIPT_URL" &&
  test "$(gh pr view <n> --json headRefOid --jq .headRefOid)" = "<full-head-sha>" &&
  test "$(gh api 'repos/{owner}/{repo}/issues/<n>/comments' --paginate \
    --jq '.[] | select(.body | contains("<!-- infi-code-review ")) | .html_url' | tail -1)" = "$RECEIPT_URL" &&
  gh pr edit <n> --add-label agent-ready-if --remove-label agent-approved,agent-needs-changes
```

Mapping, the same for every GitHub update:

| Verdict      | trailer `verdict` | status    | label                 | status description                     |
| ------------ | ----------------- | --------- | --------------------- | -------------------------------------- |
| ✅ Approved  | `ready`           | `success` | `agent-approved`      | `Approved`                             |
| 🟡 Ready if… | `conditional`     | `success` | `agent-ready-if`      | `Ready if… · N decisions before merge` |
| ⛔ Blocked   | `not-ready`       | `failure` | `agent-needs-changes` | `Blocked · N blocking fixes · ~L LoC`  |

🟡 passes the status on purpose: the decisions are the author's to make, and the receipt is
where a human reviewer sees them. `blocking` is the number of distinct required fixes (fixes
closing a `blocks` finding), not findings; `questions` is the number of open decisions. The
trailer must agree with itself: `not-ready` ⇔ `blocking` > 0; `conditional` ⇔ `blocking=0`
and `questions` > 0; `ready` ⇔ both 0.

Swap the label only if the head still equals the reviewed SHA and this receipt is the PR's
newest review receipt: a label describes the latest review of the current head. Otherwise keep
the receipt and status (they belong to the reviewed commit) and say in chat that the label was
left alone. If the repo token can't create labels or statuses, post the receipt anyway and say
which step failed.

Above the collapsed block, always visible:

- ✅ with accepted decisions: **Accepted risks**, one line each: the decision, its reason and
  who accepted it. Accepted risk is never only in the collapsed block.
- 🟡 and ⛔: **🧭 Decide before merge** with every open decision, exactly as in the report,
  and the one-line instruction for answering.
- ⛔: **Must fix before merge**, one bullet per blocking finding: the triple, **Impact**,
  and the ⭐ fix with size.

What goes in the collapsed block:

- The findings table, one row per finding, with category and bare `P` (blank for 🧹/📝/❓) —
  always. If P alone would mislead on a table-only row (an S0 with a rare trigger), append the
  triple to its issue text.
- **Invariant** for each blocking finding, when it isn't obvious from the visible bullet.
- `guarded` gaps: one line each (site, guard, `S-if-unguarded`), plus the dropped count. They
  are what a reviewer of a _different_ PR most needs, so keep them when trimming.
- The fix table (letter, closes, size, LoC, auto state) — always.
- **Deferred autofixes**, when `infi-prepare-pr` started the run: one bullet per deferred
  fix with its files, the ⭐ approach and the red test or check that verifies it — enough to
  apply it without the reviewer's context. `deferred=N` in the trailer counts them.
- Omit **Checked**, **Proof**, **Owner**, the scope preamble, PR-description proposals and the
  fix order. If it still runs long, cut prose, never rows.

Rules:

- `**Reviewed commit:**` and trailer `sha` are the pinned head, and the review covered exactly
  that commit (`dirty=no`). A review that included uncommitted changes posts nothing on the
  PR: `infi-prepare-pr` reads `sha` and would treat its verdict as the commit's. Neither does a
  review whose checkout wasn't at that head, unless the user confirms.
- **Autofix** says "applied locally, uncommitted", or "N deferred to infi-prepare-pr". The
  verdict covers the reviewed commit, not the autofixed tree.
- Never put database rows or personal data in the receipt — counts only.
- Don't write reports to repo files, gists or side branches. The receipt is the record,
  searchable with `in:comments "Code Review (next)"`.
- Post the status only if the comment posted. If `gh` fails, retry only the missing step on a
  current revision; if the comment itself failed, hand the user the report.
- Never post a receipt for an incomplete review, and never claim reviewers, checks,
  verification levels or autofixes that didn't happen.
