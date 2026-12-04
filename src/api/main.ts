import { createAppContext } from '../bootstrap.js';
import { buildServer } from './server.js';

const { config, catalog, service, llm } = await createAppContext();

const app = buildServer(service, {
  allowFaultInjection: config.allowFaultInjection,
  logger: process.env['LOG_LEVEL'] !== undefined,
});

const shutdown = async (signal: string): Promise<void> => {
  app.log.info(`${signal} received, closing`);
  await app.close();
  process.exit(0);
};

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

try {
  await app.listen({ host: config.host, port: config.port });
  app.log.info(
    `skills: ${catalog.graph.size}, roles: ${catalog.goals.roles.length}, stacks: ${catalog.goals.stacks.length}, projects: ${catalog.goals.projects.length}`,
  );
  app.log.info(`agent: ${llm.configured ? `model ${llm.model}` : 'no LLM configured, deterministic fallback only'}`);
} catch (error) {
  app.log.error(error);
  process.exit(1);
}
