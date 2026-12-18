# Clips

A clip is one short take of the real app: `~/.cache/infi-pr-video/pr-<N>/clips/<id>.mjs`.
`record.mjs` opens a clean 1440×900 browser at 2x, runs `prepare` off camera, records the default
export, then always runs `cleanup`. Output: `footage/<id>/footage.mp4`, `events.json` (marks and
boxes), `sheet.jpg` (a frame per mark: **look at it**), `meta.json`.

Code several clips share (staging data, a login step) goes in a helper whose name starts with `_`,
such as `clips/_stage.mjs`, imported with `import { stage } from "./_stage.mjs"`. Helpers aren't
clips, and editing one makes every clip stale.

```js
// clips/price-de.mjs
export const meta = {
  server: "pr", // "pr" = your branch (port), "base" = the PR's base branch (basePort)
  locale: "de-DE", // browser language
  // timezoneId: "Europe/Berlin", // default: config recorder.timezoneId (UTC)
  covers: ["src/components/Price.tsx", "src/pricing/**"], // changes here make the clip stale
  // site: "<tenant id>",     // multi-tenant apps only, if not story.site
};

// Off camera: navigate, log in, create data, wait for the page to settle.
export async function prepare({ page, origin, login, expect }) {
  await page.goto(`${origin}/products/espresso-grinder`);
  await expect(page.getByRole("button", { name: "Add to cart" })).toBeVisible();
}

// On camera. Route every action through rec so the cursor visibly travels.
export default async function ({ page, rec, expect }) {
  await rec.wait(500); // let the viewer land
  await rec.click(page.getByRole("button", { name: "Add to cart" }));
  const cart = page.getByRole("dialog", { name: "Cart" });
  await expect(cart).toBeVisible();
  await rec.hover(cart.getByRole("heading").first()); // park the cursor off what the zoom is on
  await rec.mark("opened", {
    box: { cart, price: cart.getByTestId("line-price").first() },
  });
  await expect(cart.getByTestId("line-price").first()).toHaveText(/€/); // the claim, proven
  await rec.still("cart"); // PNG for a compare scene
  await rec.wait(1200); // hold the result
}

// Always runs, even after a failure: delete what you created.
export async function cleanup({ page, origin }) {}
```

## The recorder (`rec`)

| call                                              | does                                                                                                             |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `rec.click(locator, { mark? })`                   | glide to it, ripple, click (optionally mark at the click)                                                        |
| `rec.hover(locator)` / `rec.moveTo(x, y)`         | glide without clicking                                                                                           |
| `rec.fill(locator, text)` / `rec.type(text)`      | click a field and type like a person                                                                             |
| `rec.scrollTo(locator)`                           | smooth-scroll it to the middle of the viewport                                                                   |
| `await rec.mark(name, { box: { key: locator } })` | a moment the story can sync to (`mark:name`) and zoom onto (`name.key`); `[a, b]` boxes the area around both     |
| `await rec.offCamera(async () => …)`              | do something the viewer shouldn't sit through (navigation, compile, a save round-trip); it's cut out of the clip |
| `await rec.still(name, { crop?, pad? })`          | 2x PNG for `compare`/`gallery`: the viewport, or a close-up of the `crop` locator                                |
| `rec.wait(ms)`                                    | hold. Use it for pacing the viewer needs, not to wait for the app (use `expect`)                                 |

Helpers passed in: `page`, `origin` (from the project config; `http://localhost:<port>` by
default, `http://<site>.localhost:<port>` in a multi-tenant setup), `admin` (the bare host, for
pages outside any tenant; the same as `origin` by default), `site`, `port`, `expect`
(Playwright's), `login()` (the project's sign-in from the config; retries once if a cold server
reloads the page, does nothing when the project has no login), `fresh(url, ready?)` (opens a page
you just created or published, reloading while a dev cache still serves the old 404 or content;
`ready` is a locator that must be visible) and `hold(pattern)`, which holds matching requests until
you call the function it returns, so a loading state stays on screen:
`const release = await hold("**/api/search**")` … `release()`.

Plus whatever the project's config adds with `helpers` (see `adapter.md`): typically an `api()` or
`trpc()` call that runs from the page with its session, or a `seed()` function. Use those in
`prepare` and `cleanup`.

Localhost URLs the page shows as text or in inputs (an address field, link settings, …)
are rewritten to `https://<story.liveHost>`, or cut down to the path when there's no `liveHost`.

### Your own data, ready on screen

Create data with a project helper or a plain request in `prepare` (seconds, no clicking on
camera), delete it in `cleanup`. `page.request` shares the page's cookies, so it works after
`login()` for any JSON API; a project helper (`api`, `trpc`) is shorter where the config has one.

```js
const name = `PR 412 video ${Date.now().toString(36)}`;
let productId;

export async function prepare({ page, origin, login, fresh, expect }) {
  await login();
  const res = await page.request.post(`${origin}/api/products`, {
    data: { name, price: 1990, currency: "EUR" },
  });
  expect(res.ok()).toBeTruthy();
  ({ id: productId } = await res.json());
  // A dev server may still serve the old 404 for a page that didn't exist a moment ago; fresh()
  // reloads until something in it shows.
  await fresh(`${origin}/admin/products/${productId}`, page.getByRole("heading", { name }));
  await expect(page.getByRole("form", { name: "Product settings" })).toBeVisible();
}

export async function cleanup({ page, origin }) {
  if (!productId) return;
  await page.request.delete(`${origin}/api/products/${productId}`);
}
```

## Rules

- **One idea per clip, 5–20 s.** Several short clips beat one long one: they cut and re-record
  independently, and only stale ones are redone on updates.
- **End on the proof**: an `expect()` on the thing the narration claims, then hold ~1 s. Prove
  what's _on screen_: `toBeVisible()`, `toHaveText()`, `toHaveCSS("opacity", "1")`, never
  `toBeAttached()`, which passes for screen-reader text and invisible or fading overlays. If the
  change is a transient state (a veil, a toast, a delay), `expect` it visible before you `mark` it.
- **No loading on camera.** Navigate in `prepare` or inside `rec.offCamera`. Warm the dev server
  first (`warm.mjs`, SKILL step 2) so the first compile doesn't land in a clip. Don't film spinners
  unless the spinner is the change (then `hold()` the request so it stays put).
- **Let animations finish before you act or mark.** Panels slide, lists smooth-scroll, dialogs
  fade: `expect` the end state (the element in view, `toBeInViewport()`), then `rec.wait(300)`.
  Clicking mid-scroll misses; marking mid-animation zooms onto the wrong place.
- **Dense screens need zoom.** At 1440 px an admin panel's or editor's text is tiny in the video.
  Mark boxes for the panel or row you talk about and keep a `focus` on them for most of the scene.
- **Waits**: `waitUntil: "load"` plus an `expect` on what you need. Never `networkidle`: the dev
  server's HMR socket keeps the network busy and it hangs.
- **Small things** (an icon, a badge): `rec.still(name, { crop: locator })` for a close-up, or a
  `focus` zoom in the story. Never crop by hand. **Anything that moves** (a spinner, an animation, a
  transition) needs the clip with a `focus` zoom: a still freezes it. For a spinner, `hold()` the
  request for the whole clip and do the typing off camera, so the clip opens on it already turning.
- **Mark everything the story points at**, with boxes for what it zooms onto.
- **Park the cursor beside what you zoom onto** before you mark it (`rec.hover()` a heading or
  label next to it). After a click the pointer sits on the thing you clicked, and a zoom
  magnifies it over the very text the scene is about.
- **Changes that only happen after the page loads** (the client reorders, hides or swaps what the
  server rendered): film the server's version first. In `prepare`, hold the client bundle (for
  Next.js `release = await hold(/\/_next\/static\/chunks\/.*\.js(\?|$)/)`; for Vite, the
  entry module), then `page.goto(url, { waitUntil: "domcontentloaded" })` and `expect` the server's
  state. On camera, mark it, then call `release()` inside `rec.offCamera` (dev hydration takes
  seconds; production's a moment), `expect` the new state and mark that. Call `release()` in
  `cleanup` too.
- **Bugs that only happen behind the CDN** (a cached page serving one visitor's variant to
  everyone) can't be filmed as before footage: the dev server renders every request with the real
  headers, so the base branch looks right locally. Tell the problem with a `flow` scene instead.
- **Data**: local data is often shared by every checkout. Never migrate, reset, or change
  existing records or settings. Create what you need (named `PR <N> video …`), use it, and delete
  it in `cleanup()`. Prefer views that need no data at all: a component preview or Storybook
  story, a style-guide page, a public page on the demo account the adapter names.
- **Dense panels**: settings are often grouped in collapsible sections; expand the one you need
  off camera, or on camera if opening it is part of the story.
- **Selectors**: copy them from the PR's e2e specs and the project's e2e helpers; use roles and
  labels, not CSS.
- **Locale**: set `meta.locale` when the change depends on the browser language.
- **Third-party widgets** (payments, maps, embeds) may need a VPN, a key or a public domain on
  localhost; if one doesn't load, film up to it and say so instead of debugging it.
- **Before footage** (`server: "base"`): the same script against the PR's base branch. Keep
  before/after clips identical except for the server, so a compare lines up.
- **Clean-up**: `record.mjs` presses Escape twice before `cleanup()` so an open dialog doesn't
  swallow its clicks; prefer an API call over clicking in `cleanup()` anyway.

## When a clip fails

`record.mjs` prints the error and saves `failed-<id>.png`. Look at it. If `fresh()` gives up on a
page you just created (a dev cache can keep serving its 404 for minutes), restart the dev server.
A timeout usually means a selector or a compile; an assertion failure may mean the change doesn't
do what the story says: check before "fixing" the clip. Re-run just that clip with `--only <id>`.
