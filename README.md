# Go beyond your stack: a skill-gap driven learning path

A small service that turns "I want to become a backend engineer" into a concrete, ordered learning path, then keeps that path honest as the learner makes progress or changes the goal.

**Stack: TypeScript 5 on Node.js (Fastify + Zod + Vitest).** Two interfaces over the same application layer: an HTTP API and a CLI.

```
goal -> requirement closure -> gap -> phased path -> progress -> plan
         (skill graph)        (levels)   (stable ids)  (diff)     (LLM or fallback)
```

## The five core capabilities

| Capability | What it does here | Where to see it |
|---|---|---|
| Skill profile | Stores skills with a 0-5 level, years, source, and a goal (role, stack, project or custom) | `POST /profiles`, `POST /profiles/:id/skills`, `PUT /profiles/:id/goal`; `cli -- skill add`, `cli -- goal` |
| Gap analysis | Expands the goal through the skill graph, adds prerequisites, subtracts what the learner already has; extra skills can be added or removed | `GET /profiles/:id/gap`; `cli -- gap`, `cli -- add-extra`, `cli -- remove-extra` |
| Learning path | Orders the gap into phases where everything in a phase can be studied in parallel | `GET /profiles/:id/path`; `cli -- path` |
| Progress check | Completing a step returns the next step and the exact diff of the path (added, removed, goal changed) | `POST /profiles/:id/steps/:stepId/complete`; `cli -- done`, `cli -- progress` |
| Agent feature | One structured LLM call produces a week-by-week plan; if the call fails, a deterministic planner returns a valid plan instead and `meta` says why | `POST /profiles/:id/agent/plan`; `cli -- agent plan` |

## Quick start

Requires Node.js 22 or newer. No database, no API key required.

```bash
npm install
npm run test        # 57 tests
npm run api         # http://127.0.0.1:3000
```

In a second terminal:

```bash
npm run cli -- new "Rajab"
npm run cli -- goal stack typescript-node
npm run cli -- gap
npm run cli -- skill add "JavaScript" working --years 3
npm run cli -- path
npm run cli -- done step-221
npm run cli -- progress
npm run cli -- agent plan --focus "interview in two weeks"
```

The CLI always uses the most recently updated profile unless you pass `--profile <id>`. Add `--json` to any command to get the raw object.

## Walkthrough over HTTP

```bash
# 1. skill profile
curl -s -X POST localhost:3000/profiles -H 'content-type: application/json' \
  -d '{"name":"Rajab"}'
# -> {"profile":{"id":"p_1a2b3c4d", ...}}

# 2. goal + gap + path (the goal expands into prerequisites automatically)
curl -s -X PUT localhost:3000/profiles/p_1a2b3c4d/goal -H 'content-type: application/json' \
  -d '{"kind":"stack","id":"typescript-node"}'

# 3. what is missing, and why
curl -s localhost:3000/profiles/p_1a2b3c4d/gap

# 4. record what you already know
curl -s -X POST localhost:3000/profiles/p_1a2b3c4d/skills -H 'content-type: application/json' \
  -d '{"name":"JavaScript","level":3,"years":4}'

# 5. finish a step: the response carries the next step and the path diff
curl -s -X POST localhost:3000/profiles/p_1a2b3c4d/steps/step-221/complete

# 6. the agent plan
curl -s -X POST localhost:3000/profiles/p_1a2b3c4d/agent/plan -H 'content-type: application/json' \
  -d '{"focus":"interview in two weeks"}'
```

## How the gap is computed

The starter `skills.json` is a taxonomy: `parent_id` says what a skill is part of, not what it needs first. This repo keeps that tree and adds a reviewed edge list in `src/data/prerequisites.json` (`TypeScript -> JavaScript`, `Next.js -> React.js + Node.js`, `Kubernetes -> Docker -> Linux`, and so on).

1. **Goal targets** come from a catalog template (`src/data/goals.json`) or from a custom goal.
2. **Closure**: every prerequisite of a needed skill is added at level 2, or at the goal's level if the goal asks for more. A prerequisite is never demanded above foundation level, which keeps the path finite.
3. **Subtraction**: skills already at or above the required level move to `met`.
4. **Extras**: `added` skills raise requirements; `removedSkillIds` drop skills from the derived set, and a removed prerequisite also disappears from its dependents' prerequisite lists.
5. **Phases**: a skill's phase is the length of its longest remaining prerequisite chain plus one, so every phase-1 skill is startable today.

Levels are `0 no experience` to `5 expert`. Hours are an explicit formula (`max(2, (required - current) * 4)`), not a promise.

Every path step has a stable id (`step-<skillId>`) and the path carries a version and a goal fingerprint. That is what makes `changes.added` / `changes.removed` / `changes.goalChanged` trustworthy after any mutation.

## The agent feature

`POST /profiles/:id/agent/plan` sends the gap, the phases and the allowed skill names to an OpenAI-compatible chat endpoint and asks for strict JSON, then validates it with Zod.

- `meta.source: "llm"`: the model answered and matched the schema.
- `meta.source: "fallback"`: any failure (missing key, timeout, HTTP error, prose instead of JSON, wrong shape) returns a deterministic week-by-week plan built from the graph, with `meta.errorCode` and `meta.errorMessage`. Latency is reported either way.
- `meta.source: "no_gap"`: the goal is already met, so no tokens are spent.

The same fallback exists for `POST /profiles/:id/agent/extract`, which pulls skills out of a CV or notes: the deterministic version scans the text for graph names and keeps the sentence as evidence.

### Seeing the failure path on screen

```bash
# no API key at all: fallback, errorCode not_configured
npm run cli -- agent plan

# a single simulated failure, no restart needed
ALLOW_FAULT_INJECTION=true npm run api
npm run cli -- agent plan --simulate timeout
npm run cli -- agent plan --simulate invalid_json
npm run cli -- agent extract cv.txt --simulate http_error
```

`--simulate` is rejected with a 400 unless the server was started with `ALLOW_FAULT_INJECTION=true`. `AGENT_FAULT=...` does the same for the whole process.

### Real model

```bash
cp .env.example .env
# set LLM_BASE_URL, LLM_MODEL, LLM_API_KEY
npm run api
```

Config is read from the environment (`src/config.ts`). `.env` is git-ignored; only `.env.example` with placeholders is committed. The client retries timeouts, 429s and 5xx responses (`LLM_MAX_ATTEMPTS`), drops `response_format` automatically if a provider rejects it, and never logs the key.

## API

| Method | Path | Purpose |
|---|---|---|
| GET | `/health` | status, graph size, LLM configured |
| GET | `/skills?q=&limit=` | search the skill graph |
| GET | `/goals` | role, stack and project templates |
| GET/POST | `/profiles` | list / create |
| GET | `/profiles/:id` | profile with skills, goal, path |
| POST | `/profiles/:id/skills` | record a skill (`skillId` or `name`, `level`, `years`) |
| DELETE | `/profiles/:id/skills/:skillId` | forget a skill |
| PUT | `/profiles/:id/goal` | set a goal (`{kind, id}` or `{kind:"custom", title, targets}`) |
| POST | `/profiles/:id/goal/extras` | add a skill the goal missed |
| DELETE | `/profiles/:id/goal/extras/:skillId` | remove a skill from the gap |
| POST | `/profiles/:id/goal/restore/:skillId` | undo a removal |
| GET | `/profiles/:id/gap` | gap with levels, hours, unlocks |
| GET | `/profiles/:id/path` | ordered steps, phases, version |
| POST | `/profiles/:id/steps/:stepId/complete` | complete a step, return next + diff |
| GET | `/profiles/:id/progress` | percent, phases, next action |
| POST | `/profiles/:id/agent/plan` | LLM plan or fallback |
| POST | `/profiles/:id/agent/extract` | skills from text, optional `apply` |

Errors use one envelope: `{"error":{"code","message","details"}}` with `invalid_input` (400), `not_found` (404), `no_goal` (409), `ambiguous_skill` (409).

## Project layout

```
src/domain/     pure rules: graph, gap, path, progress (no I/O)
src/app/        service (mutations + recompute + diff) and the agent feature
src/data/       catalog loading, goals catalog, profile repository ports + JSON adapter
src/llm/        OpenAI-compatible client, JSON extraction, fault injection
src/api/        Fastify routes, validation, error envelope
src/cli/        thin CLI over the same service
tests/          domain, service, API, agent, HTTP client, storage
.worklog/       decision log linked to commits
```

Domain code has no framework, no database and no `fetch`, which is why the rules are testable without a server.

## Limitations

- Single-user JSON store; the repository port (`src/data/repository.ts`) is the seam for SQL later.
- The prerequisite edges are curated opinions, reviewed in one file, not derived data.
- Hour estimates are a heuristic, not a measurement.
- No auth: the API is meant to run locally.
- `skills.json` is the challenge's simplified taxonomy (100 skills); a production graph would be larger.
