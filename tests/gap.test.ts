import { describe, expect, it } from 'vitest';
import { analyseGap, resolveRequirements } from '../src/domain/gap.js';
import type { Goal, SkillLevel, SkillRequirement, UserSkill } from '../src/domain/types.js';
import { catalog } from './support/catalog.js';

const goalOf = (targets: SkillRequirement[], patch: Partial<Goal> = {}): Goal => ({
  kind: 'custom',
  refId: null,
  title: 'Test goal',
  targets,
  added: [],
  removedSkillIds: [],
  updatedAt: '2026-12-04T10:00:00.000Z',
  ...patch,
});

const skill = (skillId: number, level: SkillLevel): UserSkill => ({
  skillId,
  level,
  source: 'self',
  updatedAt: '2026-12-04T10:00:00.000Z',
});

describe('gap analysis', () => {
  it('adds direct and transitive prerequisites to the requirement set', async () => {
    const { graph } = await catalog();
    const requirements = resolveRequirements(goalOf([{ skillId: 163, requiredLevel: 3 }]), graph);

    expect(requirements.get(163)?.origin).toBe('goal');
    expect(requirements.get(26)).toEqual({
      skillId: 26,
      requiredLevel: 2,
      origin: 'prerequisite',
    });
    expect(requirements.get(7)?.requiredLevel).toBe(2);
  });

  it('never asks for more than foundation level on a prerequisite', async () => {
    const { graph } = await catalog();
    const requirements = resolveRequirements(goalOf([{ skillId: 26, requiredLevel: 5 }]), graph);
    expect(requirements.get(7)?.requiredLevel).toBe(2);
    expect(requirements.get(26)?.requiredLevel).toBe(5);
  });

  it('keeps the higher level when a skill is both goal target and prerequisite', async () => {
    const { graph } = await catalog();
    const requirements = resolveRequirements(
      goalOf([
        { skillId: 163, requiredLevel: 3 },
        { skillId: 26, requiredLevel: 4 },
      ]),
      graph,
    );
    expect(requirements.get(26)).toEqual({ skillId: 26, requiredLevel: 4, origin: 'goal' });
  });

  it('moves a skill from the gap to "met" once the level is reached', async () => {
    const { graph } = await catalog();
    const goal = goalOf([{ skillId: 26, requiredLevel: 3 }]);

    const before = analyseGap(graph, goal, []);
    expect(before.items.map((item) => item.skillId)).toContain(7);
    expect(before.items.map((item) => item.skillId)).toContain(26);
    expect(before.percentComplete).toBe(0);

    const after = analyseGap(graph, goal, [skill(7, 3)]);
    expect(after.items.map((item) => item.skillId)).not.toContain(7);
    expect(after.met.map((entry) => entry.skillId)).toContain(7);
    expect(after.percentComplete).toBe(50);
  });

  it('drops removed skills from the derived requirements', async () => {
    const { graph } = await catalog();
    const goal = goalOf([{ skillId: 26, requiredLevel: 3 }], { removedSkillIds: [7] });
    const gap = analyseGap(graph, goal, []);

    expect(gap.items.map((item) => item.skillId)).toEqual([26]);
    expect(gap.removedSkillIds).toEqual([7]);
  });

  it('raises the bar for added skills and their prerequisites', async () => {
    const { graph } = await catalog();
    const goal = goalOf([{ skillId: 26, requiredLevel: 2 }], {
      added: [{ skillId: 14, requiredLevel: 4 }],
    });
    const gap = analyseGap(graph, goal, []);

    expect(gap.items.find((item) => item.skillId === 14)).toMatchObject({
      requiredLevel: 4,
      origin: 'added',
      prerequisites: ['SQL'],
    });
    expect(gap.items.find((item) => item.skillId === 92)?.requiredLevel).toBe(2);
  });

  it('orders the gap by depth so phase 1 has no open prerequisites', async () => {
    const { graph } = await catalog();
    const gap = analyseGap(graph, goalOf([{ skillId: 163, requiredLevel: 3 }]), []);

    const firstBlocked = gap.items.find((item) => item.prerequisites.length > 0);
    expect(firstBlocked?.depth).toBeGreaterThan(0);
    const first = gap.items[0];
    expect(first?.prerequisites).toEqual([]);
  });

  it('reports what a missing skill unlocks', async () => {
    const { graph } = await catalog();
    const gap = analyseGap(graph, goalOf([{ skillId: 9, requiredLevel: 3 }]), []);
    const javascript = gap.items.find((item) => item.skillId === 7);
    expect(javascript?.unlocks).toContain('React.js');
  });
});
