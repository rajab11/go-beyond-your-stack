#!/usr/bin/env node
/**
 * Export one OpenCode session to a readable markdown log.
 *
 *   npm run session:export -- <sessionId> [output.md]
 *
 * Defaults to $OPENCODE_SESSION_ID, because the agent runs inside the session it
 * is exporting. Reads the local opencode.db read-only, keeps user messages,
 * assistant text and tool calls, drops internal reasoning, truncates large tool
 * output, and scrubs local paths, emails and token-looking strings.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const dbPath = process.env.OPENCODE_DB
  ? process.env.OPENCODE_DB
  : path.join(process.env.USERPROFILE ?? process.env.HOME ?? '.', '.local', 'share', 'opencode', 'opencode.db');

const sessionId = process.argv[2] ?? process.env.OPENCODE_SESSION_ID;
if (!sessionId) {
  console.error('usage: node tools/export-session.mjs <sessionId> [output.md]');
  process.exit(1);
}

const MAX_OUTPUT = 400;

const scrub = (value) =>
  value
    .replaceAll('C:\\Users\\Administrator', '~')
    .replaceAll('C:/Users/Administrator', '~')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[redacted-email]')
    .replace(/\bsk-[A-Za-z0-9_-]{12,}/g, 'sk-[redacted]')
    .replace(/\bBearer [A-Za-z0-9._-]{8,}/g, 'Bearer [redacted]')
    .replace(/\bgh[pousr]_[A-Za-z0-9]{16,}/g, '[redacted-token]');

const truncate = (value, limit = MAX_OUTPUT) => {
  const text = value.trim();
  return text.length <= limit ? text : `${text.slice(0, limit)}... [${text.length - limit} chars cut]`;
};

const fence = (text, language = '') => `\`\`\`${language}\n${text}\n\`\`\``;

const db = new DatabaseSync(dbPath, { readOnly: true });

const session = db
  .prepare('select id, title, directory, agent, model, time_created from session_v2 where id = ?')
  .get(sessionId);

if (!session) {
  console.error(`session ${sessionId} not found in ${dbPath}`);
  process.exit(1);
}

const messages = db
  .prepare('select id, type, seq, time_created, data from session_message where session_id = ? order by seq')
  .all(sessionId);

const parts = db
  .prepare('select message_id, ordinal, type, data from session_part where session_id = ? order by ordinal')
  .all(sessionId);

const partsByMessage = new Map();
for (const part of parts) {
  const list = partsByMessage.get(part.message_id) ?? [];
  list.push(part);
  partsByMessage.set(part.message_id, list);
}

const toolOutput = (state) => {
  if (!state || typeof state !== 'object') return '';
  if (typeof state.output === 'string' && state.output.length > 0) return state.output;
  const content = Array.isArray(state.content) ? state.content : [];
  return content
    .map((entry) => (entry && typeof entry.text === 'string' ? entry.text : ''))
    .filter(Boolean)
    .join('\n');
};

const lines = [];
const startedAt = new Date(session.time_created ?? Date.now()).toISOString();
const stamp = startedAt.slice(0, 10);

lines.push('# Agent session log');
lines.push('');
lines.push('Exported from OpenCode with `npm run session:export`. Reasoning traces are');
lines.push('omitted, tool output is truncated, and local paths, emails and token-looking');
lines.push('strings are scrubbed. The code in this repository is the result of the session,');
lines.push('not a transcript to be replayed.');
lines.push('');
lines.push(`- Session: \`${session.id}\``);
lines.push(`- Title: ${session.title ?? 'untitled'}`);
lines.push(`- Agent: ${session.agent ?? 'unknown'}`);
lines.push(`- Model: ${session.model ?? 'unknown'}`);
lines.push(`- Started: ${startedAt}`);
lines.push(`- Working directory: ${scrub(session.directory ?? '')}`);
lines.push('');
lines.push('---');
lines.push('');

let turn = 0;
for (const message of messages) {
  const data = JSON.parse(message.data);
  const messageParts = partsByMessage.get(message.id) ?? [];

  if (message.type === 'user') {
    turn += 1;
    lines.push(`## Turn ${turn} - user`);
    lines.push('');
    lines.push(fence(scrub(String(data.text ?? '')), 'text'));
    lines.push('');
    continue;
  }

  if (message.type !== 'assistant') continue;

  lines.push(`### Assistant (${scrub(String(data.model?.id ?? 'model'))})`);
  lines.push('');

  for (const part of messageParts) {
    const partData = JSON.parse(part.data);

    if (part.type === 'text' && typeof partData.text === 'string' && partData.text.trim()) {
      lines.push(scrub(partData.text.trim()));
      lines.push('');
      continue;
    }

    if (part.type === 'tool') {
      const state = partData.state ?? {};
      const input = state.input ?? {};
      const summary = Object.entries(input)
        .map(([key, value]) => `${key}=${typeof value === 'string' ? truncate(value, 120) : JSON.stringify(value)}`)
        .join(' ');
      lines.push(`- **tool ${partData.name ?? 'unknown'}** \`${scrub(summary)}\``);
      const output = toolOutput(state);
      if (output) {
        lines.push('');
        lines.push('<details><summary>output</summary>');
        lines.push('');
        lines.push(fence(scrub(truncate(output))));
        lines.push('');
        lines.push('</details>');
      }
      lines.push('');
    }
  }

  lines.push('');
}

const outputPath =
  process.argv[3] ?? path.join('.opencode', 'sessions', `${stamp}-${sessionId.slice(0, 12)}.md`);

await mkdir(path.dirname(outputPath), { recursive: true });
await writeFile(outputPath, `${lines.join('\n').trimEnd()}\n`, 'utf8');
console.log(`wrote ${outputPath}`);
