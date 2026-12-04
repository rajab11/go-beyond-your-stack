import { AgentService } from './app/agent.js';
import { LearningService } from './app/service.js';
import { loadConfig, type AppConfig } from './config.js';
import { loadCatalog, type Catalog } from './data/catalog.js';
import { FileProfileRepository } from './data/fileRepository.js';
import { FaultyLlmClient, OpenAiCompatibleClient, type LlmClient } from './llm/index.js';

export interface AppContext {
  config: AppConfig;
  catalog: Catalog;
  service: LearningService;
  llm: LlmClient;
}

/** Wires config, catalog, storage and the agent. Shared by the HTTP API and the CLI. */
export async function createAppContext(env: NodeJS.ProcessEnv = process.env): Promise<AppContext> {
  const config = loadConfig(env);
  const catalog = await loadCatalog();
  const repository = new FileProfileRepository(config.dataFile);
  const baseClient = new OpenAiCompatibleClient(config.llm);
  const llm = config.fault ? new FaultyLlmClient(baseClient, config.fault) : baseClient;
  const agent = new AgentService(catalog.graph, llm);
  const service = new LearningService({
    graph: catalog.graph,
    catalog: catalog.goals,
    repository,
    agent,
  });

  return { config, catalog, service, llm };
}
