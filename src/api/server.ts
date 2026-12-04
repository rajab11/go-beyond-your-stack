import Fastify, { type FastifyInstance } from 'fastify';
import { ZodError } from 'zod';
import type { LearningService } from '../app/service.js';
import { AppError } from '../domain/errors.js';
import { registerRoutes, type RouteOptions } from './routes.js';

export interface ServerOptions extends RouteOptions {
  logger?: boolean;
}

export function buildServer(service: LearningService, options: ServerOptions): FastifyInstance {
  const app = Fastify({ logger: options.logger ?? false });

  registerRoutes(app, service, { allowFaultInjection: options.allowFaultInjection });

  app.setNotFoundHandler((request, reply) => {
    reply.status(404).send({
      error: { code: 'not_found', message: `no route for ${request.method} ${request.url}` },
    });
  });

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof AppError) {
      return reply.status(error.statusCode).send({
        error: { code: error.code, message: error.message, details: error.details },
      });
    }
    if (error instanceof ZodError) {
      return reply.status(400).send({
        error: {
          code: 'invalid_input',
          message: 'request is invalid',
          details: error.issues.map((issue) => ({
            path: issue.path.join('.'),
            message: issue.message,
          })),
        },
      });
    }
    const fastifyError = error as { statusCode?: number; message?: string };
    if (fastifyError.statusCode !== undefined && fastifyError.statusCode < 500) {
      return reply.status(fastifyError.statusCode).send({
        error: { code: 'invalid_input', message: fastifyError.message ?? 'invalid request' },
      });
    }
    request.log.error(error);
    return reply.status(500).send({
      error: { code: 'internal', message: 'internal error' },
    });
  });

  return app;
}
