import { describe, expect, it } from 'vitest';
import { analyseGap } from '../src/domain/gap.js';
import { buildPath, diffPaths, goalFingerprint } from '../src/domain/path.js';
import type { Goal } from '../src/domain/types.js';
import { catalog } from './support/catalog.js';

const goalOf = (targets: Goal['targets'], patch: Partial<Goal> = {}): Goal => ({
  kind: 'custom',
  refId: null,
  title: 'Test goal',
  targets,
  added: [],
  removedSkillIds: [],
  updatedAt: '2026-12-04T10:00:00.000Z',
  ...patch,
});

describe('learning path', () => {
  it('turns gap depth into phases and keeps prerequisites in an earlier phase', async () => {
    const { graph } = await catalog();
    const goal = goalOf([{ skillId: 163, requiredLevel: 3 }]);
    const path = buildPath(analyseGap(graph, goal, []), goal, null);

    const bySkill = new Map(path.steps.map((step) => [step.skillId, step]));
    const nest = bySkill.get(163);
    const typescript = bySkill.get(26);
    const javascript = bySkill.get(7);

    expect(javascript?.phase).toBe(1);
    expect(typescript?.phase).toBe(2);
    expect(nest?.phase).toBe(3);
    expect(nest?.prerequisites).toContain('TypeScript');
    expect(typescript?.unlocks).toContain('Nest.js');
  });

  it('uses stable step ids so a diff can follow progress', async () => {
    const { graph } = await catalog();
    const goal = goalOf([{ skillId: 26, requiredLevel: 3 }]);
    const first = buildPath(analyseGap(graph, goal, []), goal, null);
    const second = buildPath(analyseGap(graph, goal, [{ skillId: 7, level: 2, source: 'self', updatedAt: '' }]), goal, first);

    expect(first.steps.map((step) => step.id)).toContain('step-26');
    const diff = diffPaths(first, second);
    expect(diff.removed.map((step) => step.skillId)).toEqual([7]);
    expect(diff.added).toHaveLength(0);
    expect(diff.goalChanged).toBe(false);
  });

  it('keeps the version while the goal and the step list stay the same', async () => {
    const { graph } = await catalog();
    const goal = goalOf([{ skillId: 26, requiredLevel: 3 }]);
    const first = buildPath(analyseGap(graph, goal, []), goal, null);
    const second = buildPath(analyseGap(graph, goal, []), goal, first);

    expect(first.version).toBe(1);
    expect(second.version).toBe(1);
    expect(diffPaths(first, second).added).toHaveLength(0);
  });

  it('bumps the version and flags the goal when the target changes', async () => {
    const { graph } = await catalog();
    const firstGoal = goalOf([{ skillId: 26, requiredLevel: 3 }]);
    const secondGoal = goalOf([{ skillId: 26, requiredLevel: 4 }]);

    const first = buildPath(analyseGap(graph, firstGoal, []), firstGoal, null);
    const second = buildPath(analyseGap(graph, secondGoal, []), secondGoal, first);

    expect(second.version).toBe(2);
    expect(goalFingerprint(firstGoal)).not.toBe(goalFingerprint(secondGoal));
    expect(diffPaths(first, second).goalChanged).toBe(true);
  });

  it('sums hours and never leaves a step without hours', async () => {
    const { graph } = await catalog();
    const goal = goalOf([{ skillId: 9, requiredLevel: 3 }]);
    const path = buildPath(analyseGap(graph, goal, []), goal, null);

    expect(path.totalHours).toBe(path.steps.reduce((sum, step) => sum + step.hours, 0));
    for (const step of path.steps) expect(step.hours).toBeGreaterThan(0);
  });
});
