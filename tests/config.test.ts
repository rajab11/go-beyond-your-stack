import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';

describe('loadConfig', () => {
  it('uses safe defaults without any environment', () => {
    const config = loadConfig({});
    expect(config.host).toBe('127.0.0.1');
    expect(config.port).toBe(3000);
    expect(config.llm.apiKey).toBe('');
    expect(config.llm.jsonMode).toBe(true);
    expect(config.allowFaultInjection).toBe(false);
    expect(config.fault).toBeNull();
  });

  it('reads the LLM settings and the demo switches', () => {
    const config = loadConfig({
      PORT: '8080',
      LLM_BASE_URL: 'https://example.test/v1',
      LLM_API_KEY: 'secret-value',
      LLM_MODEL: 'test-model',
      LLM_TIMEOUT_MS: '2000',
      LLM_JSON_MODE: 'off',
      AGENT_FAULT: 'timeout',
      ALLOW_FAULT_INJECTION: 'true',
    });

    expect(config.port).toBe(8080);
    expect(config.llm.model).toBe('test-model');
    expect(config.llm.timeoutMs).toBe(2000);
    expect(config.llm.jsonMode).toBe(false);
    expect(config.fault).toBe('timeout');
    expect(config.allowFaultInjection).toBe(true);
  });

  it('ignores an unknown fault mode and keeps a sane attempt count', () => {
    const config = loadConfig({ AGENT_FAULT: 'explode', LLM_MAX_ATTEMPTS: '0' });
    expect(config.fault).toBeNull();
    expect(config.llm.maxAttempts).toBe(1);
  });
});
