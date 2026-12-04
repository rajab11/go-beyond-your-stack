export type LlmFailureCode =
  | 'not_configured'
  | 'timeout'
  | 'http_error'
  | 'invalid_response'
  | 'invalid_json'
  | 'fault_injected';

export interface LlmRequest {
  system: string;
  user: string;
  temperature?: number;
  maxTokens?: number;
}

/**
 * The port the rest of the app depends on. Keeping it this small means the
 * fallback path can be tested without a network or an API key.
 */
export interface LlmClient {
  readonly model: string;
  readonly configured: boolean;
  complete(request: LlmRequest): Promise<string>;
}

export class LlmError extends Error {
  readonly code: LlmFailureCode;
  readonly retryable: boolean;
  readonly status: number | undefined;

  constructor(
    code: LlmFailureCode,
    message: string,
    options: { retryable?: boolean; status?: number; cause?: unknown } = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'LlmError';
    this.code = code;
    this.retryable = options.retryable ?? false;
    this.status = options.status;
  }
}

export function isLlmError(error: unknown): error is LlmError {
  return error instanceof LlmError;
}
