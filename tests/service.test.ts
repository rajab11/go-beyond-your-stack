import { describe, expect, it } from 'vitest';
import { AppError } from '../src/domain/errors.js';
import { buildService } from './helpers.js';

const expectAppError = async (promise: Promise<unknown>, code: string): Promise<void> => {
  await expect(promise).rejects.toBeInstanceOf(AppError);
  await promise.catch((error: AppError) => expect(error.code).toBe(code));
};

describe('LearningService', () => {
  it('walks a profile from goal to progress in one flow', async () => {
    const { service } = await buildService();
    const profile = await service.createProfile('Rajab');

    const withGoal = await service.setGoal(profile.id, { kind: 'stack', id: 'typescript-node' });
    expect(withGoal.gap?.items.length).toBeGreaterThan(0);
    expect(withGoal.path?.version).toBe(1);

    const withSkill = await service.addSkill(profile.id, { name: 'javascript', level: 3, years: 4 });
    expect(withSkill.gap?.met.map((skill) => skill.skillId)).toContain(7);
    expect(withSkill.changes.removed.map((step) => step.skillId)).toContain(7);

    const firstStep = withSkill.path?.steps[0];
    expect(firstStep).toBeDefined();

    const completed = await service.completeStep(profile.id, (firstStep as { id: string }).id);
    expect(completed.completed.skillId).toBe((firstStep as { skillId: number }).skillId);
    expect(completed.changes.removed.map((step) => step.id)).toContain(
      (firstStep as { id: string }).id,
    );
    expect(completed.progress.percentComplete).toBeGreaterThan(0);
    expect(completed.profile.completions).toHaveLength(1);

    const progress = await service.getProgress(profile.id);
    expect(progress.progress.next?.step.id).not.toBe((firstStep as { id: string }).id);
    expect(progress.progress.completedSteps).toHaveLength(1);
  });

  it('explains what a goal change does to the path', async () => {
    const { service } = await buildService();
    const profile = await service.createProfile('Rajab');
    await service.setGoal(profile.id, { kind: 'stack', id: 'typescript-node' });

    const changed = await service.setGoal(profile.id, { kind: 'role', id: 'data-engineer' });
    expect(changed.changes.goalChanged).toBe(true);
    expect(changed.changes.added.length).toBeGreaterThan(0);
    expect(changed.changes.removed.length).toBeGreaterThan(0);
    expect(changed.profile.completions).toHaveLength(0);
  });

  it('lets the user add and remove extra requirements', async () => {
    const { service } = await buildService();
    const profile = await service.createProfile('Rajab');
    await service.setGoal(profile.id, { kind: 'stack', id: 'typescript-node' });

    const added = await service.addRequirement(profile.id, 14, 3);
    expect(added.gap?.items.map((item) => item.skillId)).toContain(14);

    const removed = await service.removeRequirement(profile.id, 14);
    expect(removed.gap?.items.map((item) => item.skillId)).not.toContain(14);
    expect(removed.gap?.removedSkillIds).toContain(14);

    const restored = await service.restoreRequirement(profile.id, 14);
    expect(restored.gap?.removedSkillIds).not.toContain(14);
  });

  it('clamps levels to the 0-5 scale', async () => {
    const { service } = await buildService();
    const profile = await service.createProfile('Rajab');
    const result = await service.addSkill(profile.id, { name: 'SQL', level: 99 });

    expect(result.profile.skills[0]?.level).toBe(5);
  });

  it('rejects an ambiguous skill name instead of guessing', async () => {
    const { service } = await buildService();
    const profile = await service.createProfile('Rajab');
    await expectAppError(service.addSkill(profile.id, { name: 'react', level: 2 }), 'ambiguous_skill');
  });

  it('refuses to build a path without a goal', async () => {
    const { service } = await buildService();
    const profile = await service.createProfile('Rajab');
    await expectAppError(service.getGap(profile.id), 'no_goal');
    await expectAppError(service.getPath(profile.id), 'no_goal');
  });

  it('reports missing profiles and steps with 404 errors', async () => {
    const { service } = await buildService();
    await expectAppError(service.getProfile('p_missing'), 'not_found');

    const profile = await service.createProfile('Rajab');
    await service.setGoal(profile.id, { kind: 'stack', id: 'typescript-node' });
    await expectAppError(service.completeStep(profile.id, 'step-999999'), 'not_found');
  });

  it('rejects unknown catalog goals', async () => {
    const { service } = await buildService();
    const profile = await service.createProfile('Rajab');
    await expectAppError(service.setGoal(profile.id, { kind: 'role', id: 'astronaut' }), 'not_found');
  });
});
