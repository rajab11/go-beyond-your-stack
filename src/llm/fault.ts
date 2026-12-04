import { LlmError, type LlmClient, type LlmRequest } from './types.js';

export type FaultKind = 'timeout' | 'http_error' | 'invalid_json' | 'not_configured';

const FAULT_MESSAGES: Record<FaultKind, string> = {
  timeout: 'simulated timeout',
  http_error: 'simulated provider outage',
  invalid_json: 'simulated malformed model output',
  not_configured: 'simulated missing credentials',
};

/**
 * Demo and test aid: makes the agent path fail on purpose so the fallback is
 * visible on screen. Never enabled unless `ALLOW_FAULT_INJECTION=true`.
 */
export class FaultyLlmClient implements LlmClient {
  readonly model = 'simulated-fault';
  readonly configured = false;
  readonly #inner: LlmClient;
  readonly #fault: FaultKind | undefined;

  constructor(inner: LlmClient, fault: FaultKind | undefined) {
    this.#inner = inner;
    this.#fault = fault;
  }

  async complete(request: LlmRequest): Promise<string> {
    const fault = this.#fault;
    if (!fault) return this.#inner.complete(request);

    if (fault === 'invalid_json') return 'Here is the plan you asked for: { "oops": true, ';
    throw new LlmError(fault, FAULT_MESSAGES[fault], { retryable: fault === 'timeout' });
  }
}
