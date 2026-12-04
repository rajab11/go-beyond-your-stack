# Work log

Decisions that shaped this solution, in the order they were made. Every decision
has an id and at least one commit tagged with `Decision: D<n>` on its last line.

## About your build

| | |
|---|---|
| Stack you built in | TypeScript 5 on Node.js 24 (Fastify, Zod, Vitest) |
| Interface (API, CLI, UI, other) | HTTP API and a CLI over one application layer |
| Coding agent(s) and model(s) | OpenCode, DeepSeek V4.1 Flash Free |
| LLM used in the agent feature | Any OpenAI-compatible chat model, configured by environment variables; the deterministic fallback is a supported mode, not an error state |
| Extensions built, if any | Goal fingerprint plus path diff on every mutation, skill extraction from free text, gated fault injection for demoing the failure path |

## Decisions

### D1. Keep prerequisite edges apart from the taxonomy tree

- **When:** day 1
- **Area:** data
- **Context:** `skills.json` only has `parent_id`, so it says what a skill is part of, not what has to be learned first. A gap needs an order.
- **Options considered:** infer prerequisites from the tree; keep one hand-curated edge list; ask an LLM for edges at runtime.
- **Choice:** keep the tree for labels and search, add a reviewed edge list in `src/data/prerequisites.json`.
- **Why:** taxonomy and order are different relations. A static file is reviewable in one screen, testable, and needs no model at request time. Trade-off: the edges are opinions I have to maintain.
- **Agent's role:** the agent proposed edges for the 100 starter skills. The loader rejected one id that does not exist (`149`), I removed it and kept the set small enough to read.
- **Commits:** `a59e7a6`
- **Looking back:** same choice. With more time I would derive edges from a data source and review a diff instead of writing them by hand.

### D2. Levels 0-5, with prerequisites capped at level 2

- **When:** day 1
- **Area:** domain
- **Context:** "no experience" and "no record" must not look the same, and a goal must not explode into expert-level prerequisite chains.
- **Options considered:** binary has/hasn't; 1-5 without a zero; 0-5 with an explicit rule for prerequisites.
- **Choice:** 0-5 with an explicit 0, prerequisite requirement `min(goal level, 2)`, hours from `max(2, (required - current) * 4)`.
- **Why:** the level scale keeps the profile honest, the cap keeps the path finite. Trade-off: level 2 is too low for a few chains (for example security work that needs more than foundation SQL).
- **Agent's role:** the agent implemented the closure. I insisted the cap is a domain constant, not a per-goal field, so every goal behaves the same way.
- **Commits:** `a59e7a6`
- **Looking back:** same, but I would make the cap a goal-level setting once there is real usage.

### D3. Phases from prerequisite depth, stable step ids, versioned path

- **When:** day 1
- **Area:** architecture
- **Context:** the progress check has to say what comes next and what changed. A path regenerated on every read makes any diff meaningless.
- **Options considered:** return a fresh list each time; persist a plan the user edits by hand; derive the path from the graph and version it.
- **Choice:** derive it. Phase = longest remaining prerequisite chain + 1, step id = `step-<skillId>`, path carries `version` and a goal fingerprint.
- **Why:** a derived path cannot drift from the graph, and stable ids make `added`/`removed` trustworthy. Trade-off: a manual reordering is impossible by design.
- **Agent's role:** the agent implemented it. A test caught `chainOf` returning prerequisites after their dependents; I had the traversal fixed to post-order.
- **Commits:** `a59e7a6`
- **Looking back:** same. The diff is what makes the progress check worth showing.

### D4. JSON file store behind a repository port, atomic writes

- **When:** day 1
- **Area:** data
- **Context:** the demo has to keep state between CLI and API runs on a clean machine, with no database and no build tools.
- **Options considered:** SQLite (native module or `node:sqlite`), Postgres in Docker, a JSON file.
- **Choice:** one JSON file, writes serialised through a queue and applied with temp file + rename, behind `ProfileRepository`, plus an in-memory adapter for tests.
- **Why:** zero native build steps and no service to start; the port keeps SQL a later swap. Trade-off: one writer, no queries, whole file in memory.
- **Agent's role:** the agent wrote the adapter. A concurrency test caught two concurrent saves each building their own map; I had the load memoised behind one shared promise.
- **Commits:** `edaee9f`
- **Looking back:** same for a five-day solo build. SQLite is the first upgrade if this were real.

### D5. OpenAI-compatible client without an SDK, with retries and a JSON-mode fallback

- **When:** day 2
- **Area:** agent setup
- **Context:** reviewers may point the service at any provider, and providers disagree about `response_format`. The demo must survive a slow or broken endpoint.
- **Options considered:** a provider SDK; a small `fetch` wrapper.
- **Choice:** one POST with `AbortSignal.timeout`, retries on timeout/429/5xx, `response_format` dropped automatically on a 400, errors surfaced as `LlmError` codes.
- **Why:** no dependency, and the fallback can branch on a code instead of a message. Trade-off: no streaming, no tool calls.
- **Agent's role:** the agent wrote the client. I required explicit failure codes and mocked-fetch tests for the retry and JSON-mode paths.
- **Commits:** `eca4837`, `7e450c6`
- **Looking back:** same. The failure codes are what made the demo of a broken LLM possible.

### D6. The agent always returns a plan; the fallback is part of the feature

- **When:** day 2
- **Area:** agent setup
- **Context:** the brief scores how the agent feature behaves when the LLM call fails.
- **Options considered:** return 502; return a canned placeholder; validate the model output and fall back to a deterministic planner.
- **Choice:** Zod schema on the model output; on any error return a rule-based plan with `meta.source`, `meta.errorCode` and latency. No 5xx from a provider failure.
- **Why:** the learner still gets something usable, and the response tells the truth about where it came from. Trade-off: two producers have to keep returning the same shape.
- **Agent's role:** the agent implemented both paths. I changed the fallback to pack weeks by a 12-hour budget instead of one phase per week, because a 40-hour "week" was not a plan.
- **Commits:** `eca4837`
- **Looking back:** same. The no-gap case (skip the call entirely) came from reviewing the first outputs.

### D7. Every mutation rebuilds the gap and the path, and returns the diff

- **When:** day 2
- **Area:** architecture
- **Context:** "what comes next" and "what happens if the path changes" must be answered the same way from the API, the CLI and the tests.
- **Options considered:** compute on demand in each endpoint; store a mutable plan; one funnel that recomputes and diffs.
- **Choice:** a single `#mutate` in `LearningService`; every mutation returns `{profile, gap, path, changes}`.
- **Why:** one code path, one place to test, and no caller can receive a stale path. Trade-off: each write runs the whole closure again, which is fine at 100 skills.
- **Agent's role:** the agent implemented it. I rejected an earlier shape where each route recomputed its own gap and could disagree with the next one.
- **Commits:** `7d1f9f3`
- **Looking back:** same. Caching is a graph-size problem, not a correctness one.

### D8. Fastify + Zod, thin routes, one error envelope

- **When:** day 3
- **Area:** interface
- **Context:** the API needs validation that is visible in the code and errors that a demo can show without reading a stack trace.
- **Options considered:** Express with manual checks; Fastify with JSON schema; Fastify with Zod.
- **Choice:** Fastify 5, Zod schemas parsed in one helper, `AppError` mapped to `{"error":{"code","message","details"}}`.
- **Why:** schemas are the single source for input rules and types, and routes stay thin enough to review. Trade-off: one more layer between the request and the service.
- **Agent's role:** the agent wrote the routes. I removed business rules that had crept into handlers and moved the fault-injection guard into the route options.
- **Commits:** `44cb781`
- **Looking back:** same; a generated OpenAPI file would be the next step.

### D9. The CLI is a second adapter over the same service

- **When:** day 3
- **Area:** interface
- **Context:** the demo video needs a fast, readable interface, and duplicating logic in a CLI would drift from the API.
- **Options considered:** a CLI that calls the HTTP API; a CLI that imports the service context.
- **Choice:** the CLI calls `createAppContext` and the same service, defaults to the most recently updated profile, and prints phases and diffs; `--json` gives the raw object.
- **Why:** no server needed for the demo and one source of truth. Trade-off: the CLI cannot be used to test the HTTP layer, which the API tests cover instead.
- **Agent's role:** the agent wrote the formatting. I asked for phase grouping, `can start now` markers and the diff line on every mutation.
- **Commits:** `58a1891`
- **Looking back:** same. If the API had needed to be the only entry point, the CLI would call it over HTTP.

## Anything else

- Known limitation: the JSON store is single-writer and keeps everything in memory.
- The prerequisite edges are curated, and that is the main thing I would want a domain reviewer to look at.
- Shortcut taken because of the window: no auth, no pagination, no OpenAPI file.
- Next: swap the repository port for SQLite, derive prerequisite edges from data, and add a weekly check-in reminder on top of the agent plan.
