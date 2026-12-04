import { createHash } from 'node:crypto';
import type { GapAnalysis } from './gap.js';
import type { Goal, LearningPath, PathStep } from './types.js';

/** A goal's identity for path versioning: same fingerprint, same plan. */
export function goalFingerprint(goal: Goal): string {
  const targets = [...goal.targets]
    .map((target) => `${target.skillId}:${target.requiredLevel}`)
    .sort()
    .join(',');
  const added = [...goal.added]
    .map((extra) => `${extra.skillId}:${extra.requiredLevel}`)
    .sort()
    .join(',');
  const removed = [...goal.removedSkillIds].sort((a, b) => a - b).join(',');
  const material = [goal.kind, goal.refId ?? 'custom', targets, added, removed].join('|');
  return createHash('sha1').update(material).digest('hex').slice(0, 12);
}

export const stepIdFor = (skillId: number): string => `step-${skillId}`;

/**
 * Turns a gap into an ordered path. Phase comes from the gap depth, so every
 * phase is a set of skills the user can work on in parallel.
 */
export function buildPath(gap: GapAnalysis, goal: Goal, previous: LearningPath | null): LearningPath {
  const steps: PathStep[] = gap.items.map((item) => ({
    id: stepIdFor(item.skillId),
    skillId: item.skillId,
    skillName: item.name,
    phase: item.depth + 1,
    currentLevel: item.currentLevel,
    targetLevel: item.requiredLevel,
    hours: item.hours,
    origin: item.origin,
    prerequisites: item.prerequisites,
    unlocks: item.unlocks,
  }));

  const unchanged =
    previous !== null &&
    previous.fingerprint === goalFingerprint(goal) &&
    previous.steps.length === steps.length &&
    previous.steps.every((step, index) => step.id === steps[index]?.id);

  return {
    version: unchanged && previous ? previous.version : (previous?.version ?? 0) + 1,
    fingerprint: goalFingerprint(goal),
    generatedAt: new Date().toISOString(),
    steps,
    totalHours: steps.reduce((sum, step) => sum + step.hours, 0),
  };
}

export interface PathDiff {
  added: PathStep[];
  removed: PathStep[];
  unchanged: PathStep[];
  /** True when the goal itself changed, not just progress. */
  goalChanged: boolean;
}

export function diffPaths(previous: LearningPath | null, next: LearningPath): PathDiff {
  const previousSteps = new Map(previous?.steps.map((step) => [step.id, step]) ?? []);
  const nextSteps = new Map(next.steps.map((step) => [step.id, step]));

  const added = next.steps.filter((step) => !previousSteps.has(step.id));
  const removed = (previous?.steps ?? []).filter((step) => !nextSteps.has(step.id));
  const unchanged = next.steps.filter((step) => previousSteps.has(step.id));

  return {
    added,
    removed,
    unchanged,
    goalChanged: previous !== null && previous.fingerprint !== next.fingerprint,
  };
}
