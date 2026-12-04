import { LlmError, type LlmClient, type LlmRequest } from './types.js';

export interface OpenAiCompatibleConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  timeoutMs: number;
  maxAttempts: number;
  /** Ask the provider for strict JSON. Turned off automatically on a 400. */
  jsonMode: boolean;
}

interface ChatCompletionResponse {
  choices?: Array<{
    message?: { content?: string | Array<{ type?: string; text?: string }> };
  }>;
}

const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const contentToText = (content: unknown): string | null => {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return null;
  const parts = content
    .map((part) => (typeof part === 'object' && part !== null && 'text' in part ? part.text : null))
    .filter((part): part is string => typeof part === 'string');
  return parts.length > 0 ? parts.join('') : null;
};

/**
 * OpenAI-compatible chat client. Deliberately dependency free: one POST, a
 * timeout, and retries only for failures that can succeed on a second try.
 */
export class OpenAiCompatibleClient implements LlmClient {
  readonly model: string;
  readonly configured: boolean;
  readonly #config: OpenAiCompatibleConfig;
  #jsonMode: boolean;

  constructor(config: OpenAiCompatibleConfig) {
    this.#config = config;
    this.model = config.model;
    this.configured = config.apiKey.length > 0 && config.baseUrl.length > 0;
    this.#jsonMode = config.jsonMode;
  }

  async complete(request: LlmRequest): Promise<string> {
    if (!this.configured) {
      throw new LlmError('not_configured', 'LLM_API_KEY or LLM_BASE_URL is missing', {
        retryable: false,
      });
    }

    let lastError: LlmError = new LlmError('http_error', 'no attempt made');
    for (let attempt = 1; attempt <= this.#config.maxAttempts; attempt += 1) {
      try {
        return await this.#attempt(request);
      } catch (error) {
        lastError = error instanceof LlmError ? error : new LlmError('http_error', String(error), { cause: error });
        if (!lastError.retryable || attempt === this.#config.maxAttempts) break;
        await delay(150 * attempt);
      }
    }
    throw lastError;
  }

  async #attempt(request: LlmRequest): Promise<string> {
    const body: Record<string, unknown> = {
      model: this.#config.model,
      messages: [
        { role: 'system', content: request.system },
        { role: 'user', content: request.user },
      ],
      temperature: request.temperature ?? 0.2,
    };
    if (request.maxTokens !== undefined) body['max_tokens'] = request.maxTokens;
    if (this.#jsonMode) body['response_format'] = { type: 'json_object' };

    let response: Response;
    try {
      response = await fetch(`${this.#config.baseUrl.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${this.#config.apiKey}`,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.#config.timeoutMs),
      });
    } catch (error) {
      const name = (error as { name?: string }).name;
      if (name === 'TimeoutError' || name === 'AbortError') {
        throw new LlmError('timeout', `LLM call timed out after ${this.#config.timeoutMs}ms`, {
          retryable: true,
          cause: error,
        });
      }
      throw new LlmError('http_error', `LLM request failed: ${String(error)}`, {
        retryable: true,
        cause: error,
      });
    }

    if (!response.ok) {
      const detail = (await response.text().catch(() => '')).slice(0, 500);
      if (response.status === 400 && this.#jsonMode && /response_format|json/i.test(detail)) {
        // Provider does not support JSON mode: retry once without it instead of
        // failing a perfectly good model.
        this.#jsonMode = false;
        throw new LlmError('http_error', 'provider rejected response_format', {
          retryable: true,
          status: response.status,
        });
      }
      throw new LlmError('http_error', `LLM returned ${response.status}: ${detail}`, {
        status: response.status,
        retryable: response.status === 429 || response.status >= 500,
      });
    }

    const payload = (await response.json().catch(() => null)) as ChatCompletionResponse | null;
    const text = contentToText(payload?.choices?.[0]?.message?.content);
    if (!text || text.trim().length === 0) {
      throw new LlmError('invalid_response', 'LLM response had no message content', {
        retryable: false,
      });
    }
    return text;
  }
}
