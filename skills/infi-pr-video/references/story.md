# story.json

The whole video is this file. `build.mjs` turns it into the composition; you never edit the HTML.

```jsonc
{
  "pr": 412,
  "title": "Prices show in *your* currency", // *word* = accent colour
  "ticket": "SHOP-87", // optional: shown next to the PR number
  "branch": "fix/shop-87-price-currency",
  "stats": {
    "author": "octocat",
    "files": 9,
    "additions": 120,
    "deletions": 48,
  },
  "site": "", // optional: the tenant the clips open, for multi-tenant apps (config `origin` uses it)
  "port": 3111, // your dev server (PR branch)
  "basePort": 3112, // optional: the base server (merge base with the PR's base) for "before" clips
  "liveHost": "", // the site's public domain: shown in the URL bar, and
  // replaces localhost URLs inside the footage
  // What users, admins or devs will notice. Written first, before any scene: each one is shown
  // in a scene, or says why it can't be (it goes under "Still to verify" in the PR comment).
  "outcomes": [
    { "what": "German visitors see prices in euros", "shown": "fix" },
    {
      "what": "Safari shows the same format",
      "notShown": "the recorder runs Chromium",
    },
  ],
  // Optional: where the video and the PR description disagree, or a known limitation. Shown
  // under "Heads-up" at the top of the PR comment.
  "caveats": [],
  // Optional: a PR that does several separate things, one entry per thing, in telling order.
  // `files` (globs) sizes each part on the map. Scenes say which part they belong to with `part`.
  "parts": [
    // { "id": "currency", "name": "Local prices", "what": "every visitor sees their own currency", "files": ["src/pricing/**"] }
  ],
  "scenes": [
    /* in order, see below */
  ],
  "skipped": [
    { "files": ["e2e/**"], "why": "e2e specs for the new behaviour" },
  ],
}
```

## Every scene

```jsonc
{
  "id": "problem", // unique, short
  "type": "footage", // see the types below
  "chapter": "The problem", // chapter name (top right, PR comment). Same name = same chapter
  "part": "currency", // optional: which of story.parts this scene tells (numbered in the chapter)
  "covers": ["src/components/Price.tsx"], // files this scene explains (globs ok)
  "lines": [
    {
      "who": "host",
      "say": "[bright, intrigued] Wait, really? [upbeat, curious] So who saw the wrong price?",
    },
    {
      "who": "dev",
      "say": "[dry] Everyone outside the US. [short pause] Dollars, every time.",
      "at": "mark:opened",
    },
  ],
  "hold": 0.5, // optional extra seconds at the end
}
```

The scene lasts as long as its lines (and its footage), so pacing follows the voice.
A line's `at` makes it wait for a moment: `"mark:<name>"` (footage scenes) or a number of
seconds into the scene. Times elsewhere also take `"word:<word>"`: when that word is spoken in
this scene. If both voices say it ("look like _now_?" … "_Now_, a ring"), the build warns and takes
the first; write `"word:Now#2"` for the second.

Footage plays in real time: a line waits for its mark, but the footage never waits for a line.
If a line needs to sit over a moment (a state, a result), make that moment last in the clip
(a longer `rec.wait` after the mark) rather than hoping the voice fits. Check `out/timeline.json`:
each line's start and end should fall between the marks it talks about.

## Scene types

| type        | fields                                                                                                                                                                                                                                                                                                                                         | use it for                                                                     |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `title`     | `kicker?`, `title?` (defaults to story title), `subtitle?`                                                                                                                                                                                                                                                                                     | The hook. First scene.                                                         |
| `map`       | `heading?` (defaults to story title), `kicker?`, `at?` (array, one time per part). Draws `story.parts` as numbered cards with each part's measured size                                                                                                                                                                                        | First scene of a PR that does several things, instead of `title`.              |
| `lanes`     | `heading?`, `unit?`, `groups: [{ label, tone?, total?, lanes: [{ label, from, to, note?, tone? }] }]`, `at?` (one time per group), `caption?`                                                                                                                                                                                                  | Work on a time axis: one after another vs side by side, a request waterfall.   |
| `footage`   | `clip`, `tone?` (`before`/`after`/`neutral`), `label?`, `url?`, `from?`/`to?` (mark name or seconds), `rate?` (e.g. 1.5), `focus?`, `endsStill?` (`true` when the clip ends on a finished result, so narration may run on over its last frame)                                                                                                 | Real app. Each visible change.                                                 |
| `compare`   | `before`, `after` (clip id, or `clip/still` for a `rec.still()` PNG), `layout?` (`sweep` default, or `side`), `labels?`, `at?`, `split?` (0–100, where the divider stops), `from?` (seconds or `"mark:name"`, looked up in each clip: where both clips start), `focus?` (`{ box: "mark.key", clip?, zoom? }`: zoom both sides onto it), `url?` | Visual tweaks: same screen, before vs after. Close-up stills fill the window.  |
| `gallery`   | `items: [{ label, after, before? }]` (2–6; `clip/still` refs, ideally `crop` close-ups), `heading?`. Wide stills (cards, rows) stack before above after; `build.mjs` warns when one shows too small to read                                                                                                                                    | The same change in several places: each place's before → after, or just after. |
| `code`      | `file`, `code` (`+ `/`- ` line prefixes = diff), `focus?` (`"3-5,8"`), `caption?`, `at?`                                                                                                                                                                                                                                                       | How it works. Simplify: 5–12 lines, the idea not the diff.                     |
| `api`       | `method`, `url`, `request?`, `status`, `statusText?`, `ms?`, `response`, `note?`, `at?`                                                                                                                                                                                                                                                        | API routes, RPC calls, webhooks: a Postman-style request → response.           |
| `flow`      | `nodes` (3–5 labels), `heading?`, `highlight?` (index), `caption?`, `at?` (array, one per node)                                                                                                                                                                                                                                                | Order of events, data flow, before/after logic.                                |
| `impact`    | `changed: [{name, note}]`, `untouched?: [string]`                                                                                                                                                                                                                                                                                              | What it touches.                                                               |
| `summary`   | `heading?`, `startWith?` (the file a reviewer should open first, when it is not the biggest one)                                                                                                                                                                                                                                               | The diff at a glance, measured from git. Just before the checklist.            |
| `checklist` | `items` (3–5): `"text"` or `{ text, detail?, part? }`; `before?` (prerequisites); `heading?` (`"Try it"` for developer tooling)                                                                                                                                                                                                                | What to test. Last scene.                                                      |
| `chart`     | `heading`, `bars: [{label, value, tone?}]` (`tone: "after"` = accent), `unit?`, `caption?`                                                                                                                                                                                                                                                     | Numbers: bundle size, query count, timings. Label the scope.                   |
| `cards`     | `heading`, `points` (2–4)                                                                                                                                                                                                                                                                                                                      | Anything else: context, a decision and its reason.                             |

The `summary` scene draws itself from git: lines by kind (generated files apart), tests, risky
areas (schema, API, caching and routing, auth, jobs, dependencies, env vars), patterns in the added
lines (`any`, `useMemo`, suppressions, `.only`, TODOs, `console.log`, hardcoded colours) and where
to start. `status.mjs` prints the same list. All of it appears within a second and the scene lasts
8–10 s. Give it one or two of the dev's lines on what changes how someone reviews ("mostly UI,
tested, nothing near the API"), never the numbers themselves (they're on screen, and they change
with every push, which would re-voice the line). No question leading into it. If anything shows
⚠, say why it's fine or what to check. Set `startWith` when the biggest file isn't the heart of
the change (a rename across 30 files, a new hook that everything else calls).

### What to test (`checklist`)

Each item is something to do **and what should happen**: "Open a product page in a de-DE browser →
the price shows in euros", not "check the price". Riskiest first, and the narration covers
the riskiest. Put setup in `before` (a VPN, a feature flag, an account with a paid plan): it
shows under the heading and opens the PR comment's list. `detail` (which account, which locale, an
exception like "Safari rounds differently") goes only in the comment, under its item. In a multi-part
PR, tag items with `part`. All items arrive within ~2.5 s and stay up at least 5 s.

### Several things in one PR (`parts` + `map`)

When a PR does two or more separate things, say so before anything else: list them in
`story.parts`, open with a `map` scene, and tag each scene with its `part` (the chapter shows
"1 · Local prices · Demo"). Then tell each part as its own short story, problem → change, in the
order of the map. Shared scenes (At a glance, the test list) come once, at the end. A small extra
(a drive-by fix, a rename) is not a part: put it in one "Also in this PR" `cards` scene.

### Time on an axis (`lanes`)

```jsonc
{
  "type": "lanes",
  "heading": "Getting a PR ready",
  "unit": "min",
  "groups": [
    {
      "label": "By hand, one after another",
      "lanes": [
        { "label": "CI", "from": 0, "to": 8 },
        { "label": "Code review", "from": 8, "to": 16 },
      ],
    },
    {
      "label": "With the new script",
      "tone": "after",
      "lanes": [
        { "label": "CI", "from": 0, "to": 8 },
        { "label": "Code review", "from": 0, "to": 8 },
      ],
    },
  ],
  "at": [0, "word:script"],
  "caption": "CI: median of recent PR runs",
}
```

Bars draw in time order, so sequential work visibly waits and parallel work starts together. Each
group's total appears when its last bar ends (`total` overrides it, e.g. `"≈ 10 min"`). Use real
numbers and say where they come from in the `caption`.

### focus (footage only): zoom, ring and note

```jsonc
"focus": [
  { "box": "opened.price", "at": "word:euros", "hold": 3, "text": "Now in *euros*" },
  { "box": "saved.toast", "at": "mark:saved", "until": "word:done", "zoom": 1 }
]
```

- `box`: `<mark>.<key>` from the clip (`rec.mark("opened", { box: { grid: locator } })`).
- `at`: when to start (default: just after the clip starts). It stays until the next focus or until
  the narration ends; `hold` (seconds) or `until` (a time) end it sooner.
- `zoom`: `"fit"` (default) keeps the whole box in view, so a wide, short box (a notice, a toolbar)
  barely zooms; pass a number (up to 2.4) to go closer and crop its sides. `1` is just a ring.
- `align: "left"`: keep the start of the box in view rather than its middle. For long lines
  (terminal output, table rows) zoomed with a number: a centred zoom cuts off where each line
  begins.
- `text`: a short note placed beside the ring, never on top of it.
- `dim`: the rest of the frame is shaded slightly (default). Use `dim: false` whenever the change
  is itself an overlay, shade, colour or loading state, or the shading reads as part of it.

One idea per focus; 1–3 per scene. Zoom only onto what the line is talking about.

**Dense UI** (an admin panel, an editor, a data table): at full size it's unreadable in a 1280 px
window. Keep a focus on the panel or row being discussed for most of the scene, chaining them
(`until` one, `at` the next), and show the whole screen only briefly, for orientation.

## Writing the conversation

- **The first spoken line is the problem**: what was wrong or missing, and for whom. Not the PR
  number or title, which are on screen ("Four twelve!" wastes the first five seconds).
  For a PR that does several things, the first lines name them: "Two things change for you…".
- **The host (`host`, Veda by default)** is a curious reviewer or QA person. She asks only what
  uncovers a consequence or a risk ("does that hit cached pages too?", "what if the account has no
  plan?"), never to lead into the next scene ("So what changed?", "How big is it?"). She can sit
  out whole scenes; a scene that is the dev alone is fine. **She sounds upbeat and engaged**, like a
  colleague who's
  genuinely interested, never flat. A bare four-word question comes out low and downbeat whatever
  its tag, so give her lines something to perform: a short reaction before the question ("Oh,
  nice. So why doesn't it just run it by itself?", "Ooh, okay. And if someone pushes again?"), and
  a tag written as a direction for each part:
  `[bright, genuinely intrigued] Oh, nice. [upbeat, curious] So why…`. Others that work:
  `[amused, knowing]`, `[playful, teasing]`, `[interested, quick]`. Never `[dry]` or a lone
  `[curious]` for her; those are the dev's register. Her voice also runs at a lower stability
  (config `voices.host.settings`), so she follows her tags more closely. **The dev (`dev`, Wyman by
  default)** explains, calmly, concretely, with a dry joke now and then. He did the work, so he
  says "we". A project that configures other voices keeps these two roles; the names on the
  captions and in the PR comment follow the config.
- **Developer-facing changes** (skills, scripts, CI, tooling) talk to the devs who'll use them:
  "you push, and while CI runs, the review and the video run too". Say what it saves them and
  how to start, not how it's built.
- Lines are short: one thought each, 6–20 words. Spoken English, contractions, no file paths read
  aloud (show them on screen instead), no "as you can see".
- Every line starts with an **audio tag** and changes tag where the feeling changes:
  `[curious]`, `[surprised]`, `[dry]`, `[warm]`, `[matter-of-fact]`, `[upbeat]`, `[thoughtful]`,
  `[laughs]`, `[short pause]`. A tag can be a direction with a comma, such as
  `[bright, genuinely intrigued]`. CAPITALS stress a word, `...` slows down.
- Say the numbers and names a tester needs (locales, screen names, which page), not internal ones.
- Honest scope: if something isn't covered or is a known gap (the PR description often says), say it.
- **Check the story against the PR description**: which account or tenant to test on, extra steps,
  browser exceptions, known limitations. If the video says something else, fix the video, or
  explain the difference in `caveats`.
- Rough length: 15–25 s per visible change, 20–30 s for a card-only PR, never padding.

## Example (abridged)

```json
{
  "pr": 412,
  "title": "Prices show in *your* currency",
  "port": 3111,
  "liveHost": "shop.example.com",
  "outcomes": [
    { "what": "German browsers see prices in euros", "shown": "fix" },
    {
      "what": "en-GB sees pounds",
      "notShown": "one locale on camera is enough; test item 2 checks it"
    },
    { "what": "Safari shows the same format", "notShown": "the recorder runs Chromium" }
  ],
  "scenes": [
    {
      "id": "hook",
      "type": "title",
      "subtitle": "Local prices for every visitor, even on cached pages.",
      "lines": [
        {
          "who": "dev",
          "say": "[matter-of-fact] On cached product pages, everyone saw prices in dollars. Even in Berlin."
        },
        {
          "who": "host",
          "say": "[surprised, amused] Oh no. [upbeat, curious] So German shoppers did the maths themselves?"
        }
      ]
    },
    {
      "id": "problem",
      "type": "flow",
      "chapter": "The problem",
      "heading": "Before: the server guessed the currency",
      "nodes": [
        "Browser sends Accept-Language",
        "CDN drops it from the cache key",
        "Server renders the price",
        "Dollars, for everyone"
      ],
      "highlight": 1,
      "covers": ["src/server/locale.ts", "src/middleware.ts"],
      "lines": [
        {
          "who": "dev",
          "say": "[matter-of-fact] Before, the server picked the currency from your language header..."
        },
        {
          "who": "dev",
          "say": "[dry] but cached pages never see that header. So everyone got dollars."
        },
        {
          "who": "host",
          "say": "[interested, quick] Hmm, okay. [upbeat, curious] And the server can't just ask?"
        }
      ]
    },
    {
      "id": "fix",
      "type": "footage",
      "clip": "price-de",
      "tone": "after",
      "chapter": "The fix",
      "label": "de-DE browser",
      "covers": ["src/components/Price.tsx", "src/pricing/**"],
      "focus": [
        {
          "box": "server.price",
          "at": "mark:server",
          "until": "mark:hydrated",
          "zoom": 2.2,
          "text": "Server HTML: *neutral* price"
        },
        {
          "box": "hydrated.price",
          "at": "mark:hydrated",
          "zoom": 2.2,
          "text": "After loading: *euros*"
        }
      ],
      "lines": [
        {
          "who": "dev",
          "say": "[upbeat] Now the server always sends the same page, so the cache is the same for everyone."
        },
        {
          "who": "dev",
          "say": "[matter-of-fact] Then the page reads your browser's language... and the price switches to euros.",
          "at": "mark:hydrated"
        }
      ]
    },
    {
      "id": "glance",
      "type": "summary",
      "startWith": "src/pricing/useVisitorCurrency.ts",
      "lines": [
        {
          "who": "dev",
          "say": "[matter-of-fact] For the review: one new hook, tested for both locales, nowhere near the API or the cache."
        }
      ]
    },
    {
      "id": "qa",
      "type": "checklist",
      "chapter": "What to test",
      "before": ["Chrome or Firefox (Safari is in the notes)"],
      "items": [
        {
          "text": "Open a cached product page in a *de-DE* browser → the price shows in *euros*",
          "detail": "Safari reports the OS region, not the language; check it shows euros there too."
        },
        "Switch the browser to *en-GB* and reload → *pounds*",
        "Open the cart → the total uses the same currency as the product page"
      ],
      "lines": [
        {
          "who": "dev",
          "say": "[warm] The cached page from a German browser is the one to try first."
        },
        {
          "who": "host",
          "say": "[playful, teasing] Ooh, and Safari? [laughs]"
        },
        { "who": "dev", "say": "[dry] Probably fine. That's in the notes." }
      ]
    }
  ],
  "skipped": [{ "files": ["e2e/**"], "why": "e2e spec for the currency switch" }]
}
```
