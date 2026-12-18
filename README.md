# infiskills

Project-agnostic agent skills for reviewing a pull request, exploring a live app,
recording a narrated demo or a per-PR video, and planning SEO/ASO strategy. Written for [Claude Code](https://claude.com/claude-code),
usable by any agent harness that loads Markdown skills.

Available skills:

| Skill | What it does |
| --- | --- |
| [`infi-code-review`](skills/infi-code-review) | Reviews the open pull request on the current branch. Independent reviewers check the diff, the orchestrator verifies findings, and the skill posts an append-only receipt comment on the PR. |
| [`infi-code-review-next`](skills/infi-code-review-next) | Experimental successor to `infi-code-review`. Fits the review to the change (one reviewer, a full team, or a rerun that checks only new commits plus earlier findings), traces where each changed rule is decided, and sorts findings by what to do about them (🐛 defects, 🧪 verification gaps, 🧹 code health, 📝 docs, ❓ questions). Sizes every fix in lines of code with a ⭐ recommended option and a 🪂 fail-safe refusal for rare edge cases, autofixes small, obvious ones, and ends with ⛔ Blocked, 🟡 Ready if… (decisions the author answers on the PR) or ✅ Approved, posted as a receipt, a verdict label and an `agent-review` commit status. |
| [`infi-exploratory-testing`](skills/infi-exploratory-testing) | Multi-agent exploratory testing against a live app. Walkers capture screenshot and accessibility evidence; a blind reviewer panel judges it; findings land in `findings/ET<N>.md` and, when a PR is open, in a receipt comment. |
| [`infi-demo-recording`](skills/infi-demo-recording) | Records narrated feature walkthroughs with a visible cursor, captions, and voiceover timed to the picture. Posts a receipt on the open PR. |
| [`infi-pr-video`](skills/infi-pr-video) | Makes one short video per pull request for its reviewers and QA: the problem first, real footage of every visible change, an "at a glance" diff summary and what to test, told by two ElevenLabs voices (a host who asks, a dev who answers). Embeds it in the PR description and keeps one updatable PR comment. Complements `infi-demo-recording`: use this for every PR, and demo recording for standalone feature walkthroughs. |
| [`infi-prepare-pr`](skills/infi-prepare-pr) | Gets the current branch's PR ready for a human reviewer: commits and pushes, opens a draft PR, runs `infi-code-review-next` and `infi-pr-video` in parallel while CI runs, applies the review's small autofixes and pushes them, asks about blocking findings and 🟡 decisions, and reports a readiness table (`check.mjs`). Offers a refresh when a round of pushes leaves the review or video behind. |
| [`infi-seo-aso-strategy`](skills/infi-seo-aso-strategy) | Finds SEO/ASO keyword opportunities, checks live competition, groups search intents, and drafts web or app-store copy using available data tools. |

## Why these exist

Single-agent review has two failure modes: it finds plausible-sounding issues
that are not real, and it misses whole classes of issue because one context can
only hold one perspective at a time.

- **Independent judgment.** Reviewers and walkers get fresh contexts. The
  orchestrator verifies before anything is reported.
- **Findings must survive a counterexample check.** The orchestrator hunts the
  guard, caller, or config that would make the finding false, and inspects it.
- **Priority is computed.** Severity times frequency produces P0–P3. The matrix
  lives in `infi-code-review`. Exploratory testing uses that same matrix.
  Who is hurt, and which flows the project treats as critical, are facts the
  project supplies. They move severity before the matrix runs.
- **Root cause over symptom count.** Findings that break the same guarantee are
  one cluster. A serious failure that current code cannot reach is a latent
  hazard. It does not get a priority and it does not gate the merge.
- **The pull request carries the record.** Each run posts a new comment with the
  commit SHA, the verdict, and a stable HTML trailer. Exploratory testing also
  writes `findings/ET<N>.md`, because a comment cannot hold the screenshots.

## Install

Skills are directories containing a `SKILL.md`. Symlink or copy the ones you
want.

**Globally, for all your projects:**

```bash
git clone https://github.com/infi-pc/infiskills.git ~/www/infiskills
mkdir -p ~/.claude/skills
for s in ~/www/infiskills/skills/infi-*; do
  ln -sfn "$s" ~/.claude/skills/"$(basename "$s")"
done
```

**Into one project:**

```bash
mkdir -p .claude/skills
cp -R ~/www/infiskills/skills/infi-code-review .claude/skills/
cp -R ~/www/infiskills/skills/infi-exploratory-testing .claude/skills/
cp -R ~/www/infiskills/skills/infi-demo-recording .claude/skills/
cp -R ~/www/infiskills/skills/infi-pr-video .claude/skills/
cp -R ~/www/infiskills/skills/infi-code-review-next .claude/skills/
cp -R ~/www/infiskills/skills/infi-prepare-pr .claude/skills/
cp -R ~/www/infiskills/skills/infi-seo-aso-strategy .claude/skills/
```

Copy whole skill directories, including references and assets. Exploratory
testing reads the risk matrix from the code-review skill, so install that skill
beside it. `infi-prepare-pr` runs `infi-code-review-next` and `infi-pr-video`
and imports the video skill's file classification, so install all three together.

Then ask for them by name — `/infi-code-review`, `/infi-exploratory-testing`,
`/infi-demo-recording`, `/infi-pr-video`, `/infi-prepare-pr`, `/infi-seo-aso-strategy` — or describe the task
("review this PR", "walk through the app", "record a demo", "make a video for this PR", "prepare the PR",
"research SEO keywords").

## Configuring for a project

Nothing is hardcoded to one repository. Each skill reads the project on the way
in:

- **The review target** is the open pull request on the current branch. An
  explicit PR, branch, or base still wins. With no PR, review against the
  repository's default branch.
- **The context card** for review comes from `CLAUDE.md`, `AGENTS.md`,
  `CONTRIBUTING.md`, and CI: surfaces, invariants, severity escalations, and the
  cheap check commands. Run those checks. Do not claim a result you did not run.
- **Findings from exploratory testing** go to `findings/` unless the project
  names another directory. Run evidence goes to `.context/exploratory/` when the
  project uses `.context/`, otherwise `.exploratory/`.

Exploratory testing needs an **adapter**: how to boot this app, how to seed
state, how to force error and offline states, and how to read a saved value
back. The skill ships:

- [`references/adapter-guide.md`](skills/infi-exploratory-testing/references/adapter-guide.md)
  — the checklist an adapter must answer.
- [`references/web-recipes.md`](skills/infi-exploratory-testing/references/web-recipes.md)
  — a generic browser adapter for any HTTP app.
- [`assets/walker-template.cjs`](skills/infi-exploratory-testing/assets/walker-template.cjs)
  — the driver walkers copy, including the capture guard that waits until the
  DOM and the accessibility tree agree.

Write the adapter once, commit it to the project, and the next run inherits it.

`infi-demo-recording` bundles a Playwright recorder, cached narration, a demo
config, a standalone example, and a video postprocessor. Its
[recording-kit guide](skills/infi-demo-recording/references/recording-kit.md)
explains how to copy those into a project that does not already have a
recorder. If the project has one, use that and do not overwrite it.

`infi-pr-video` runs its scripts from the skill folder against the project's own
dev server. A project describes itself in one optional file,
`.agents/pr-video.config.mjs` (or `pr-video.config.mjs`): the URL a clip opens
(including a tenant subdomain), an optional login, extra clip helpers such as an
API or tRPC call, the dev-server commands, file classification, voices, and the
accent colour. Without it, the skill films a plain `http://localhost:<port>` app
with no login. The
[adapter reference](skills/infi-pr-video/references/adapter.md) has the schema,
complete examples, and the prerequisites: `ffmpeg`, `gh`, Playwright in the
project, a `chrome-headless-shell`, `npx givemotion` for rendering, and an
ElevenLabs key.

`infi-prepare-pr` needs no configuration: it targets the PR's base (or the
repository's default branch), requires Conventional Commits titles only when the
base's history uses them, and requires no ticket. An optional
`.agents/prepare-pr.config.mjs` sets the base, a ticket pattern (`ABC-\d+`,
with a `[no-ticket]` escape), a branch-name pattern, local gates such as an i18n
check, the files whose later edits keep a review current, advisory CI jobs, and
whether the project makes PR videos. The schema is in the
[skill](skills/infi-prepare-pr/SKILL.md#configure).

## License

MIT — see [LICENSE](LICENSE).
