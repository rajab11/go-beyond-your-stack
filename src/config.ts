import path from 'node:path';
import type { FaultKind } from './llm/index.js';

export interface AppConfig {
  host: string;
  port: number;
  /** Relative paths are resolved from the working directory. */
  dataFile: string;
  llm: {
    baseUrl: string;
    apiKey: string;
    model: string;
    timeoutMs: number;
    maxAttempts: number;
    jsonMode: boolean;
  };
  /** Makes every agent call fail, so the fallback can be demoed. */
  fault: FaultKind | null;
  /** Allows a single request to ask for a simulated failure. */
  allowFaultInjection: boolean;
}

const toNumber = (raw: string | undefined, fallback: number): number => {
  const value = Number(raw);
  return Number.isFinite(value) ? value : fallback;
};

const FAULTS: readonly FaultKind[] = ['timeout', 'http_error', 'invalid_json', 'not_configured'];

const parseFault = (raw: string | undefined): FaultKind | null => {
  if (!raw) return null;
  return (FAULTS as readonly string[]).includes(raw) ? (raw as FaultKind) : null;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  return {
    host: env.HOST?.trim() || '127.0.0.1',
    port: toNumber(env.PORT, 3000),
    dataFile: env.DATA_FILE?.trim() || path.join('data', 'profiles.json'),
    llm: {
      baseUrl: env.LLM_BASE_URL?.trim() || 'https://api.openai.com/v1',
      apiKey: env.LLM_API_KEY?.trim() || '',
      model: env.LLM_MODEL?.trim() || 'gpt-4o-mini',
      timeoutMs: toNumber(env.LLM_TIMEOUT_MS, 12000),
      maxAttempts: Math.max(1, Math.trunc(toNumber(env.LLM_MAX_ATTEMPTS, 2))),
      jsonMode: (env.LLM_JSON_MODE ?? 'on').toLowerCase() !== 'off',
    },
    fault: parseFault(env.AGENT_FAULT),
    allowFaultInjection: (env.ALLOW_FAULT_INJECTION ?? 'false').toLowerCase() === 'true',
  };
}
