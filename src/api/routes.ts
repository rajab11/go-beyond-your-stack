import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { LearningService } from '../app/service.js';
import { invalidInput } from '../domain/errors.js';
import type { SkillLevel } from '../domain/types.js';
import type { FaultKind } from '../llm/index.js';

const faultSchema = z.enum(['timeout', 'http_error', 'invalid_json', 'not_configured']);

const targetSchema = z.object({
  skillId: z.number().int().positive(),
  requiredLevel: z
    .number()
    .int()
    .min(1)
    .max(5)
    .transform((value) => value as SkillLevel),
});

const addSkillSchema = z
  .object({
    skillId: z.number().int().positive().optional(),
    name: z.string().min(1).max(120).optional(),
    level: z.number().int().min(0).max(5),
    years: z.number().min(0).max(60).optional(),
    source: z.enum(['self', 'agent']).optional(),
  })
  .refine((value) => value.skillId !== undefined || value.name !== undefined, {
    message: 'skillId or name is required',
  });

const setGoalSchema = z.object({
  kind: z.enum(['role', 'stack', 'project', 'custom']),
  id: z.string().min(1).max(80).optional(),
  title: z.string().min(1).max(120).optional(),
  targets: z.array(targetSchema).max(30).optional(),
});

const requirementSchema = z.object({
  skillId: z.number().int().positive(),
  requiredLevel: z.number().int().min(1).max(5),
});

const planSchema = z.object({
  focus: z.string().max(200).optional(),
  simulate: faultSchema.optional(),
});

const extractSchema = z.object({
  text: z.string().min(1).max(20_000),
  apply: z.boolean().optional(),
  simulate: faultSchema.optional(),
});

const createProfileSchema = z.object({
  name: z.string().min(1).max(120),
});

const skillQuerySchema = z.object({
  q: z.string().max(120).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  throw invalidInput(
    'request is invalid',
    result.error.issues.map((issue) => ({
      path: issue.path.join('.'),
      message: issue.message,
    })),
  );
}

export interface RouteOptions {
  allowFaultInjection: boolean;
}

export function registerRoutes(
  app: FastifyInstance,
  service: LearningService,
  options: RouteOptions,
): void {
  const guardFault = (simulate: FaultKind | undefined): FaultKind | undefined => {
    if (simulate && !options.allowFaultInjection) {
      throw invalidInput('fault injection is disabled; start the server with ALLOW_FAULT_INJECTION=true');
    }
    return simulate;
  };

  app.get('/health', async () => ({
    status: 'ok',
    skills: service.graph.size,
    llm: { configured: service.agentService.llmConfigured, model: service.agentService.model },
    faultInjection: options.allowFaultInjection,
  }));

  app.get('/skills', async (request) => {
    const query = parse(skillQuerySchema, request.query);
    return { skills: service.listSkills(query.q ?? '', query.limit ?? 20) };
  });

  app.get('/goals', async () => ({ goals: service.catalog }));

  app.get('/profiles', async () => ({ profiles: await service.listProfiles() }));

  app.post('/profiles', async (request, reply) => {
    const body = parse(createProfileSchema, request.body);
    const profile = await service.createProfile(body.name);
    return reply.status(201).send({ profile });
  });

  app.get<{ Params: { id: string } }>('/profiles/:id', async (request) => ({
    profile: await service.getProfile(request.params.id),
  }));

  app.post<{ Params: { id: string } }>('/profiles/:id/skills', async (request) => {
    const body = parse(addSkillSchema, request.body);
    return service.addSkill(request.params.id, body);
  });

  app.delete<{ Params: { id: string; skillId: string } }>(
    '/profiles/:id/skills/:skillId',
    async (request) => {
      const skillId = Number(request.params.skillId);
      if (!Number.isInteger(skillId)) throw invalidInput('skillId must be an integer');
      return service.removeSkill(request.params.id, skillId);
    },
  );

  app.put<{ Params: { id: string } }>('/profiles/:id/goal', async (request) => {
    const body = parse(setGoalSchema, request.body);
    return service.setGoal(request.params.id, body);
  });

  app.post<{ Params: { id: string } }>('/profiles/:id/goal/extras', async (request) => {
    const body = parse(requirementSchema, request.body);
    return service.addRequirement(request.params.id, body.skillId, body.requiredLevel);
  });

  app.delete<{ Params: { id: string; skillId: string } }>(
    '/profiles/:id/goal/extras/:skillId',
    async (request) => {
      const skillId = Number(request.params.skillId);
      if (!Number.isInteger(skillId)) throw invalidInput('skillId must be an integer');
      return service.removeRequirement(request.params.id, skillId);
    },
  );

  app.post<{ Params: { id: string; skillId: string } }>(
    '/profiles/:id/goal/restore/:skillId',
    async (request) => {
      const skillId = Number(request.params.skillId);
      if (!Number.isInteger(skillId)) throw invalidInput('skillId must be an integer');
      return service.restoreRequirement(request.params.id, skillId);
    },
  );

  app.get<{ Params: { id: string } }>('/profiles/:id/gap', async (request) => ({
    gap: await service.getGap(request.params.id),
  }));

  app.get<{ Params: { id: string } }>('/profiles/:id/path', async (request) => ({
    path: await service.getPath(request.params.id),
  }));

  app.post<{ Params: { id: string; stepId: string } }>(
    '/profiles/:id/steps/:stepId/complete',
    async (request) => service.completeStep(request.params.id, request.params.stepId),
  );

  app.get<{ Params: { id: string } }>('/profiles/:id/progress', async (request) =>
    service.getProgress(request.params.id),
  );

  app.post<{ Params: { id: string } }>('/profiles/:id/agent/plan', async (request) => {
    const body = parse(planSchema, request.body ?? {});
    return service.plan(request.params.id, {
      focus: body.focus,
      simulate: guardFault(body.simulate),
    });
  });

  app.post<{ Params: { id: string } }>('/profiles/:id/agent/extract', async (request) => {
    const body = parse(extractSchema, request.body);
    return service.extractSkills(request.params.id, body.text, {
      apply: body.apply,
      simulate: guardFault(body.simulate),
    });
  });
}
