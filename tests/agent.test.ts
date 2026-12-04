import { describe, expect, it } from 'vitest';
import {
  fallbackPlan,
  matchSkillName,
  scanTextForSkills,
  type AgentPlan,
} from '../src/app/agent.js';
import { analyseGap } from '../src/domain/gap.js';
import { buildPath } from '../src/domain/path.js';
import type { Goal, SkillLevel, UserSkill } from '../src/domain/types.js';
import { buildService, catalog, FakeLlm, VALID_PLAN } from './helpers.js';

const goalOf = (): Goal => ({
  kind: 'custom',
  refId: null,
  title: 'Test goal',
  targets: [{ skillId: 26, requiredLevel: 3 }],
  added: [],
  removedSkillIds: [],
  updatedAt: '2026-12-04T10:00:00.000Z',
});

const skill = (skillId: number, level: SkillLevel): UserSkill => ({
  skillId,
  level,
  source: 'self',
  updatedAt: '2026-12-04T10:00:00.000Z',
});

describe('skill name matching', () => {
  it('matches exact names, aliases and shorthand', async () => {
    const { graph } = await catalog();
    expect(matchSkillName(graph, 'TypeScript')?.skillId).toBe(26);
    expect(matchSkillName(graph, 'ts')?.skillId).toBe(26);
    expect(matchSkillName(graph, 'postgres')?.skillId).toBe(14);
    expect(matchSkillName(graph, 'k8s')?.skillId).toBe(88);
  });

  it('returns null instead of guessing when nothing is close', async () => {
    const { graph } = await catalog();
    expect(matchSkillName(graph, 'welding')).toBeNull();
    expect(matchSkillName(graph, '  ')).toBeNull();
  });
});

describe('deterministic text scan', () => {
  it('finds skills and keeps the sentence as evidence', async () => {
    const { graph } = await catalog();
    const found = scanTextForSkills(
      graph,
      'Maintained PostgreSQL pipelines. Built TypeScript services for 4 years.',
    );

    const names = found.map((entry) => entry.name);
    expect(names).toContain('PostgreSQL');
    expect(names).toContain('TypeScript');
    expect(found.find((entry) => entry.name === 'TypeScript')?.years).toBe(4);
    expect(found.find((entry) => entry.name === 'TypeScript')?.evidence).toContain('TypeScript');
  });

  it('does not invent skills that are not in the text', async () => {
    const { graph } = await catalog();
    const found = scanTextForSkills(graph, 'I like long walks and cooking.');
    expect(found).toHaveLength(0);
  });
});

describe('agent plan', () => {
  it('uses the LLM when the answer matches the schema', async () => {
    const llm = new FakeLlm(() => VALID_PLAN);
    const { service } = await buildService(llm);
    const profile = await service.createProfile('Rajab');
    await service.setGoal(profile.id, { kind: 'stack', id: 'typescript-node' });

    const result = await service.plan(profile.id);

    expect(result.meta.source).toBe('llm');
    expect(result.meta.model).toBe('fake-model');
    expect(result.plan.weeks[0]?.title).toContain('Week 1');
    expect(llm.calls).toHaveLength(1);
    expect(llm.calls[0]?.user).toContain('TypeScript');
  });

  it('falls back when the model returns prose instead of JSON', async () => {
    const llm = new FakeLlm(() => 'Sure! Here is a plan: study hard.');
    const { service } = await buildService(llm);
    const profile = await service.createProfile('Rajab');
    await service.setGoal(profile.id, { kind: 'stack', id: 'typescript-node' });

    const result = await service.plan(profile.id);

    expect(result.meta.source).toBe('fallback');
    expect(result.meta.errorCode).toBe('invalid_json');
    expect(result.plan.weeks.length).toBeGreaterThan(0);
  });

  it('falls back when the JSON shape is wrong', async () => {
    const llm = new FakeLlm(() => '{"summary":"x","weeks":[{"title":1}]}');
    const { service } = await buildService(llm);
    const profile = await service.createProfile('Rajab');
    await service.setGoal(profile.id, { kind: 'stack', id: 'php' });

    const result = await service.plan(profile.id);

    expect(result.meta.source).toBe('fallback');
    expect(result.meta.errorCode).toBe('invalid_response');
  });

  it('does not call the LLM when the goal is already met', async () => {
    const llm = new FakeLlm(() => VALID_PLAN);
    const { service } = await buildService(llm);
    const profile = await service.createProfile('Rajab');
    await service.setGoal(profile.id, {
      kind: 'custom',
      title: 'Just JavaScript',
      targets: [{ skillId: 7, requiredLevel: 2 }],
    });
    await service.addSkill(profile.id, { name: 'JavaScript', level: 4 });

    const result = await service.plan(profile.id);

    expect(result.meta.source).toBe('no_gap');
    expect(llm.calls).toHaveLength(0);
  });

  it('splits the fallback plan into weeks of at most twelve hours', async () => {
    const { graph } = await catalog();
    const goal = goalOf();
    const gap = analyseGap(graph, goal, []);
    const path = buildPath(gap, goal, null);

    const plan: AgentPlan = fallbackPlan(gap, path, 'test');
    expect(plan.weeks.length).toBeLessThanOrEqual(8);
    for (const week of plan.weeks) expect(week.hours).toBeLessThanOrEqual(80);
    expect(plan.weeks[0]?.skills.length).toBeGreaterThan(0);
  });
});

describe('agent extraction', () => {
  it('maps the model output onto the skill graph and can apply it', async () => {
    const llm = new FakeLlm(() =>
      JSON.stringify({
        skills: [
          { name: 'TypeScript', level: 4, years: 4, evidence: 'four years of TypeScript' },
          { name: 'Underwater basket weaving', level: 3 },
        ],
      }),
    );
    const { service } = await buildService(llm);
    const profile = await service.createProfile('Rajab');

    const result = await service.extractSkills(profile.id, 'four years of TypeScript', {
      apply: true,
    });

    expect(result.meta.source).toBe('llm');
    expect(result.candidates[0]?.matched?.skillId).toBe(26);
    expect(result.unmapped).toEqual(['Underwater basket weaving']);
    expect(result.applied).toEqual([{ skillId: 26, skillName: 'TypeScript', level: 4 }]);
    expect(result.profile.skills[0]?.source).toBe('agent');
  });

  it('falls back to the text scan when extraction fails', async () => {
    const llm = new FakeLlm(() => 'not json at all');
    const { service } = await buildService(llm);
    const profile = await service.createProfile('Rajab');

    const result = await service.extractSkills(profile.id, 'Worked with PostgreSQL and SQL.');

    expect(result.meta.source).toBe('fallback');
    expect(result.meta.errorCode).toBe('invalid_json');
    expect(result.candidates.map((candidate) => candidate.name)).toContain('PostgreSQL');
  });
});
