# Reviewers: context card, lenses, routing, standards

## Context card

Build this card before dispatching anyone, from the repo rather than from this skill, and give
every reviewer the same card verbatim, together with the pinned SHAs, merge base and checkout
path — findings are wrong without it. For lightweight and rerun modes pass only the parts
relevant to the change.

Read the project's instructions from the reviewed snapshot (`AGENTS.md`, `CLAUDE.md`, scoped
rule files such as `.claude/rules/*` or `.cursor/rules/*`, `CONTRIBUTING.md`, and the docs the
change points at) and the CI config and package manifest. The card has these parts:

- **Surfaces and blast radius.** Name each user-facing surface and who is hurt when it
  breaks. The same crash is more severe on a public surface than on an operator-only one.
  Who is hurt moves severity; how often the path runs is a separate measurement.
- **Invariants always in force.** Guarantees the project documents: tenant scoping, auth
  boundaries, cache rules, "a save is visible on the next read." Quote the source. Don't
  invent one the docs don't state.
- **Severity escalations.** Flows the project treats as critical (checkout, payments,
  publishing, anything it calls revenue-bearing or irreversible). Escalating one is an S move,
  written as `S1 → S0 (card: <flow>)`.
- **Owners.** Where the rules and state the change touches are decided: the modules that own
  scoping, caching, pricing or permissions, and the upstream services or sibling repositories
  that own data the project only consumes, with where their code lives (a sibling checkout, a
  GitHub repo). When an outcome depends on them, reviewers verify it in the owning code at a
  named SHA instead of assuming.
- **Path-to-lens routing.** Start from the default table below. Add a row when the project's
  docs name a path that needs its own lens.
- **Standards checklist.** Rules you can cite (below). If the instructions name none, the card
  says so.
- **Cheap checks.** The project's lint, typecheck and unit-test commands. Run them during the
  review. Record the exact command and result. A check you didn't run is "not run."

### Verification environments

Record which of these are actually available for this review:

- **Local app:** the command that starts it, the URL, and how to sign in.
- **Local database:** how to reach it read-only, and the test database or fixtures that
  writes must use instead.
- **Tests:** the unit, integration and e2e commands, and their constraints (serial suites,
  shared databases, platform-only snapshots).
- **Preview deploys:** a per-PR preview URL, if the project has one. Browsing it is 🎭;
  querying its database is remote and needs the user's permission.
- **Production signals:** traces, metrics or logs the project exposes read-only, for
  frequency evidence, never as a repro.

Remote databases (preview, staging, production) are listed only when the user named them for
this review — see **Real-data rules** in SKILL.md.

## Lenses

Always cover these lenses — one reviewer each in full mode, one reviewer for all four in
lightweight and rerun modes (SKILL.md covers constrained mode):

- **correctness** — logic bugs, edge cases, state, error handling, intent mismatch, and
  behaviour changes the PR description doesn't mention. Trace ownership of every rule or
  piece of state the diff touches.
- **testing** — missing or weak tests for changed behaviour, and guarantees nothing enforces
  locally. Use the test layers the card names. A missing test is a 🧪 verification gap; it is
  a 🐛 only when the code shows a defect.
- **maintainability** — show the cost of an ordinary future change: which callers must
  coordinate, which representations must agree, which check gets duplicated, which owners can
  diverge. Also flag new code that ignores an established pattern, docs the change made wrong,
  and an F2/F3 edge case handled with far more code than a 🪂 refusal would take. File length
  is a search hint, not a defect.
- **project-standards** — the checklist below, plus whether the PR description matches the
  diff.

Add these lenses only when the diff warrants them. The card may add rows. Otherwise route by
changed paths:

| Changed paths                                                                        | Add lens                                                                                                                 |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| Tenant, account or organization scoping on reads, writes or cache keys               | **multi-tenancy** — only when the card says the project isolates tenants. Cross-tenant leakage, cache-key isolation      |
| Auth, sessions, permission checks, request handlers, user input, secrets, redirects  | **security** — authn/authz, validation at the boundary, secret exposure to clients, injection, SSRF, open redirects      |
| Queries inside loops, caching, hot paths, work added to a request or render          | **performance** — N+1, unbatched queries, cache misuse, repeated work, bundle weight                                     |
| Exported types, request and response schemas, public routes, event payloads          | **api-contract** — breaking shape changes, unversioned edits, coupled clients                                            |
| Retries, timeouts, background jobs, upstream calls, partial failure, instrumentation | **reliability** — idempotency, failure when a dependency is down, observability gaps                                     |
| Migrations, schema changes, backfills                                                | **data-migration** — destructive or blocking changes, missing backfill, compatibility with the deployed app              |
| UI components, styles, client state                                                  | **frontend** — accessibility, responsiveness, server/client boundaries, hydration, state that races the user             |
| Locale catalogs, translation calls, new user-facing strings                          | **i18n** — only when the project ships translations. Empty or hardcoded strings the project gates on                     |
| Large or high-risk change                                                            | **adversarial** — try to break the feature as each actor the card names                                                  |

## Project-standards checklist

Build it from the project's instructions and pass it verbatim to the project-standards
reviewer. Cite the rule when you flag one — they are repo instructions, not preference.
Typical sections:

- **Types and validation**: banned constructs, how untyped external data is parsed.
- **Structure**: where pages, components, server code and shared primitives live.
- **Data and migrations**: how migrations are generated, which databases local work touches,
  cache invalidation the project requires after writes.
- **i18n**: when new strings need every locale, and the CI gate that checks it.
- **Tests**: required layers, commands, and what must never run locally (snapshot updates
  that only CI may regenerate).
- **PR hygiene**: base branch, title convention, the ticket reference the description needs.

If the instructions name none of these, the checklist says so and the reviewer checks only
consistency with the surrounding code.
