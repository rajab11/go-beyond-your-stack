import { MemoryProfileRepository } from '../src/data/repository.js';
import type { Catalog } from '../src/data/catalog.js';
import { AgentService } from '../src/app/agent.js';
import { LearningService } from '../src/app/service.js';
import type { LlmClient, LlmRequest } from '../src/llm/index.js';
import { catalog } from './support/catalog.js';

export { catalog };

export class FakeLlm implements LlmClient {
  readonly model = 'fake-model';
  readonly configured = true;
  readonly calls: LlmRequest[] = [];
  readonly #handler: (request: LlmRequest) => string;

  constructor(handler: (request: LlmRequest) => string) {
    this.#handler = handler;
  }

  async complete(request: LlmRequest): Promise<string> {
    this.calls.push(request);
    return this.#handler(request);
  }
}

export class UnconfiguredLlm implements LlmClient {
  readonly model = 'none';
  readonly configured = false;

  async complete(): Promise<string> {
    throw new Error('should not be called when not configured');
  }
}

export const fixedClock = (iso = '2026-12-04T10:00:00.000Z') => () => new Date(iso);

let counter = 0;
export const sequentialIds = () => `p_test_${counter++}`;

export async function buildService(
  llm: LlmClient = new UnconfiguredLlm(),
): Promise<{ service: LearningService; repository: MemoryProfileRepository; agent: AgentService }> {
  const { graph, goals } = await catalog();
  const repository = new MemoryProfileRepository();
  const agent = new AgentService(graph, llm);
  const service = new LearningService({
    graph,
    catalog: goals,
    repository,
    agent,
    clock: fixedClock(),
    idFactory: sequentialIds,
  });
  return { service, repository, agent };
}

export const VALID_PLAN = JSON.stringify({
  summary: 'Two focused weeks on the missing skills.',
  weeks: [
    {
      title: 'Week 1: TypeScript and Node',
      focus: 'TypeScript basics, then a small Node service.',
      hours: 10,
      skills: ['TypeScript', 'Node.js'],
    },
  ],
  practice: ['Ship a tiny typed API.'],
  risks: ['Two weeks is tight.'],
});
