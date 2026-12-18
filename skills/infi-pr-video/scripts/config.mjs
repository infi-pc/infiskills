// The project's settings: node config.mjs [--port 3111] [--site <id>] [--get <key>] [--config <file>]
//
// Without flags it prints the resolved settings (which file was read, the origin a clip opens,
// the install and dev-server commands, the voices). `--get install` or `--get start --port 3112`
// prints just that command, for scripts: `sh -c "$(node config.mjs --get start --port 3112)"`.
//
// Lookup order, first hit wins (all paths from the repository root):
//   1. --config <file>
//   2. $INFI_PR_VIDEO_CONFIG
//   3. .agents/pr-video.config.mjs
//   4. pr-video.config.mjs
// No file is fine: the defaults film a plain http://localhost:<port> app with no login.
// The schema and full examples are in references/adapter.md.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { pathToFileURL, fileURLToPath } from "node:url";

const git = (argv, cwd) => {
  try {
    return execFileSync("git", argv, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return null;
  }
};

/** The repository root (the scripts run from it), or the working directory outside a repo. */
export const REPO = git(["rev-parse", "--show-toplevel"]) || process.cwd();

export const CONFIG_FILES = [
  ".agents/pr-video.config.mjs",
  "pr-video.config.mjs",
];

function configFile(argv = process.argv.slice(2)) {
  const i = argv.findIndex((x) => x === "--config" || x.startsWith("--config="));
  const flag =
    i < 0 ? null : argv[i].includes("=") ? argv[i].split("=")[1] : argv[i + 1];
  const named = flag || process.env.INFI_PR_VIDEO_CONFIG;
  if (named) {
    const file = path.resolve(REPO, named);
    if (!fs.existsSync(file)) throw new Error(`No config file at ${file}`);
    return file;
  }
  return (
    CONFIG_FILES.map((f) => path.join(REPO, f)).find((f) => fs.existsSync(f)) ||
    null
  );
}

/** The package manager, from the lockfile at the repository root. */
export function packageManager(repo = REPO) {
  const has = (f) => fs.existsSync(path.join(repo, f));
  if (has("pnpm-lock.yaml")) return "pnpm";
  if (has("bun.lock") || has("bun.lockb")) return "bun";
  if (has("yarn.lock")) return "yarn";
  return "npm";
}

const INSTALL = {
  pnpm: "pnpm install --frozen-lockfile --prefer-offline",
  bun: "bun install --frozen-lockfile",
  yarn: "yarn install --frozen-lockfile",
  npm: "npm ci --prefer-offline --no-audit --no-fund",
};

/**
 * Two voices, podcast style: the host asks what a reviewer would ask, the dev answers. The ids
 * are ElevenLabs voices; `settings` overrides voice.mjs's defaults for one voice (the host's lower
 * stability makes her follow her tags more, so short questions don't come out flat).
 */
export const DEFAULT_VOICES = {
  host: {
    id: "ufIE5LzEQaxC6o6nZyLw",
    name: "Veda",
    role: "asks",
    settings: { stability: 0.35 },
  },
  dev: { id: "OF8aycveTXJGiYWzf5IN", name: "Wyman", role: "explains" },
};

export const DEFAULTS = {
  /** Where a clip's `origin` points. `site` is story.site (or a clip's meta.site), if any. */
  origin: ({ port }) => `http://localhost:${port}`,
  /** The bare host (no tenant): clips get it as `admin`, warm.mjs uses it for `@/…` paths. */
  admin: ({ port }) => `http://localhost:${port}`,
  /** The default story.site, for multi-tenant apps. */
  site: undefined,
  /** Optional: async ({ page, origin, admin, site, port, expect }) => sign in. */
  login: undefined,
  /** Optional: ({ page, origin, admin, site, port, login, expect }) => extra clip helpers. */
  helpers: undefined,
  dev: {
    /** Install dependencies in a fresh worktree. Default: from the lockfile. */
    install: undefined,
    /** Start the dev server on {port}. Default: `PORT={port} <pm> run dev`. */
    start: undefined,
  },
  warm: {
    /** Paths warm.mjs always loads (origin-relative; `@/x` = on the admin host). */
    paths: ["/"],
    /** Paths starting with one of these are loaded after login(). */
    authPrefixes: [],
  },
  recorder: {
    /** Extra request headers, sent to localhost only (never cross-origin). */
    headers: {},
    /** Dev overlays kept out of the footage (CSS selectors), hidden by CSS. */
    hide: "nextjs-portal,#locatorjs-wrapper",
    /**
     * Client-mounted overlays also removed when they mount (they rewrap themselves). Never list a
     * server-rendered element here: removing it breaks hydration. Hide it instead. Default: the
     * known client-mounted ones (Next.js's, LocatorJS's) that `hide` lists.
     */
    remove: undefined,
    timezoneId: "UTC",
  },
  voices: DEFAULT_VOICES,
  ttsModel: "eleven_v4",
  /**
   * Words the voices get wrong, respelled for speech only (captions keep the original). Add one
   * only after hearing it wrong: each respelling changes the cache key of every line containing it.
   */
  pronounce: [[/\bQA\b/g, "Q-A"]], // "QA" and "Q.A." both come out as "Q and A"
  /** accentSoft defaults to a tint of the accent. */
  theme: { accent: "#c026d3", accentSoft: undefined, dev: "#2e3170" },
  /** File classification overrides: see references/adapter.md and lib.mjs / diffstats.mjs. */
  classify: {},
};

const isObj = (x) => x && typeof x === "object" && !Array.isArray(x);

function merge(base, over) {
  if (!isObj(over)) return over === undefined ? base : over;
  const out = { ...base };
  for (const [k, v] of Object.entries(over))
    out[k] = isObj(v) && isObj(base?.[k]) && k !== "voices" ? merge(base[k], v) : v;
  return out;
}

async function load() {
  const file = configFile();
  let user = {};
  if (file) {
    const mod = await import(pathToFileURL(file).href);
    user = mod.default ?? mod.config ?? {};
    if (typeof user === "function") user = await user({ repo: REPO });
  }
  const cfg = merge(DEFAULTS, user);
  // Voices merge per speaker, so a config can rename one voice and keep the other.
  cfg.voices = {
    host: { ...DEFAULT_VOICES.host, ...user.voices?.host },
    dev: { ...DEFAULT_VOICES.dev, ...user.voices?.dev },
  };
  if (process.env.INFI_PR_VIDEO_VOICE_HOST)
    cfg.voices.host.id = process.env.INFI_PR_VIDEO_VOICE_HOST;
  if (process.env.INFI_PR_VIDEO_VOICE_DEV)
    cfg.voices.dev.id = process.env.INFI_PR_VIDEO_VOICE_DEV;
  if (process.env.INFI_PR_VIDEO_TTS_MODEL)
    cfg.ttsModel = process.env.INFI_PR_VIDEO_TTS_MODEL;
  const CLIENT_MOUNTED = ["nextjs-portal", "#locatorjs-wrapper"];
  cfg.recorder.remove ??= String(cfg.recorder.hide || "")
    .split(",")
    .map((x) => x.trim())
    .filter((x) => CLIENT_MOUNTED.includes(x))
    .join(",");
  const pm = packageManager();
  cfg.packageManager = pm;
  cfg.dev.install ||= INSTALL[pm];
  cfg.dev.start ||= `PORT={port} ${pm} run dev`;
  cfg.file = file;
  return cfg;
}

export const CONFIG = await load();

/** A dev command with {port} filled in. */
export const command = (template, { port } = {}) =>
  String(template).replaceAll("{port}", port ?? "<port>");

/**
 * Classification override: `over` replaces the default globs, or is a function that gets the
 * defaults and returns the new list (to extend them).
 */
export const override = (defaults, over) =>
  typeof over === "function" ? over(defaults) : (over ?? defaults);

/** The two voices, for the PR comment's footer: "Veda (asks) and Wyman (explains)". */
export const voiceCredit = () =>
  ["host", "dev"]
    .map((k) => CONFIG.voices[k])
    .map((v) => `${v.name}${v.role ? ` (${v.role})` : ""}`)
    .join(" and ");

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) {
    const head = [];
    for (const line of fs.readFileSync(process.argv[1], "utf8").split("\n")) {
      if (!line.startsWith("//")) break;
      head.push(line.replace(/^\/\/ ?/, ""));
    }
    console.log(head.join("\n"));
    process.exit(0);
  }
  const opt = (k) => {
    const i = argv.indexOf(`--${k}`);
    return i < 0 ? undefined : argv[i + 1];
  };
  const port = opt("port") ? Number(opt("port")) : 3111;
  const site = opt("site") ?? CONFIG.site;
  const get = opt("get");
  if (get === "install") console.log(command(CONFIG.dev.install, { port }));
  else if (get === "start") console.log(command(CONFIG.dev.start, { port }));
  else if (get === "origin") console.log(CONFIG.origin({ port, site }));
  else if (get) throw new Error(`--get takes install | start | origin`);
  else
    console.log(
      [
        `Config:   ${CONFIG.file ? path.relative(REPO, CONFIG.file) : `none (defaults; looked for ${CONFIG_FILES.join(", ")})`}`,
        `Origin:   ${CONFIG.origin({ port, site })}${site ? `  (site ${site})` : ""}`,
        `Admin:    ${CONFIG.admin({ port, site })}`,
        `Login:    ${CONFIG.login ? "configured" : "none"}`,
        `Helpers:  ${CONFIG.helpers ? "configured" : "none"}`,
        `Install:  ${command(CONFIG.dev.install, { port })}  (${CONFIG.packageManager})`,
        `Start:    ${command(CONFIG.dev.start, { port })}`,
        `Warm:     ${CONFIG.warm.paths.join(", ")}${CONFIG.warm.authPrefixes.length ? `; after login: ${CONFIG.warm.authPrefixes.join(", ")}…` : ""}`,
        `Voices:   ${voiceCredit()} · ${CONFIG.ttsModel}`,
      ].join("\n"),
    );
}
