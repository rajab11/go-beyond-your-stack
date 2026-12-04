import { describe, expect, it } from 'vitest';
import { buildServer } from '../src/api/server.js';
import { buildService } from './helpers.js';

const setup = async (allowFaultInjection = true) => {
  const { service } = await buildService();
  const app = buildServer(service, { allowFaultInjection });
  return { app, service };
};

describe('HTTP API', () => {
  it('serves the five core capabilities over HTTP', async () => {
    const { app } = await setup();

    const created = await app.inject({ method: 'POST', url: '/profiles', payload: { name: 'Rajab' } });
    expect(created.statusCode).toBe(201);
    const profileId = created.json().profile.id as string;

    const goal = await app.inject({
      method: 'PUT',
      url: `/profiles/${profileId}/goal`,
      payload: { kind: 'stack', id: 'typescript-node' },
    });
    expect(goal.statusCode).toBe(200);
    expect(goal.json().path.steps.length).toBeGreaterThan(0);

    const skill = await app.inject({
      method: 'POST',
      url: `/profiles/${profileId}/skills`,
      payload: { name: 'JavaScript', level: 3, years: 4 },
    });
    expect(skill.statusCode).toBe(200);
    expect(skill.json().gap.met.map((entry: { skillId: number }) => entry.skillId)).toContain(7);

    const gap = await app.inject({ method: 'GET', url: `/profiles/${profileId}/gap` });
    expect(gap.statusCode).toBe(200);
    expect(gap.json().gap.items.length).toBeGreaterThan(0);

    const path = await app.inject({ method: 'GET', url: `/profiles/${profileId}/path` });
    const firstStepId = path.json().path.steps[0].id as string;

    const completed = await app.inject({
      method: 'POST',
      url: `/profiles/${profileId}/steps/${firstStepId}/complete`,
    });
    expect(completed.statusCode).toBe(200);
    expect(completed.json().completed.id).toBe(firstStepId);
    expect(completed.json().next).not.toBeNull();

    const progress = await app.inject({ method: 'GET', url: `/profiles/${profileId}/progress` });
    expect(progress.statusCode).toBe(200);
    expect(progress.json().progress.percentComplete).toBeGreaterThan(0);
  });

  it('returns a deterministic plan when the LLM times out', async () => {
    const { app } = await setup();
    const created = await app.inject({ method: 'POST', url: '/profiles', payload: { name: 'Rajab' } });
    const profileId = created.json().profile.id as string;
    await app.inject({
      method: 'PUT',
      url: `/profiles/${profileId}/goal`,
      payload: { kind: 'stack', id: 'php' },
    });

    const plan = await app.inject({
      method: 'POST',
      url: `/profiles/${profileId}/agent/plan`,
      payload: { simulate: 'timeout', focus: 'interview in two weeks' },
    });

    expect(plan.statusCode).toBe(200);
    expect(plan.json().meta.source).toBe('fallback');
    expect(plan.json().meta.errorCode).toBe('timeout');
    expect(plan.json().plan.weeks.length).toBeGreaterThan(0);
  });

  it('extracts skills without an LLM by scanning the text', async () => {
    const { app } = await setup();
    const created = await app.inject({ method: 'POST', url: '/profiles', payload: { name: 'Rajab' } });
    const profileId = created.json().profile.id as string;

    const extraction = await app.inject({
      method: 'POST',
      url: `/profiles/${profileId}/agent/extract`,
      payload: {
        text: 'Built reporting jobs in TypeScript and PostgreSQL for 4 years.',
        apply: true,
        simulate: 'invalid_json',
      },
    });

    expect(extraction.statusCode).toBe(200);
    const body = extraction.json();
    expect(body.meta.source).toBe('fallback');
    expect(body.candidates.map((entry: { name: string }) => entry.name)).toEqual(
      expect.arrayContaining(['TypeScript', 'PostgreSQL']),
    );
    expect(body.applied.length).toBeGreaterThan(0);
    expect(body.profile.skills.length).toBeGreaterThan(0);
  });

  it('validates input and reports domain errors with useful codes', async () => {
    const { app } = await setup();

    const noName = await app.inject({ method: 'POST', url: '/profiles', payload: {} });
    expect(noName.statusCode).toBe(400);
    expect(noName.json().error.code).toBe('invalid_input');

    const missing = await app.inject({ method: 'GET', url: '/profiles/p_missing' });
    expect(missing.statusCode).toBe(404);
    expect(missing.json().error.code).toBe('not_found');

    const created = await app.inject({ method: 'POST', url: '/profiles', payload: { name: 'Rajab' } });
    const profileId = created.json().profile.id as string;

    const ambiguous = await app.inject({
      method: 'POST',
      url: `/profiles/${profileId}/skills`,
      payload: { name: 'react', level: 2 },
    });
    expect(ambiguous.statusCode).toBe(409);
    expect(ambiguous.json().error.code).toBe('ambiguous_skill');

    const noGoal = await app.inject({ method: 'GET', url: `/profiles/${profileId}/gap` });
    expect(noGoal.statusCode).toBe(409);
    expect(noGoal.json().error.code).toBe('no_goal');

    const unknownSkill = await app.inject({
      method: 'POST',
      url: `/profiles/${profileId}/skills`,
      payload: { skillId: 999_999, level: 2 },
    });
    expect(unknownSkill.statusCode).toBe(404);
  });

  it('keeps fault injection off unless it is explicitly enabled', async () => {
    const { app } = await setup(false);
    const created = await app.inject({ method: 'POST', url: '/profiles', payload: { name: 'Rajab' } });
    const profileId = created.json().profile.id as string;
    await app.inject({
      method: 'PUT',
      url: `/profiles/${profileId}/goal`,
      payload: { kind: 'stack', id: 'php' },
    });

    const plan = await app.inject({
      method: 'POST',
      url: `/profiles/${profileId}/agent/plan`,
      payload: { simulate: 'timeout' },
    });

    expect(plan.statusCode).toBe(400);
    expect(plan.json().error.code).toBe('invalid_input');
  });

  it('serves the catalog and the skill search', async () => {
    const { app } = await setup();

    const health = await app.inject({ method: 'GET', url: '/health' });
    expect(health.json().status).toBe('ok');
    expect(health.json().skills).toBe(100);

    const goals = await app.inject({ method: 'GET', url: '/goals' });
    expect(goals.json().goals.roles.length).toBeGreaterThan(0);

    const skills = await app.inject({ method: 'GET', url: '/skills?q=postgres' });
    expect(skills.json().skills.map((skill: { name: string }) => skill.name)).toContain('PostgreSQL');

    const notFound = await app.inject({ method: 'GET', url: '/nope' });
    expect(notFound.statusCode).toBe(404);
  });
});
