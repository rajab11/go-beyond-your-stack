/**
 * Domain types. Levels are 0-5 so that "no experience" is explicit rather than
 * a missing entry: a missing entry would make a gap and a zero-level skill
 * indistinguishable in the audit trail.
 */

export type SkillLevel = 0 | 1 | 2 | 3 | 4 | 5;

export interface SkillNode {
  readonly id: number;
  readonly name: string;
  readonly parentId: number | null;
}

export interface SkillRequirement {
  skillId: number;
  /** Level the goal expects. Prerequisites are derived, never listed by hand. */
  requiredLevel: SkillLevel;
}

export interface UserSkill {
  skillId: number;
  level: SkillLevel;
  years?: number;
  /** `agent` marks skills the LLM extracted from free text and the user accepted. */
  source: 'self' | 'agent';
  updatedAt: string;
}

export type GoalKind = 'role' | 'stack' | 'project' | 'custom';

export interface Goal {
  kind: GoalKind;
  /** Catalog id for role/stack goals, `null` for a hand-written goal. */
  refId: string | null;
  title: string;
  /** Skills the goal itself demands. */
  targets: SkillRequirement[];
  /** Skills the user added on top of the goal. */
  added: SkillRequirement[];
  /** Skills the user removed from the derived gap. */
  removedSkillIds: number[];
  updatedAt: string;
}

export type RequirementOrigin = 'goal' | 'added' | 'prerequisite';

export interface PathStep {
  /** Stable across recomputations, which is what makes path diffs meaningful. */
  id: string;
  skillId: number;
  skillName: string;
  phase: number;
  currentLevel: SkillLevel;
  targetLevel: SkillLevel;
  hours: number;
  origin: RequirementOrigin;
  prerequisites: string[];
  unlocks: string[];
}

export interface LearningPath {
  version: number;
  /** Goal fingerprint the path was built for. */
  fingerprint: string;
  generatedAt: string;
  steps: PathStep[];
  totalHours: number;
}

export interface Completion {
  stepId: string;
  skillId: number;
  skillName: string;
  level: SkillLevel;
  completedAt: string;
}

export interface Profile {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  skills: UserSkill[];
  goal: Goal | null;
  path: LearningPath | null;
  completions: Completion[];
}
