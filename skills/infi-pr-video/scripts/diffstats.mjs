// The diff at a glance, for the video's `summary` scene, status.mjs and the PR comment: hand-written
// lines by kind (generated files counted apart), and what a reviewer or tech lead looks for first.
// diffStats() is pure git, no network; the command line asks gh for the PR's base branch when
// --base isn't given.
//
//   node diffstats.mjs [--base <ref>] [--head HEAD] [--json]
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  args,
  CONFIG,
  defaultBase,
  LOCKFILES,
  matches,
  MIGRATIONS,
  prBase,
  sh,
  TEST_FILES,
  UI_FILES,
} from "./lib.mjs";
import { override } from "./config.mjs";

const C = CONFIG.classify || {};
const G = C.groups || {};

/**
 * Generated files, counted apart and named by kind: [label, globs]. A label is shown as
 * "<n> <label>" ("3 migration files"), except "lockfile", shown once.
 */
export const GENERATED = override(
  [
    ["lockfile", LOCKFILES],
    ["migration files", MIGRATIONS],
    [
      "screenshot baselines",
      ["**/*-snapshots/**", "**/__snapshots__/**", "**/*.snap"],
    ],
  ],
  C.generated,
);

/** Lines by kind, first match wins. Generated files are counted apart: nobody reviews a lockfile. */
export const GROUPS = [
  ["generated", "Generated", GENERATED.flatMap(([, g]) => g)],
  ["tests", "Tests", override(TEST_FILES, G.tests)],
  [
    "docs",
    "Docs & skills",
    override(
      ["**/*.md", "docs/**", ".agents/**", ".claude/**", ".codex/**", ".cursor/**"],
      G.docs,
    ),
  ],
  [
    "config",
    "Config & CI",
    override(
      [
        ".github/**",
        "package.json",
        "**/*.config.*",
        "tsconfig*.json",
        ".eslintrc*",
        ".oxlintrc*",
        ".prettier*",
        "biome.json*",
        ".gitignore",
        ".nvmrc",
        ".node-version",
        ".tool-versions",
        ".env.example",
        "Dockerfile",
        "docker-compose*",
      ],
      G.config,
    ),
  ],
  ["styles", "Styles", override(["**/*.css", "**/*.scss", "**/*.sass", "**/*.less"], G.styles)],
  ["ui", "UI components", override(UI_FILES, G.ui)],
  ["logic", "Logic & server", ["**"]],
];
const PROD = ["ui", "logic", "styles"];
/** Shown production first; GROUPS is in matching order. */
const ORDER = ["ui", "logic", "styles", "tests", "docs", "config", "generated"];

/**
 * Areas where a small diff can have a big effect. Only non-test files count. The config's
 * `classify.areas` replaces an area's globs ({ api: [...] } or a function of the defaults) or adds
 * one ({ billing: { label: "Billing", files: [...] } }).
 */
const DEFAULT_AREAS = [
  [
    "db",
    "Database schema",
    [...MIGRATIONS, "**/schema.prisma", "drizzle/**", "db/schema.*", "**/schema.sql"],
  ],
  [
    "api",
    "API",
    [
      "app/api/**",
      "src/app/api/**",
      "pages/api/**",
      "src/pages/api/**",
      "server/api/**",
      "api/**",
      "**/trpc/**",
      "**/graphql/**",
      "**/*.graphql",
      "**/openapi*",
    ],
  ],
  [
    "cache",
    "Caching & routing",
    [
      "middleware.*",
      "src/middleware.*",
      "next.config.*",
      "vercel.json",
      "netlify.toml",
      "**/_headers",
      "**/_redirects",
    ],
  ],
  ["auth", "Auth", ["**/auth/**", "**/authorize*", "**/permissions/**"]],
  [
    "jobs",
    "Background jobs",
    ["**/jobs/**", "**/workers/**", "**/cron/**", "**/queues/**"],
  ],
];
export const AREAS = (() => {
  const over = C.areas || {};
  const out = DEFAULT_AREAS.map(([id, label, globs]) => [
    id,
    over[id]?.label || label,
    override(globs, over[id]?.files ?? (over[id]?.label ? globs : over[id])),
  ]);
  for (const [id, v] of Object.entries(over))
    if (!out.some(([x]) => x === id))
      out.push([id, v.label || id, v.files || []]);
  return out;
})();

/**
 * Patterns in added lines worth a second look: [id, label, regexp, groups, tone]. The config's
 * `classify.flags` replaces the list, or is a function of the defaults that returns a new one.
 */
export const FLAGS = override(
  [
    ["any", "`any`", /(:\s*any\b|\bas any\b|<any>)/, ["ui", "logic"], "warn"],
    [
      "suppress",
      "lint or type suppressions",
      /(eslint|oxlint|biome)-disable|biome-ignore|@ts-(ignore|expect-error|nocheck)/,
      ["ui", "logic", "tests"],
      "warn",
    ],
    ["only", "focused tests (`.only`)", /\.only\(/, ["tests"], "warn"],
    [
      "skip",
      "skipped tests",
      /\b(test|it|describe)\.(skip|fixme)\(/,
      ["tests"],
      "info",
    ],
    [
      "todo",
      "TODO / FIXME",
      /\b(TODO|FIXME|HACK|XXX)\b/,
      ["ui", "logic", "tests"],
      "warn",
    ],
    [
      "console",
      "`console.log`",
      /\bconsole\.(log|debug)\(/,
      ["ui", "logic"],
      "warn",
    ],
  ],
  C.flags,
);

/** The source-language string catalogue, to count new and reworded strings (first one changed). */
const STRINGS = [
  C.strings ??
    [
      "locales/en.json",
      "src/locales/en.json",
      "i18n/locales/en.json",
      "messages/en.json",
      "public/locales/en/translation.json",
    ],
].flat();

const groupOf = (f) => GROUPS.find(([, , g]) => matches(f, g))[0];
const tryJson = (ref, file) => {
  try {
    return JSON.parse(sh("git", ["show", `${ref}:${file}`]));
  } catch {
    return null;
  }
};

export function diffStats({ base = defaultBase(), head = "HEAD" } = {}) {
  const from = sh("git", ["merge-base", base, head]);
  const range = [from, head];
  const files = new Map();
  for (const line of sh("git", [
    "diff",
    "--numstat",
    "--no-renames",
    ...range,
  ]).split("\n")) {
    if (!line) continue;
    const [add, del, file] = line.split("\t");
    files.set(file, {
      file,
      group: groupOf(file),
      add: add === "-" ? 0 : Number(add),
      del: del === "-" ? 0 : Number(del),
      binary: add === "-",
    });
  }
  for (const line of sh("git", [
    "diff",
    "--name-status",
    "--no-renames",
    ...range,
  ]).split("\n")) {
    const [st, file] = line.split("\t");
    if (files.has(file)) files.get(file).status = st;
  }
  const all = [...files.values()];

  const groups = GROUPS.toSorted(
    ([x], [y]) => ORDER.indexOf(x) - ORDER.indexOf(y),
  )
    .map(([id, label]) => {
      const fs = all.filter((f) => f.group === id);
      return {
        id,
        label,
        files: fs.length,
        add: fs.reduce((n, f) => n + f.add, 0),
        del: fs.reduce((n, f) => n + f.del, 0),
      };
    })
    .filter((g) => g.files);
  const written = groups.filter((g) => g.id !== "generated");
  const total = {
    files: written.reduce((n, g) => n + g.files, 0),
    add: written.reduce((n, g) => n + g.add, 0),
    del: written.reduce((n, g) => n + g.del, 0),
  };
  const gen = all.filter((f) => f.group === "generated");
  const genParts = GENERATED.map(([what, globs]) => [
    gen.filter((f) => matches(f.file, globs)).length,
    what,
  ])
    .filter(([n]) => n)
    .map(([n, what]) =>
      what === "lockfile" ? (n === 1 ? what : `${n} lockfiles`) : `${n} ${what}`,
    );

  // Added lines, with their line numbers, for the flags and env vars.
  const added = [];
  let cur = null,
    ln = 0;
  for (const line of sh(
    "git",
    ["diff", "-U0", "--no-renames", "--no-color", ...range],
    {
      maxBuffer: 64 * 1024 * 1024,
    },
  ).split("\n")) {
    if (line.startsWith("+++ ")) cur = line.slice(6);
    else if (line.startsWith("@@")) ln = Number(line.match(/\+(\d+)/)[1]);
    else if (line.startsWith("+") && cur)
      added.push({ file: cur, line: ln++, text: line.slice(1) });
  }
  const groupFor = (f) => files.get(f)?.group;
  const flags = FLAGS.map(([id, label, re, gs, tone]) => {
    const hits = added.filter(
      (l) => gs.includes(groupFor(l.file)) && re.test(l.text),
    );
    return {
      id,
      label,
      tone,
      count: hits.length,
      where: hits.slice(0, 5).map((h) => `${h.file}:${h.line}`),
    };
  }).filter((f) => f.count);

  const areas = AREAS.map(([id, label, globs]) => ({
    id,
    label,
    files: all
      .filter(
        (f) => !["tests", "docs"].includes(f.group) && matches(f.file, globs),
      )
      .map((f) => f.file),
  })).filter((a) => a.files.length);

  const env = [
    ...new Set(
      added
        .filter(
          (l) =>
            PROD.includes(groupFor(l.file)) || groupFor(l.file) === "config",
        )
        .flatMap((l) =>
          [...l.text.matchAll(/process\.env\.([A-Z][A-Z0-9_]*)/g)].map(
            (m) => m[1],
          ),
        ),
    ),
  ].filter((name) => {
    try {
      sh("git", ["grep", "-q", "-F", `process.env.${name}`, from, "--"]);
      return false; // already used before this PR
    } catch {
      return true;
    }
  });

  let deps = { added: [], removed: [], changed: [] };
  if (files.has("package.json")) {
    const pick = (p) => ({ ...p?.dependencies, ...p?.devDependencies });
    const [b, h] = [
      pick(tryJson(from, "package.json")),
      pick(tryJson(head, "package.json")),
    ];
    deps = {
      added: Object.keys(h).filter((k) => !(k in b)),
      removed: Object.keys(b).filter((k) => !(k in h)),
      changed: Object.keys(h)
        .filter((k) => k in b && b[k] !== h[k])
        .map((k) => `${k} ${b[k]} → ${h[k]}`),
    };
  }

  let strings = null;
  const catalogue = STRINGS.find((f) => files.has(f));
  if (catalogue) {
    const [b, h] = [
      tryJson(from, catalogue) || {},
      tryJson(head, catalogue) || {},
    ];
    strings = {
      added: Object.keys(h).filter((k) => !(k in b)).length,
      removed: Object.keys(b).filter((k) => !(k in h)).length,
      changed: Object.keys(h).filter((k) => k in b && b[k] !== h[k]).length,
    };
  }

  const tests = all.filter((f) => f.group === "tests");
  const prod = all.filter((f) => PROD.includes(f.group));
  // Where to start reading: a deleted file has nothing to read.
  const biggest =
    prod
      .filter((f) => f.status !== "D")
      .toSorted((x, y) => y.add + y.del - (x.add + x.del))[0] || null;
  return {
    base: from,
    head: sh("git", ["rev-parse", head]),
    groups,
    total,
    generated: gen.length
      ? {
          files: gen.length,
          add: gen.reduce((n, f) => n + f.add, 0),
          del: gen.reduce((n, f) => n + f.del, 0),
          parts: genParts,
        }
      : null,
    prod: {
      files: prod.length,
      add: prod.reduce((n, f) => n + f.add, 0),
      del: prod.reduce((n, f) => n + f.del, 0),
    },
    tests: {
      unit: tests.filter(
        (f) => /\.test\.[cm]?[jt]sx?$/.test(f.file) || /(^|\/)__tests?__\//.test(f.file),
      ).length,
      e2e: tests.filter((f) => /\.spec\.[cm]?[jt]sx?$/.test(f.file)).length,
      // Fixtures, page objects, templates: test code, but not a test.
      helpers: tests.filter(
        (f) =>
          !/\.(test|spec)\.[cm]?[jt]sx?$/.test(f.file) &&
          !/(^|\/)__tests?__\//.test(f.file),
      ).length,
      add: tests.reduce((n, f) => n + f.add, 0),
      del: tests.reduce((n, f) => n + f.del, 0),
    },
    newFiles: all.filter((f) => f.status === "A" && f.group !== "generated")
      .length,
    deletedFiles: all.filter((f) => f.status === "D" && f.group !== "generated")
      .length,
    biggest: biggest && {
      file: biggest.file,
      add: biggest.add,
      del: biggest.del,
    },
    prodFiles: prod.map(({ file, add, del }) => ({ file, add, del })),
    // Every changed file: parts (story.parts[].files) are sized from these.
    files: all.map(({ file, group, add, del, status }) => ({
      file,
      group,
      add,
      del,
      status,
    })),
    areas,
    env,
    deps,
    strings,
    flags,
  };
}

/**
 * The shortest tail of `file`'s path that no other changed file shares: `SKILL.md` when it's the
 * only one, `infi-pr-video/SKILL.md` when several skills change theirs.
 */
export function shortName(file, files = []) {
  const parts = file.split("/");
  for (let n = 1; n < parts.length; n++) {
    const tail = parts.slice(-n).join("/");
    if (
      !files.some((f) => f !== file && (f === tail || f.endsWith(`/${tail}`)))
    )
      return tail;
  }
  return file;
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const list = (xs, n = 3) =>
  xs.length > n
    ? `${xs.slice(0, n).join(", ")} +${xs.length - n}`
    : xs.join(", ");

/** What a reviewer should know, in a fixed order: [{ tone: "warn" | "ok" | "info", text }]; text uses `code`. */
export function notes(d, { startWith, name = (f) => f } = {}) {
  const out = [];
  if (d.prod.files) {
    const t = d.tests;
    const kinds = [
      t.unit && `${t.unit} unit`,
      t.e2e && `${t.e2e} e2e`,
      t.helpers && `${t.helpers} helper`,
    ];
    // A PR that only deletes tests has nothing missing: say so instead of warning.
    const onlyRemoved = !t.add && t.del;
    if (!t.unit && !t.e2e && !onlyRemoved)
      out.push({
        tone: "warn",
        text: t.helpers
          ? "No test changes, only test helpers"
          : "No test changes",
      });
    else
      out.push({
        // Only deletions is worth knowing, not a tick.
        tone: t.add ? "ok" : "info",
        // The noun goes first so it never has to agree with the last count ("1 helper files").
        text: `Test files: ${kinds.filter(Boolean).join(" · ")}, ${t.add ? `+${t.add} −${t.del}` : `only removed (−${t.del})`}`,
      });
  }
  const risky = [];
  for (const a of d.areas) {
    // One per migration, not its lock or meta files.
    const migrations = a.files.filter(
      (f) => matches(f, MIGRATIONS) && !/lock|meta|snapshot/i.test(path.basename(f)),
    );
    risky.push({
      tone: "warn",
      text:
        a.id === "db" && migrations.length
          ? `${a.label}: ${plural(migrations.length, "migration")}`
          : `${a.label}: ${list(
              a.files.map((f) => `\`${name(f)}\``),
              2,
            )}`,
    });
  }
  if (d.deps.added.length)
    risky.push({
      tone: "warn",
      text: `New ${d.deps.added.length === 1 ? "dependency" : "dependencies"}: ${list(d.deps.added.map((x) => `\`${x}\``))}`,
    });
  if (d.deps.changed.length)
    risky.push({
      tone: "info",
      text: `Version changes: ${list(
        d.deps.changed.map((x) => `\`${x}\``),
        2,
      )}`,
    });
  if (d.deps.removed.length)
    risky.push({
      tone: "info",
      text: `Removed ${d.deps.removed.length === 1 ? "dependency" : "dependencies"}: ${list(d.deps.removed.map((x) => `\`${x}\``))}`,
    });
  if (d.env.length)
    risky.push({
      tone: "warn",
      text: `New env ${d.env.length === 1 ? "var" : "vars"}: ${list(d.env.map((x) => `\`${x}\``))}`,
    });
  out.push(
    ...(risky.length
      ? risky
      : [
          {
            tone: "ok",
            text: "No schema, API, caching, auth or dependency changes",
          },
        ]),
  );
  const warnFlags = d.flags.filter((f) => f.tone === "warn");
  for (const f of d.flags)
    out.push({ tone: f.tone, text: `${f.count} × ${f.label} added` });
  if (!warnFlags.length && (d.prod.files || d.tests.unit || d.tests.e2e))
    out.push({
      tone: "ok",
      text: "No `any`, suppressions, TODOs or `console.log` added",
    });
  if (d.strings && (d.strings.added || d.strings.changed || d.strings.removed))
    out.push({
      tone: "info",
      text: [
        d.strings.added && `${plural(d.strings.added, "new string")}`,
        d.strings.changed && `${d.strings.changed} reworded`,
        d.strings.removed && `${d.strings.removed} removed`,
      ]
        .filter(Boolean)
        .join(", ")
        .replace(/^./, (c) => c.toUpperCase()),
    });
  // The story can name the heart of the change; otherwise the biggest production file.
  const first =
    (startWith &&
      d.prodFiles?.find(
        (f) => f.file === startWith || f.file.endsWith(`/${startWith}`),
      )) ||
    (startWith ? { file: startWith } : d.biggest);
  // Named by the story, or worth suggesting because there's more than one file to read.
  if (first && (startWith || d.prod.files > 1))
    out.push({
      tone: "info",
      text: `Start with \`${name(first.file)}\`${first.add != null ? ` (+${first.add} −${first.del})` : ""}`,
    });
  if (d.newFiles || d.deletedFiles)
    out.push({
      tone: "info",
      text: [
        d.newFiles && plural(d.newFiles, "new file"),
        d.deletedFiles && `${d.deletedFiles} deleted`,
      ]
        .filter(Boolean)
        .join(", "),
    });
  return out;
}

export const headline = (d) =>
  `+${d.total.add} −${d.total.del} hand-written lines in ${plural(d.total.files, "file")}${d.generated ? ` · ${plural(d.generated.files, "generated file")}` : ""}`;

export function formatText(d) {
  const icon = { warn: "⚠", ok: "✓", info: "•" };
  const rows = d.groups.map(
    (g) =>
      `  ${g.label.padEnd(16)} +${String(g.add).padEnd(5)} −${String(g.del).padEnd(5)} ${plural(g.files, "file")}`,
  );
  return [
    `Diff at a glance: ${headline(d)}`,
    ...rows,
    ...(d.generated?.parts.length
      ? [`  (generated: ${d.generated.parts.join(", ")})`]
      : []),
    ...notes(d).map((n) => `  ${icon[n.tone]} ${n.text.replaceAll("`", "")}`),
    ...d.flags.flatMap((f) => f.where.map((w) => `      ${f.id}: ${w}`)),
  ].join("\n");
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const a = args();
  const d = diffStats({ base: prBase(a), head: a.head });
  console.log(a.json ? JSON.stringify(d, null, 1) : formatText(d));
}
