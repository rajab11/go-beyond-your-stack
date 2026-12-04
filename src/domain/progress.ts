import type { GapAnalysis } from './gap.js';
import type { Completion, LearningPath, PathStep } from './types.js';

export interface PhaseGroup {
  phase: number;
  title: string;
  hours: number;
  steps: PathStep[];
}

export interface NextAction {
  step: PathStep;
  canStart: boolean;
  /** Open prerequisites that still block this step. */
  blockedBy: string[];
}

export interface ProgressReport {
  goalTitle: string;
  percentComplete: number;
  openSteps: number;
  completedSteps: Completion[];
  totalHours: number;
  remainingHours: number;
  phases: PhaseGroup[];
  canStartNow: PathStep[];
  next: NextAction | null;
}

const PHASE_TITLES = ['Foundations', 'Core skills', 'Applied practice', 'Advanced', 'Mastery'];

export const phaseTitle = (phase: number): string =>
  PHASE_TITLES[Math.min(phase, PHASE_TITLES.length) - 1] ?? `Phase ${phase}`;

/**
 * A step is startable when none of its prerequisites are still open. Because
 * the path only contains open skills, an empty prerequisite list means "nothing
 * else has to come first".
 */
export function canStart(step: PathStep): boolean {
  return step.prerequisites.length === 0;
}

export function buildProgress(
  gap: GapAnalysis,
  path: LearningPath,
  completions: readonly Completion[],
): ProgressReport {
  const phases = new Map<number, PhaseGroup>();
  for (const step of path.steps) {
    const group = phases.get(step.phase) ?? {
      phase: step.phase,
      title: phaseTitle(step.phase),
      hours: 0,
      steps: [],
    };
    group.steps.push(step);
    group.hours += step.hours;
    phases.set(step.phase, group);
  }

  const orderedPhases = [...phases.values()].sort((a, b) => a.phase - b.phase);
  const firstOpenPhase = orderedPhases[0]?.phase ?? null;
  const canStartNow = path.steps.filter((step) => step.phase === firstOpenPhase);

  const nextStep = path.steps[0] ?? null;
  const next: NextAction | null = nextStep
    ? { step: nextStep, canStart: canStart(nextStep), blockedBy: nextStep.prerequisites }
    : null;

  return {
    goalTitle: gap.goalTitle,
    percentComplete: gap.percentComplete,
    openSteps: path.steps.length,
    completedSteps: [...completions],
    totalHours: path.totalHours,
    remainingHours: path.totalHours,
    phases: orderedPhases,
    canStartNow,
    next,
  };
}
