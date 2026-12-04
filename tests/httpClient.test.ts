import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OpenAiCompatibleClient } from '../src/llm/httpClient.js';
import { LlmError } from '../src/llm/types.js';

const config = {
  baseUrl: 'https://llm.test/v1',
  apiKey: 'test-key',
  model: 'test-model',
  timeoutMs: 500,
  maxAttempts: 2,
  jsonMode: true,
};

const completion = (content: string): Response =>
  new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });

const call = (client: OpenAiCompatibleClient): Promise<string> =>
  client.complete({ system: 'be brief', user: 'hello', maxTokens: 10 });

describe('OpenAiCompatibleClient', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('posts a chat completion and returns the message content', async () => {
    const fetchMock = vi.fn(async () => completion('{"ok":true}'));
    vi.stubGlobal('fetch', fetchMock);

    const result = await call(new OpenAiCompatibleClient(config));

    expect(result).toBe('{"ok":true}');
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://llm.test/v1/chat/completions');
    expect(JSON.parse(String(init.body)).response_format).toEqual({ type: 'json_object' });
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer test-key');
  });

  it('retries a 500 and succeeds on the second attempt', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response('boom', { status: 500 }))
      .mockResolvedValueOnce(completion('recovered'));
    vi.stubGlobal('fetch', fetchMock);

    const result = await call(new OpenAiCompatibleClient(config));

    expect(result).toBe('recovered');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does not retry a 401 and exposes the status code', async () => {
    const fetchMock = vi.fn(async () => new Response('nope', { status: 401 }));
    vi.stubGlobal('fetch', fetchMock);

    const client = new OpenAiCompatibleClient(config);
    await expect(call(client)).rejects.toMatchObject({ code: 'http_error', status: 401 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('drops JSON mode when the provider rejects response_format', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response('response_format is not supported for this model', { status: 400 }),
      )
      .mockResolvedValueOnce(completion('plain'));
    vi.stubGlobal('fetch', fetchMock);

    const result = await call(new OpenAiCompatibleClient(config));

    expect(result).toBe('plain');
    const secondBody = JSON.parse(String((fetchMock.mock.calls[1] as [string, RequestInit])[1].body));
    expect(secondBody.response_format).toBeUndefined();
  });

  it('turns an empty response into an invalid_response error', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })));

    const client = new OpenAiCompatibleClient(config);
    await expect(call(client)).rejects.toBeInstanceOf(LlmError);
    await expect(call(client)).rejects.toMatchObject({ code: 'invalid_response' });
  });

  it('refuses to call the provider without credentials', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const client = new OpenAiCompatibleClient({ ...config, apiKey: '' });
    expect(client.configured).toBe(false);
    await expect(call(client)).rejects.toMatchObject({ code: 'not_configured' });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
