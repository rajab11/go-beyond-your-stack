# Submission copy

Fields for the Proxify Hackathons form. Keep the text in this file in sync with
`README.md`; the README is the source of truth.

## Project name

GapPath

## Short summary

GapPath turns a goal into a phased learning path. It expands the goal through a
skill graph, subtracts what you already know, orders the rest, and re-plans on
every change. When the LLM call fails, a deterministic planner still returns a
valid plan and says why.

## Full description

**Stack: TypeScript 5 on Node.js (Fastify, Zod, Vitest). Interface: HTTP API and
CLI over one application layer.**

GapPath answers a narrow question well: given a learner's skills and a goal,
what exactly is missing, in what order should it be learned, and what changed
when the learner progressed or switched goals?

**Skill profile.** A profile stores skills with a 0-5 level, optional years and
a source (`self` or `agent`), plus one goal: a role, a stack, a project or a
custom target list. Goals come from a small catalog built on the starter
`skills.json`, so the demo starts from real data instead of a blank form.

**Gap analysis.** The goal expands through the skill graph: every prerequisite
of a required skill is added at level 2, or at the goal's level when the goal
asks for more. Skills already at the required level move to `met`. The learner
can add skills the goal missed and remove any skill from the derived set;
removals also disappear from their dependents' prerequisite lists. Each gap item
carries the current level, the required level, hours, origin
(`goal`/`added`/`prerequisite`) and what it unlocks.

**Learning path.** Gap depth becomes phases, so everything in phase 1 is
startable today and every later step names what it waits for. Steps have stable
ids (`step-<skillId>`), and the path carries a version and a goal fingerprint.

**Progress check.** Completing a step raises the skill level, records a
completion and recomputes the path. The response contains the completed step,
the next step and the exact diff: `added`, `removed`, `goalChanged`. The same
diff appears when the goal changes, which is how the app answers "what happens
if the path changes" instead of hiding it.

**Agent feature.** One structured call to an OpenAI-compatible endpoint asks for
strict JSON, validated with Zod. Any failure — no key, timeout, HTTP error, prose
instead of JSON, wrong shape — returns a deterministic week-by-week plan built
from the graph, with `meta.source`, `meta.errorCode` and latency. The fallback
also packs weeks by a 12-hour study budget instead of dumping a whole phase into
one week. A second agent endpoint extracts skills from a CV or notes, mapping
names (including aliases like `ts`, `postgres`, `k8s`) onto the graph, with the
same deterministic fallback.

**Extensions.** Path versioning and diffs on every mutation; skill extraction
from free text with an apply step; gated fault injection
(`ALLOW_FAULT_INJECTION=true`, `--simulate timeout|http_error|invalid_json|not_configured`)
so the failure path can be shown on screen without editing code.

**Engineering.** Domain rules (graph, gap, path, progress) are pure and tested
without a server. Storage sits behind a `ProfileRepository` port with a JSON file
adapter using serialised atomic writes. Routes only validate and delegate. 57
tests cover the domain, the service, the API (Fastify `inject`), the agent
success and failure paths, the HTTP client's retries and the storage adapter.

## Stack built in

TypeScript (Node.js)

## Repository

https://github.com/rajab11/go-beyond-your-stack

## Demo video

_(link to a recording, up to 3 minutes, screen recording only)_

## Notes for reviewers

- Start with `README.md`; it maps each core capability to an endpoint and a CLI
  command.
- `docs/demo-script.md` is the recording plan.
- `.worklog/README.md` links decisions to commits with `Decision: D<n>` trailers.
- `AGENTS.md` is the agent configuration used while building the project; the
  assistant's session logs are kept out of the repository on purpose.
