# Project adapter: `pr-video.config.mjs`

The skill owns the process (story, footage, narration, render, publish). The project owns how its
app runs: where a clip's browser goes, how it signs in, how to start a dev server, which files are
risky. That lives in one ES module at the repository root, so a project adopts the skill by adding
one file and nothing else.

## Where it's found

First hit wins, paths from the repository root:

1. `--config <file>` on any script
2. `$INFI_PR_VIDEO_CONFIG`
3. `.agents/pr-video.config.mjs`
4. `pr-video.config.mjs`

No file is fine: the defaults film a plain `http://localhost:<port>` app with no login.
`node <skill>/scripts/config.mjs` prints what was resolved (file, origin, install and start
commands, voices), and `--get install`, `--get start --port 3112` or `--get origin` print one value
for scripts. Commit the file: base-branch worktrees and teammates need the same settings. It is
plain Node, so keep secrets in `.env` and read them from `process.env`.

## Schema

The module's default export is an object (or a function of `{ repo }` returning one). Every key is
optional; objects merge with the defaults key by key.

| Key | Type | Default | Used by |
| --- | --- | --- | --- |
| `origin` | `({ port, site, server }) => string` | `http://localhost:${port}` | The `origin` every clip gets; `warm.mjs`. `site` is `story.site` or a clip's `meta.site`; `server` is `"pr"` or `"base"`. |
| `admin` | `({ port, site, server }) => string` | `http://localhost:${port}` | The bare host (outside any tenant): clips get it as `admin`; `warm.mjs` loads `@/path` there. |
| `site` | `string` | none | Default `story.site` for multi-tenant apps. |
| `login` | `async ({ page, origin, admin, site, port, expect }) => void` | none (clips' `login()` does nothing) | Clips' `login()` (retried once); `warm.mjs` before the paths behind a login. |
| `helpers` | `({ page, origin, admin, site, port, expect, login }) => object` | none | Merged into every clip's `prepare` / default / `cleanup` arguments, after the built-ins. |
| `dev.install` | `string` | from the lockfile: `pnpm install --frozen-lockfile --prefer-offline`, `npm ci …`, `yarn install --frozen-lockfile`, `bun install --frozen-lockfile` | Installing a base-branch worktree. |
| `dev.start` | `string` with `{port}` | `PORT={port} <pm> run dev` | Starting a dev server; quoted in `record.mjs` warnings. |
| `warm.paths` | `string[]` | `["/"]` | Always warmed; `--paths` adds more. `@/x` = on `admin`. |
| `warm.authPrefixes` | `string[]` | `[]` | Paths starting with one of these are warmed after `login`. |
| `recorder.headers` | `object` | `{}` | Extra request headers, sent to `localhost` / `*.localhost` only. |
| `recorder.hide` | CSS selector list | `"nextjs-portal,#locatorjs-wrapper"` | Dev overlays hidden (by CSS) from the footage. |
| `recorder.remove` | CSS selector list | the Next.js and LocatorJS overlays that `hide` lists | Client-mounted overlays also removed when they mount. Never a server-rendered element: removing one breaks hydration, so hide it instead. |
| `recorder.timezoneId` | IANA zone | `"UTC"` | Browser time zone (a clip's `meta.timezoneId` wins). |
| `voices.host`, `voices.dev` | `{ id, name, role, settings }` | Veda `ufIE5LzEQaxC6o6nZyLw` (asks, `stability: 0.35`), Wyman `OF8aycveTXJGiYWzf5IN` (explains) | ElevenLabs voice ids; names on captions and in the PR comment footer. Merged per speaker. |
| `ttsModel` | `string` | `"eleven_v4"` | ElevenLabs model (audio tags need a v3+ model). |
| `pronounce` | `[RegExp, string][]` | `[[/\bQA\b/g, "Q-A"]]` | Respellings for speech only. |
| `theme` | `{ accent, accentSoft, dev }` | `#c026d3`, a 12% tint of the accent, `#2e3170` | Accent colour (progress bar, highlights, the host's captions, the click ripple), its tint, and the dev's caption colour. |
| `classify` | object | generic globs | File kinds, diff groups, risky areas, flags (below). |

Environment overrides: `INFI_PR_VIDEO_VOICE_HOST`, `INFI_PR_VIDEO_VOICE_DEV` (voice ids),
`INFI_PR_VIDEO_TTS_MODEL`, `INFI_PR_VIDEO_HOME` (cache folder, default `~/.cache/infi-pr-video`),
`INFI_PR_VIDEO_CHROME` (a `chrome-headless-shell` binary), `INFI_PR_VIDEO_CONFIG`. The ElevenLabs
key comes from `ELEVENLABS_API_KEY`, or `ELEVENLABS` in the repo's `.env` / `.env.local`.

## Example: a plain app

A single-tenant app on `localhost`, public pages, nothing to sign in to. Most of this restates the
defaults; only `warm.paths` and `dev.start` differ.

```js
// pr-video.config.mjs
export default {
  dev: { start: "npm run dev -- --port {port}" },
  warm: { paths: ["/", "/products", "/settings"] },
};
```

## Example: a multi-tenant app with a login and a tRPC helper

Each tenant is a subdomain (`http://<tenant>.localhost:<port>`), the admin UI needs a session
from a dev-only sign-in route, and the app's tRPC API is the quickest way to create and delete
test data off camera. Tailwind and the React Compiler make two extra things worth flagging.

```js
// .agents/pr-video.config.mjs
export default {
  // story.site picks the tenant; this one has realistic demo data.
  site: "demo-tenant",
  origin: ({ port, site }) => `http://${site}.localhost:${port}`,
  admin: ({ port }) => `http://localhost:${port}`,

  // A dev-only route that signs in as an admin and redirects to /admin. A cold server compiles
  // on first hit, hence the long timeouts (the skill retries once on top).
  async login({ page, origin }) {
    await page.goto(`${origin}/dev/login-as-admin`, {
      waitUntil: "domcontentloaded",
      timeout: 120_000,
    });
    await page.waitForURL(/\/admin$/, { timeout: 120_000 });
    await page
      .getByRole("navigation", { name: "Admin sidebar" })
      .waitFor({ timeout: 120_000 });
  },

  // trpc("products.create", { … }) from the page, with its session (after login()).
  helpers: ({ page }) => ({
    async trpc(procedure, input, method = "POST") {
      const res = await page.evaluate(
        async ({ procedure, input, method }) => {
          const body = JSON.stringify({ json: input });
          const r =
            method === "GET"
              ? await fetch(`/api/trpc/${procedure}?input=${encodeURIComponent(body)}`)
              : await fetch(`/api/trpc/${procedure}`, {
                  method: "POST",
                  headers: { "content-type": "application/json" },
                  body,
                });
          const json = await r.json().catch(() => null);
          return {
            ok: r.ok,
            status: r.status,
            data: json?.result?.data?.json ?? null,
            error: json?.error?.json?.message ?? null,
          };
        },
        { procedure, input, method },
      );
      if (!res.ok) throw new Error(`trpc ${procedure} → ${res.status}: ${res.error}`);
      return res.data;
    },
  }),

  dev: {
    install: "pnpm install --frozen-lockfile --prefer-offline",
    start: "PORT={port} pnpm run dev",
  },
  warm: {
    paths: ["/", "/en", "@/preview", "/admin", "/admin/products"],
    authPrefixes: ["/admin"],
  },
  recorder: {
    // The app skips its analytics and cookie banner when it sees this header (local only).
    headers: { "x-disable-tracking": "true" },
    hide: "nextjs-portal,#locatorjs-wrapper,#dev-badge",
    timezoneId: "Europe/Berlin",
  },
  theme: { accent: "#0f766e", accentSoft: "#ccfbf1" },

  classify: {
    // Translation catalogues are generated by an extract step here, so count them apart.
    generated: (defaults) => [...defaults, ["translation catalogs", ["src/locales/**"]]],
    strings: "src/locales/en.json",
    kinds: {
      visual: (defaults) => [...defaults, "src/admin/**", "src/router.tsx"],
    },
    areas: {
      api: (defaults) => [...defaults, "src/server/routers/**"],
      cache: (defaults) => [...defaults, "src/server/cache/**"],
      billing: { label: "Billing", files: ["src/billing/**"] },
    },
    flags: (defaults) => [
      ...defaults,
      [
        "memo",
        "`useMemo` / `useCallback` / `memo` (the React Compiler memoizes)",
        /\b(useMemo|useCallback|memo)\s*\(/,
        ["ui", "logic"],
        "warn",
      ],
      [
        "color",
        "hardcoded Tailwind colours",
        /\b(?:text|bg|border|ring|fill|stroke)-(?:slate|gray|zinc|red|blue|green)-\d{2,3}\b/,
        ["ui"],
        "warn",
      ],
    ],
  },
};
```

Clips in this project then read the way the skill's examples do, with the project's helper:

```js
export async function prepare({ page, origin, login, trpc, fresh }) {
  await login();
  ({ id: productId } = await trpc("products.create", { name: "PR 412 video" }));
  await fresh(`${origin}/admin/products/${productId}`, page.getByRole("heading", { name: "PR 412 video" }));
}
export async function cleanup({ trpc }) {
  if (productId) await trpc("products.delete", { id: productId });
}
```

## File classification (`classify`)

Every value is either a replacement list or a function that gets the defaults and returns the new
list, so a project can extend rather than restate.

- `kinds` (`status.mjs`, clip staleness): `none` (never reaches production: `**/*.md`, `.agents/**`,
  `.claude/**`, `.codex/**`, `.cursor/**`, `docs/**`, `.github/**`, `.vscode/**`, `.gitignore`,
  `.editorconfig`, `LICENSE*`), `tests`, `i18n`, `data` (migrations, Prisma, Drizzle, SQL),
  `visual` (`*.tsx`, `*.jsx`, `*.vue`, `*.svelte`, `*.astro`, `*.html`, styles, `components/**`,
  `pages/**`, `public/**`). Everything else is `server`. First match wins, in that order. A PR
  made only of `none` files needs no video.
- `groups` (the At a glance lines): `tests`, `docs`, `config`, `styles`, `ui` by id.
- `generated`: `[label, globs][]`, counted apart from hand-written lines. Defaults: lockfiles of
  npm, pnpm, yarn and bun (`lockfile`), `**/migrations/**` and `db/migrate/**` (`migration
  files`), snapshot folders (`screenshot baselines`).
- `areas` (the ⚠ risky-area lines): `db`, `api`, `cache`, `auth`, `jobs` by id, replaced or
  extended; a new id with `{ label, files }` adds an area.
- `flags`: `[id, label, RegExp, groups, "warn" | "info"][]` checked against added lines. Defaults:
  `any`, lint/type suppressions, `.only`, skipped tests, TODO/FIXME, `console.log`.
- `strings`: the source-language catalogue (a path or a list) whose keys are counted as new,
  reworded or removed strings. Default: the first changed of `locales/en.json`,
  `src/locales/en.json`, `i18n/locales/en.json`, `messages/en.json`,
  `public/locales/en/translation.json`.

## Data isolation (optional, project-provided)

The rule doesn't change between projects: **never migrate, push to, reset or edit shared local
data**. Clips create their own records (`PR <N> video …`) and delete them in `cleanup()`.

When the shared local database lags this branch's schema (the app errors on a missing column), the
fix is a throwaway copy for this PR, never a migration of the shared one. The skill ships no
database script, because every stack does this differently; write the project's recipe here or in
its agent docs so the next run can follow it. A recipe for Prisma with Postgres in Docker:

```bash
DB=$(node -e 'console.log(new URL(process.env.DATABASE_URL).pathname.slice(1))')   # with .env loaded
COPY="${DB}_prv<N>"
C=$(docker ps --filter publish=5432 --format '{{.Names}}' | head -1)
# Does the shared DB lack anything this branch needs? (Only additions matter.)
pnpm exec prisma migrate diff --from-url "$DATABASE_URL" --to-schema-datamodel prisma/schema.prisma --script \
  | grep -E 'CREATE TABLE|ADD COLUMN|CREATE TYPE|ADD VALUE'
# If so, copy it and push this branch's schema onto the copy only:
docker exec $C createdb -U postgres "$COPY"
docker exec $C sh -c "pg_dump -U postgres -d $DB | psql -q -U postgres -d $COPY"
COPY_URL=$(node -e 'const u=new URL(process.env.DATABASE_URL);u.pathname="/'"$COPY"'";console.log(u.href)')
DATABASE_URL="$COPY_URL" pnpm exec prisma db push --skip-generate --accept-data-loss
# Start the PR's dev server (and the base server) with DATABASE_URL="$COPY_URL" in front.
# After the PR merges: docker exec $C dropdb -U postgres --if-exists --force "$COPY"
```

`db push` doesn't create Postgres extensions the migrations create (`CREATE EXTENSION`); create
them on the copy first. If rows left by other branches block a new required column, empty that
table in the copy (it's yours) and push again. Keep the copy while the PR is open: updates reuse it.

## Prerequisites

- **Node 20+**, `git`, `lsof` (finds which checkout serves a port), and **`gh`** signed in to the
  repository's host.
- **`ffmpeg` and `ffprobe`** on `PATH` (assembling clips, contact sheets, the final encode).
- **Playwright**, resolved from the repository root, not from the skill's folder: the project's
  `@playwright/test` (or `playwright`) dev dependency. Without one, install it next to the skill:
  `npm i --prefix <skill folder> @playwright/test`. `status.mjs`, `diffstats.mjs`, `config.mjs`
  and `publish.mjs` don't need it.
- **`chrome-headless-shell`**, found in Playwright's or Puppeteer's browser cache:
  `npx playwright install chromium-headless-shell` (or `npx givemotion install`), or point
  `INFI_PR_VIDEO_CHROME` at one. Headless Google Chrome drops the bottom of screencasts, so it
  isn't used.
- **givemotion** renders the composition: `build.mjs` runs `npx -y givemotion@0.1.8 render`, so
  the first build needs network access to fetch it.
- **ElevenLabs**: `ELEVENLABS_API_KEY` (or `ELEVENLABS` in the repo's `.env`), and a model that
  understands audio tags (`eleven_v4` by default). Narration is cached by voice, model, settings
  and text in `~/.cache/infi-pr-video/tts`, so an update only pays for changed lines.
