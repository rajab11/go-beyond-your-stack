# AGENTS.md

Instructions for coding agents working in this repository. They describe how the
repo is built today, not an aspiration. Read `.worklog/README.md` before a
non-trivial change: every design decision has an id and a commit trailer.

## Commands

```bash
npm install
npm run check        # typecheck + tests, must be green before a commit
npm run test         # vitest, no network, no API key
npm run api          # HTTP API on http://127.0.0.1:3000 (tsx, no build step)
npm run cli -- ...   # CLI, same service layer
```

There is no linter in this repo; keep the style of the file you touch. No
formatter config: two spaces, single quotes, semicolons, trailing commas.

## Architecture rules

- `src/domain/` is pure: no I/O, no `fetch`, no framework, no clock reads
  (`new Date()` lives in `src/app` or is passed in). If a rule needs data, it
  takes it as an argument.
- `src/app/service.ts` is the only place that mutates a profile. Every mutation
  funnels through `#mutate`, which rebuilds gap + path and returns the diff.
  Do not add a mutation path that skips it.
- Storage goes through `ProfileRepository` (`src/data/repository.ts`). Never
  touch the JSON file directly from a route, a CLI command or the domain.
- Routes only validate input (Zod), call the service, and return its result.
  Business rules in a route are a bug.
- Anything the LLM produces is untrusted: validate with Zod and always keep a
  deterministic fallback. An agent endpoint must never return 5xx because the
  provider failed; it returns a fallback plus `meta.errorCode`.
- Step ids are `step-<skillId>` and must stay stable. Path version + goal
  fingerprint are what make diffs meaningful; do not regenerate them per call.

## Data

- `skills.json` is copied from the challenge starter kit (taxonomy only).
- `src/data/prerequisites.json` is the curated edge list. Adding an edge is a
  product decision: check for cycles (the graph throws), update the gap tests,
  and mention the change in `.worklog/README.md`.
- `src/data/goals.json` holds role, stack and project templates. Skill ids must
  exist in `skills.json`; a test will fail otherwise.
- Level scale is 0-5 and clamps at both ends. Prerequisites are needed at level
  2 unless the goal asks for more.

## Testing

- Every new rule gets a test in `tests/` next to the existing ones: `graph`,
  `gap`, `path`, `service`, `api`, `agent`, `httpClient`, `repository`.
- API tests use `app.inject`, never a live port.
- Use `tests/helpers.ts` (`buildService`, `FakeLlm`, `UnconfiguredLlm`) instead
  of reaching for the network. `FakeLlm` is how LLM success and failure are
  tested.

## Secrets and data

- Never commit `.env`, keys, tokens or connection strings. `.env.example` holds
  placeholders only.
- Never commit `data/` (the local profile store) or real personal data. The
  demo uses invented names only.
- Do not log API keys or full request bodies of LLM calls.

## Commits

- Small commits, imperative subject, no squashing or force-push.
- Add `Decision: D<n>` as the last line when the commit carries out a logged
  decision, and add the hash to that decision in `.worklog/README.md`.
