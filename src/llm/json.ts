import { LlmError } from './types.js';

/**
 * Models sometimes wrap JSON in prose or a code fence. Take the widest object
 * and parse it; anything else is an `invalid_json` failure the caller can fall
 * back from.
 */
export function parseJsonObject(text: string): unknown {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) {
    throw new LlmError('invalid_json', 'LLM response contained no JSON object');
  }
  const candidate = text.slice(start, end + 1);
  try {
    return JSON.parse(candidate);
  } catch (error) {
    throw new LlmError('invalid_json', 'LLM response was not valid JSON', { cause: error });
  }
}
