---
name: infi-pr-video
description: Make (or update) the short narrated video that explains a pull request to the devs and QA who review it — the problem first, real footage of every visible change, and what to test, shaped to the PR (one fix, several separate things, developer tooling) — as a two-voice conversation, rendered to MP4 and posted on the PR. Use for every PR that changes what users see, when the user accepts the offer to refresh it after a round of pushes once the PR is out of draft, when asked for a "PR video", "video for this PR", to "update the PR video", or by a project's PR-prep skill. Updates re-use the story, clips and narration, so they take a few minutes.
---

# PR video

One video per PR, for the people who review and test it. It tells the PR as a short story in two
voices, like a podcast: the **host** asks what a reviewer would ask ("So what was broken?"), the
**dev** answers. Light and human, never salesy. Every visible change is shown in real footage of
the running app; the rest gets a simple visual (code, API call, flow, chart). The voices are
ElevenLabs voices the project can configure; by default the host is Veda and the dev is Wyman.

Length follows the PR: 20 s for a one-liner, up to 5 min for a big feature (targets in step 3).
**Budget: 10 minutes per run** (the video should be ready while CI and code review run). Updates
after new commits take 2–4 minutes because the story, clips and narration are cached.

**When:** make the first video before the PR is marked ready (`infi-prepare-pr`, or a project's own
PR-prep skill, can do this for you). **Once the PR is out of draft, update the video after a round of pushes when the
user accepts the offer to refresh it** (offer it once the round is finished), so reviewers watch
the code they're reviewing. A push that changes only docs, skills, tests or translations doesn't
need an update; `status.mjs` says which.

Everything lives in `~/.cache/infi-pr-video/pr-<N>/` (outside the repo, survives worktrees;
`INFI_PR_VIDEO_HOME` moves it): `story.json` (the script), `clips/*.mjs` (footage scripts),
`footage/`, `video/` (generated composition), `out/` (the MP4, poster, review sheet, comment).
Run the scripts from the repo root; `S` is this skill's `scripts/` folder (for example
`~/.claude/skills/infi-pr-video/scripts`):

```bash
S=~/.claude/skills/infi-pr-video/scripts
node $S/status.mjs            # always first: what changed, what's covered, what's stale
node $S/record.mjs            # record missing/stale clips (--only a,b to pick; --force all)
node $S/voice.mjs             # synthesize narration (cached by text)
node $S/build.mjs             # compose + render → out/pr-<N>.mp4, out/sheet.jpg
node $S/publish.mjs --post    # video into the PR description, then create/update the PR comment
```

All scripts find the PR on their own (from the branch, or from the commit on a detached checkout of
someone else's PR) and diff against the PR's own base branch, so a PR stacked on a feature branch
isn't measured against the default branch. With no PR base, they use the repository's default
branch (`origin/HEAD`, else GitHub's default branch). `--pr <N>` and `--base <ref>` override that.

**Nothing blocks.** Every check warns instead of refusing: footage that may not show HEAD (another
checkout's server, uncommitted changes, a clip shot before a change it covers) is recorded and
built with a ⚠, `status.mjs` keeps listing it as stale, and the PR comment lists it under "Still to
verify". Fix what the warnings say unless you've checked it can't show in the video. The one
exception is `publish.mjs --pull`, which runs clip scripts from a PR comment and so only trusts
the PR's author or you.

## Project setup (once per project)

The skill owns the process; the project says how its app runs. That lives in a small config file,
found in this order: `--config <file>`, `$INFI_PR_VIDEO_CONFIG`, `.agents/pr-video.config.mjs`,
`pr-video.config.mjs`. Without one, the defaults film a plain `http://localhost:<port>` app with
no login, started with `PORT=<port> <package manager> run dev` (the package manager comes from
the lockfile). `node $S/config.mjs` prints what it resolved. A multi-tenant app, a login, extra
clip helpers (an API or tRPC call), the warm-up paths, the dev-server commands, file
classification, voices and the accent colour all go in that file:
**[references/adapter.md](references/adapter.md)** has the schema and complete examples.

**Prerequisites:** Node 20+, `git`, `gh` (signed in), `ffmpeg` and `ffprobe`, `lsof`, Playwright
(`@playwright/test` or `playwright`) resolvable from the repo root, a `chrome-headless-shell`
(`npx playwright install chromium-headless-shell`), network for `npx givemotion` (the renderer,
fetched on first use), and an ElevenLabs key in `ELEVENLABS_API_KEY` (or `ELEVENLABS` in the
repo's `.env`). Details in the adapter reference.

## 0. Decide (≤ 30 s)

Run `status.mjs`. It sorts the changed files and says one of:

- **Nothing reaches production** (only `*.md`, agent skills, CI, docs): no video is required. Say
  so and stop, unless the change is about how devs work (a new or changed skill, script or CI
  step) and someone asked for a video: then make a short one for developers (step 3).
- **No video yet**: make one (steps 1–6).
- **A video exists**: it lists new commits, files changed since, uncovered files and stale clips.
  Update only that (see "Updating").

## 1. Understand the PR (≤ 2 min)

```bash
gh pr view --json number,title,body,author,headRefName,additions,deletions,changedFiles,files
gh pr diff | head -c 60000      # skim; read product-facing files properly
```

Find, in plain words: **the problem** (what was wrong or missing, for whom), **the outcomes** (what
users, admins or devs will notice: write them into `story.outcomes` now, before any scene),
**how it works** (only the part a reviewer needs), **what it touches** (shared components, caching,
translations, migrations, other screens using the same code), and **what QA should try**, riskiest
first, with what should happen. The PR description, its linked ticket and the e2e specs it adds are
the best sources: specs show the exact flows and selectors. Note what the description says about
setup (which account, tenant, feature flag or browser) and known limitations: the video must agree
with it.

Also decide **the shape** (step 3): is this one change, several separate things, or something for
developers rather than users?

## 2. Servers (start them now, they warm up while you write)

Footage comes from your own local dev server (never another workspace's, never production).
The video is stamped with HEAD, so `record.mjs` warns when a clip may show something else: a `pr`
server running from another checkout, a `base` server that isn't at the merge base, or
uncommitted changes in this checkout (the dev server would film them). Such a clip stays stale
until it's re-recorded cleanly. Mock-up pages served from the video's own folder
(`~/.cache/infi-pr-video/pr-<N>/`) count as HEAD.

**Data first.** A local database shared by several checkouts often lags this branch's schema, and
the app then errors on a missing column. **Never migrate, push to or reset shared local data.** If
the project's adapter describes a way to give this PR its own copy, use it (the copy is yours to
change); otherwise point the server at the data the project tells you to, and say in the final
reply if the shared data was too old to film. `references/adapter.md` has a worked recipe.

Then start the server and warm it:

```bash
lsof -nP -iTCP:3111 -sTCP:LISTEN               # pick a free port, e.g. 3111-3199
node $S/config.mjs --get start --port 3111     # the project's start command; run it in the background
node $S/warm.mjs --port 3111 --paths /,/products/<slug>   # background
#   loads each path (@/x = on the bare admin host), then signs in and loads the paths behind
#   the login; --no-login if you won't film anything behind it
```

A fresh worktree takes a minute or two to compile; `warm.mjs` absorbs that while you write the
story, so clips neither film spinners nor time out.

Film on whatever account, tenant or seed data the adapter names as the demo default, unless the
change needs something it lacks. Set `site` in the story when the app is multi-tenant (the config
turns it into the clip origin) and `liveHost` (the public domain) so localhost URLs in the footage
show as that domain.

**"Before" footage** from the PR's base only when the problem is visible and worth seeing (a bug,
a layout that changed). Otherwise explain the problem with a card. To film the base:

```bash
B=$TMPDIR/infi-pr-video-base-<N>
M=$(node $S/status.mjs --merge-base) && git worktree add --detach $B "$M"   # the merge base with the PR's base
cp .env $B/ ; [ -f .env.local ] && cp .env.local $B/
INSTALL=$(node $S/config.mjs --get install); START=$(node $S/config.mjs --get start --port 3112)
(cd $B && sh -c "$INSTALL")       # a real install: a symlinked node_modules breaks some bundlers
(cd $B && sh -c "$START")         # background
node $S/warm.mjs --port 3112 --paths …   # background
```

The install and start commands come from the project config, which detects the package manager
from the lockfile unless it names its own. Run `config.mjs` from this checkout, not from `$B`: the
base may predate the config file. The base server uses the same data as the PR server; if the
shared data lags the base branch too, give it the same isolated copy.

## 3. Story (≤ 2 min) — `references/story.md`

Write `~/.cache/infi-pr-video/pr-<N>/story.json`. Start from what the viewer needs, not a template.

**The first spoken line is the problem**: what was wrong or missing, and for whom. Never the PR
number or title; they're on screen. A PR that does several things names them first.

**Pick the shape that fits** (mix them when the PR is mixed):

| The PR                                          | Shape                                                                                                                                                                                                                                                                               |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| One change users see (most PRs)                 | The problem (before footage, or a card / flow) → what changed (footage, zoomed; `compare` for visual tweaks) → how it works, only if a reviewer needs it → what it touches → At a glance → what to test.                                                                            |
| Several separate things                         | `story.parts` and a `map` scene first ("this PR is two things"). Then each part as its own short story, problem → change, its scenes tagged with `part`. A small extra (a drive-by fix) goes in one "Also in this PR" `cards` scene, not a part. One At a glance and one test list. |
| For developers (skills, scripts, CI, tooling)   | Talk to the devs who'll use it ("you push, and…"). Their workflow before and after (`lanes` for what runs one after another vs side by side; a terminal or GitHub page as footage), what it saves them, the command to start. The test list is "Try it".                            |
| No visible change (refactor, performance, deps) | What stays the same and the proof (tests, unchanged screenshots), what got better (`chart`, `lanes`), where it would break if it were wrong. Usually short.                                                                                                                         |

Every video ends with **At a glance** (`summary`: the diff measured from git, 8–10 s, one or two
lines on what changes how someone reviews) and **the test list**: 3–5 items, each an action and its
expected result, riskiest first, with setup in `before`.

**Every outcome is shown or disclosed.** Each `story.outcomes` entry names the scene that shows it,
or says why none can (`notShown`: needs production data, another browser…). `build.mjs` warns
about the rest, and the PR comment lists the unshown ones under "Still to verify".

**Length** follows the change, never padding:

| The change                                  | Length    |
| ------------------------------------------- | --------- |
| One obvious change                          | 20–40 s   |
| A small visual fix in several places        | 45–75 s   |
| A behaviour change with one tradeoff        | 60–110 s  |
| An admin + public feature, or several things | 100–180 s |
| A large feature                             | 180–300 s |

For a small PR, merge "How it works" and "What it touches" into one scene, or drop them.

Every changed file that reaches production must be in a scene's `covers` or in `skipped` with a
reason. `status.mjs` lists what's left. **All main visual changes must be on screen.** When the
same change shows up in many places (a shared component), film the most important one and put
the rest in a `gallery` of close-up stills: one clip can visit several places off camera and take
`rec.still(name, { crop })` at each, which costs seconds per place, not a clip each.

## 4. Footage (≤ 4 min) — `references/clips.md`

One small script per clip in `clips/<id>.mjs`; the recorder makes the cursor glide and stores marks
(with element boxes, so the video can zoom onto them). Each clip ends in an `expect()`: a clip that
can't fail proves nothing. Record, then **look at every `footage/<id>/sheet.jpg`**: wrong page, a
spinner, an error overlay or an empty state means re-record, not ship.

The sheet shows the exact frame of `footage.mp4` at each mark, not a sample. If the frame at a mark
doesn't clearly show what the narration says happens there, the video doesn't show it either:
fix the clip (usually a wait or an `expect` that passed too early) or drop the claim. A focus ring,
shading or a note never stands in for something the footage doesn't show.

Shared local data: never migrate, reset or edit existing records or settings. Create your own
data named `PR <N> video …` in `prepare()` (a project helper such as `api()` or `trpc()` is
fastest: no clicking, off camera) and delete it in `cleanup()`. Prefer views that need no data:
a component preview, a style guide or Storybook page, a public page on the demo account.

Dense UI (an admin panel, an editor, a data table) is small text on a big screen: plan a `focus`
zoom for most of such a scene, not just its last second (see `references/story.md`).

## 5. Voice, build, review (≤ 2 min)

```bash
node $S/voice.mjs && node $S/build.mjs
```

Then look at `out/sheet.jpg` (a frame per scene and per zoom) and skim `out/timeline.json`:

- every main visual change is visible and readable **at the sheet's size**: its frames are 640 px
  wide, about GitHub's player. If you can't read the changed value there, zoom closer (`focus`
  with a number, or a `crop` still), don't hope for full screen; zooms land on the right element;
- captions say what the frame shows at that moment (if a line describes something before it
  happens, give it `"at": "mark:<name>"`);
- no localhost or tenant-ID URLs on screen, no loading flashes, no error toasts;
- the story agrees with the PR description (setup, exceptions, known limitations); where it
  can't, the difference is in `caveats`;
- `build.mjs` printed no ⚠ (silences, an opening that names the PR, outcomes without a scene,
  audio peaks, long silent footage, too much code, …).

Fix the story or a clip and rebuild; rendering only redoes the parts that changed. One review pass
is normal, two at most: the budget matters more than polish.

## 6. Publish (the PR description + the PR comment)

```bash
node $S/publish.mjs --post
```

Uploads the MP4 to GitHub (`gh pr edit --attach`) and shows it as a player at the end of the PR
description, in a block between `<!-- infi-pr-video:start -->` and `<!-- infi-pr-video:end -->`
(`out/embed.md` shows it). Later runs replace that block and leave the author's text alone; the
previous description is saved to `out/description.before.md`. Then it creates the PR's **one**
video comment, or updates it in place: a "▶ Watch" link, the QA list, a coverage table, and a
trailer `<!-- infi-pr-video sha=<commit> … video=<url> -->` that `infi-prepare-pr` (or a project's
own PR-prep or release skill) reads. The story and clip scripts ride along, gzipped in a hidden HTML comment
(`<!-- infi-pr-video-source … -->`), so anyone can update the video later. The footer credits the
configured voices.

Only people with access to the repo can play the video (logged out, its link is a 404). GitHub
keeps every upload, and they can't be deleted without GitHub Support, so post only a video you've
checked. Re-running `--post` without a rebuild doesn't upload again. On someone else's PR, ask
before posting: it edits their description.

Without flags, `publish.mjs` only writes `out/embed.md` and `out/comment.md`. If the user asked for
a dry run (no upload / no posting), run it that way and stop.

## Updating after new commits or feedback

Once the PR is out of draft, this runs when the user accepts the refresh offer (see "When").
`status.mjs` tells you exactly what to redo. A push that changes no behaviour needs only a rebuild
(At a glance and the commit label update) and a publish: about two minutes, no new narration, as
long as no line quotes numbers from the diff. For feedback on the video itself ("this scene doesn't
show X"), skip to step 2 and fix just that scene and its clip.

1. Read the new commits (`git log`, `git diff <video sha>..HEAD`).
2. Edit `story.json`: change lines, add a scene for a new change, update `covers` / `skipped`.
   Unchanged lines keep their cached audio.
3. Re-record only the stale clips (`record.mjs --only …`). Base footage stays.
4. `voice.mjs`, `build.mjs`, check the sheet, `publish.mjs --post` (it replaces the video in the
   description and updates the same comment).

On another machine (or for someone else's PR), `publish.mjs --pull` restores `story.json` and the
clip scripts from the PR comment; record all clips, then carry on as above. The clips are code that
gets run, so it only trusts a comment posted by the PR's author or by you.

## Clean up (always)

Stop every server you started, `git worktree remove --force $B` for the base worktree, and make
sure your clips' `cleanup()` removed what they created. Keep an isolated data copy while the PR is
open (updates reuse it) and drop it once the PR is merged. Don't delete
`~/.cache/infi-pr-video/pr-<N>` (updates need it).

## Final reply

- The video (URL, or local path) and its length; the chapters.
- What's real footage and what's a visual; anything you could not show and why.
- Time taken, and whether it was a new video or an update (which clips were re-recorded).
- Whether the comment was posted or updated.
