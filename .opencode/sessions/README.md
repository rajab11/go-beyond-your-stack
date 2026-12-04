# Session logs

`2026-12-04-ses_dbfe6eea.md` is the OpenCode session that produced this
repository, exported with `npm run session:export` (`tools/export-session.mjs`).

What the export keeps:

- user messages as they were sent;
- assistant text and every tool call with its arguments;
- a truncated excerpt of each tool output.

What it removes:

- the model's internal reasoning traces;
- local home directory paths (`C:\Users\...` becomes `~`);
- email addresses and token-shaped strings;
- tool output beyond 400 characters.

To export the current session again (after more work):

```bash
npm run session:export -- <sessionId> [output.md]
```

The database is opened read-only and is never part of this repository.
