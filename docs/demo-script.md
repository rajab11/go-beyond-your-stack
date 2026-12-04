# Demo script (max 3 minutes, screen recording only)

Every segment shows one of the five core capabilities. No slides, no voice-over
required. Keep the terminal font large and the window narrow.

## 0:00-0:20 — what this is

Show the README header and the five-capability table, then the terminal.

```
npm run cli -- new "Demo"
npm run cli -- goal stack typescript-node
```

Say: "the goal is a stack, not a list of tasks; the graph expands it".

## 0:20-0:55 — skill profile + gap analysis

```
npm run cli -- skill add "SQL" working --years 2
npm run cli -- skill add "JavaScript" advanced
npm run cli -- gap
```

Point at `ORIGIN` (`prerequisite` vs `goal`), `FROM -> TO`, `UNLOCKS`, and the
percent. Then remove one skill to show that the gap is editable:

```
npm run cli -- remove-extra 452
npm run cli -- add-extra 452 3
```

## 0:55-1:25 — learning path

```
npm run cli -- path
```

Point out phases: everything in phase 1 can start today, and each later step
names the skills it waits for. Show that ids are stable (`step-221`).

## 1:25-1:55 — progress check and path change

```
npm run cli -- done step-221
npm run cli -- progress
npm run cli -- goal role data-engineer
```

The `done` output shows the completed step, the next step, and the diff
(`removed ...`). The goal change shows `goal changed; added ...; removed ...` —
that is the answer to "what happens if the path changes".

## 1:55-2:40 — agent feature, including failure

```
npm run cli -- agent plan --focus "interview in two weeks"
```

With no key configured this is already the fallback: `source=fallback`,
`LLM failed: not_configured`, and a valid week-by-week plan. Then simulate the
other failures without restarting:

```
ALLOW_FAULT_INJECTION=true npm run api   # in the second terminal
npm run cli -- agent plan --simulate timeout
npm run cli -- agent plan --simulate invalid_json
```

Close by starting the API with a real key (`source=llm`) and showing the same
endpoint in the browser or with `curl`.

## 2:40-3:00 — wrap up

Show `npm run test` (57 passing) and the repo tree: domain / app / data / llm /
api / cli, plus `.worklog`. One sentence on the decision log linking choices to
commits.
