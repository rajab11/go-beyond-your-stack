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
