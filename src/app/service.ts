import { randomBytes } from 'node:crypto';
import { templateFor, type GoalCatalog, type TemplateKind } from '../data/catalog.js';
import type { ProfileRepository } from '../data/repository.js';
import { AppError, invalidInput, noGoal, notFound } from '../domain/errors.js';
import { analyseGap, type GapAnalysis } from '../domain/gap.js';
import type { SkillGraph } from '../domain/graph.js';
import { buildPath, diffPaths, type PathDiff } from '../domain/path.js';
import { buildProgress, type ProgressReport } from '../domain/progress.js';
import type {
  Completion,
  Goal,
  GoalKind,
  LearningPath,
  PathStep,
  Profile,
  SkillLevel,
  SkillRequirement,
  UserSkill,
} from '../domain/types.js';
import {
  AgentService,
  type AgentOptions,
  type AgentPlanResult,
  type ExtractionResult,
} from './agent.js';

export type ChangeReason =
  | 'profile_created'
  | 'skill_added'
  | 'skill_removed'
  | 'goal_set'
  | 'requirement_added'
  | 'requirement_removed'
  | 'requirement_restored'
  | 'step_completed';

export interface MutationResult {
  profile: Profile;
  gap: GapAnalysis | null;
  path: LearningPath | null;
  changes: PathDiff & { reason: ChangeReason };
}

export interface AddSkillInput {
  skillId?: number;
  name?: string;
  level: number;
  years?: number;
  source?: 'self' | 'agent';
}

export interface SetGoalInput {
  kind: GoalKind;
  id?: string;
  title?: string;
  targets?: SkillRequirement[];
}

export interface CompleteStepResult extends MutationResult {
  completed: PathStep;
  next: PathStep | null;
  progress: ProgressReport;
}

export interface ExtractResult extends ExtractionResult {
  applied: Array<{ skillId: number; skillName: string; level: SkillLevel }>;
  profile: Profile;
  gap: GapAnalysis | null;
  path: LearningPath | null;
  changes: (PathDiff & { reason: ChangeReason }) | null;
}

export interface LearningServiceOptions {
  graph: SkillGraph;
  catalog: GoalCatalog;
  repository: ProfileRepository;
  agent: AgentService;
  clock?: () => Date;
  idFactory?: () => string;
}

const emptyDiff = (): PathDiff => ({
  added: [],
  removed: [],
  unchanged: [],
  goalChanged: false,
});

const clampLevel = (value: number, min: number): SkillLevel =>
  Math.min(5, Math.max(min, Math.round(value))) as SkillLevel;

/**
 * Application layer. Every mutation ends in `#mutate`, which rebuilds the gap
 * and the path and returns the diff against the previous path. That single
 * rule is what makes "what happens if the path changes" answerable everywhere.
 */
export class LearningService {
  readonly #graph: SkillGraph;
  readonly #catalog: GoalCatalog;
  readonly #repository: ProfileRepository;
  readonly #agent: AgentService;
  readonly #clock: () => Date;
  readonly #idFactory: () => string;

  constructor(options: LearningServiceOptions) {
    this.#graph = options.graph;
    this.#catalog = options.catalog;
    this.#repository = options.repository;
    this.#agent = options.agent;
    this.#clock = options.clock ?? (() => new Date());
    this.#idFactory = options.idFactory ?? (() => `p_${randomBytes(4).toString('hex')}`);
  }

  get graph(): SkillGraph {
    return this.#graph;
  }

  get catalog(): GoalCatalog {
    return this.#catalog;
  }

  get agentService(): AgentService {
    return this.#agent;
  }

  listSkills(query: string, limit = 20) {
    return this.#graph.search(query, limit);
  }

  async listProfiles(): Promise<Profile[]> {
    const profiles = await this.#repository.list();
    return profiles.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  async createProfile(name: string): Promise<Profile> {
    const trimmed = name.trim();
    if (trimmed.length === 0) throw invalidInput('profile name must not be empty');

    const now = this.#clock().toISOString();
    const profile: Profile = {
      id: this.#idFactory(),
      name: trimmed,
      createdAt: now,
      updatedAt: now,
      skills: [],
      goal: null,
      path: null,
      completions: [],
    };
    await this.#repository.save(profile);
    return profile;
  }

  async getProfile(id: string): Promise<Profile> {
    const profile = await this.#repository.get(id);
    if (!profile) throw notFound('profile', id);
    return profile;
  }

  async addSkill(profileId: string, input: AddSkillInput): Promise<MutationResult> {
    const profile = await this.#requireProfile(profileId);
    const skillId = this.#resolveSkillId(input);
    const level = clampLevel(input.level, 0);
    this.#upsertSkill(profile, skillId, level, input.source ?? 'self', input.years);
    return this.#mutate(profile, 'skill_added');
  }

  async removeSkill(profileId: string, skillId: number): Promise<MutationResult> {
    const profile = await this.#requireProfile(profileId);
    const before = profile.skills.length;
    profile.skills = profile.skills.filter((skill) => skill.skillId !== skillId);
    if (profile.skills.length === before) throw notFound('profile skill', String(skillId));
    return this.#mutate(profile, 'skill_removed');
  }

  async setGoal(profileId: string, input: SetGoalInput): Promise<MutationResult> {
    const profile = await this.#requireProfile(profileId);
    profile.goal = this.#buildGoal(input);
    // Skill levels are the permanent record; completions belong to one goal.
    profile.completions = [];
    return this.#mutate(profile, 'goal_set');
  }

  async addRequirement(
    profileId: string,
    skillId: number,
    requiredLevel: number,
  ): Promise<MutationResult> {
    const profile = await this.#requireGoalProfile(profileId);
    const goal = profile.goal as Goal;
    this.#graph.require(skillId);
    const level = clampLevel(requiredLevel, 1);

    const existing = goal.added.find((extra) => extra.skillId === skillId);
    if (existing) existing.requiredLevel = level;
    else goal.added.push({ skillId, requiredLevel: level });

    goal.removedSkillIds = goal.removedSkillIds.filter((removed) => removed !== skillId);
    return this.#mutate(profile, 'requirement_added');
  }

  async removeRequirement(profileId: string, skillId: number): Promise<MutationResult> {
    const profile = await this.#requireGoalProfile(profileId);
    const goal = profile.goal as Goal;
    goal.added = goal.added.filter((extra) => extra.skillId !== skillId);
    if (!goal.removedSkillIds.includes(skillId)) goal.removedSkillIds.push(skillId);
    return this.#mutate(profile, 'requirement_removed');
  }

  async restoreRequirement(profileId: string, skillId: number): Promise<MutationResult> {
    const profile = await this.#requireGoalProfile(profileId);
    const goal = profile.goal as Goal;
    goal.removedSkillIds = goal.removedSkillIds.filter((removed) => removed !== skillId);
    return this.#mutate(profile, 'requirement_restored');
  }

  async completeStep(profileId: string, stepId: string): Promise<CompleteStepResult> {
    const profile = await this.#requireProfile(profileId);
    const path = profile.path;
    if (!path) throw noGoal(profileId);

    const step = path.steps.find((candidate) => candidate.id === stepId);
    if (!step) {
      throw new AppError('not_found', `step '${stepId}' is not in the current path`, 404, {
        stepId,
        hint: 'the path may have changed, request GET /profiles/:id/path again',
      });
    }

    this.#upsertSkill(profile, step.skillId, step.targetLevel, 'self');
    const completion: Completion = {
      stepId: step.id,
      skillId: step.skillId,
      skillName: step.skillName,
      level: step.targetLevel,
      completedAt: this.#clock().toISOString(),
    };
    profile.completions = [...profile.completions.filter((entry) => entry.stepId !== stepId), completion];

    const result = await this.#mutate(profile, 'step_completed');
    const progress = buildProgress(
      result.gap ?? { goalTitle: step.skillName, items: [], met: [], removedSkillIds: [], totalHours: 0, percentComplete: 100 },
      result.path ?? { version: path.version, fingerprint: path.fingerprint, generatedAt: path.generatedAt, steps: [], totalHours: 0 },
      profile.completions,
    );

    return {
      ...result,
      completed: step,
      next: result.path?.steps[0] ?? null,
      progress,
    };
  }

  async getGap(profileId: string): Promise<GapAnalysis> {
    const profile = await this.#requireGoalProfile(profileId);
    return analyseGap(this.#graph, profile.goal as Goal, profile.skills);
  }

  async getPath(profileId: string): Promise<LearningPath> {
    const profile = await this.#requireGoalProfile(profileId);
    const gap = analyseGap(this.#graph, profile.goal as Goal, profile.skills);
    return buildPath(gap, profile.goal as Goal, profile.path);
  }

  async getProgress(profileId: string): Promise<{ progress: ProgressReport; gap: GapAnalysis; path: LearningPath }> {
    const profile = await this.#requireGoalProfile(profileId);
    const gap = analyseGap(this.#graph, profile.goal as Goal, profile.skills);
    const path = buildPath(gap, profile.goal as Goal, profile.path);
    return { progress: buildProgress(gap, path, profile.completions), gap, path };
  }

  async plan(profileId: string, options: AgentOptions = {}): Promise<AgentPlanResult> {
    const profile = await this.#requireGoalProfile(profileId);
    const gap = analyseGap(this.#graph, profile.goal as Goal, profile.skills);
    const path = buildPath(gap, profile.goal as Goal, profile.path);
    return this.#agent.plan(gap, path, options);
  }

  async extractSkills(
    profileId: string,
    text: string,
    options: AgentOptions & { apply?: boolean } = {},
  ): Promise<ExtractResult> {
    if (text.trim().length === 0) throw invalidInput('text must not be empty');

    const profile = await this.getProfile(profileId);
    const result = await this.#agent.extract(text, options);

    const applied: ExtractResult['applied'] = [];
    if (options.apply) {
      for (const candidate of result.candidates) {
        if (!candidate.matched) continue;
        const level = candidate.level as SkillLevel;
        const current = this.#levelOf(profile, candidate.matched.skillId);
        this.#upsertSkill(profile, candidate.matched.skillId, Math.max(current, level) as SkillLevel, 'agent', candidate.years);
        applied.push({
          skillId: candidate.matched.skillId,
          skillName: candidate.matched.skillName,
          level,
        });
      }
    }

    if (applied.length === 0) {
      return {
        ...result,
        applied,
        profile,
        gap: null,
        path: null,
        changes: null,
      };
    }

    const mutation = await this.#mutate(profile, 'skill_added');
    return {
      ...result,
      applied,
      profile,
      gap: mutation.gap,
      path: mutation.path,
      changes: mutation.changes,
    };
  }

  async #requireProfile(id: string): Promise<Profile> {
    return this.getProfile(id);
  }

  async #requireGoalProfile(id: string): Promise<Profile> {
    const profile = await this.#requireProfile(id);
    if (!profile.goal) throw noGoal(id);
    return profile;
  }

  #levelOf(profile: Profile, skillId: number): SkillLevel {
    return profile.skills.find((skill) => skill.skillId === skillId)?.level ?? 0;
  }

  #upsertSkill(
    profile: Profile,
    skillId: number,
    level: SkillLevel,
    source: 'self' | 'agent',
    years?: number,
  ): void {
    this.#graph.require(skillId);
    const updatedAt = this.#clock().toISOString();
    const existing = profile.skills.find((skill) => skill.skillId === skillId);
    if (existing) {
      existing.level = level;
      existing.source = source;
      existing.updatedAt = updatedAt;
      if (years !== undefined) existing.years = years;
      return;
    }
    const skill: UserSkill = { skillId, level, source, updatedAt };
    if (years !== undefined) skill.years = years;
    profile.skills.push(skill);
  }

  #resolveSkillId(input: { skillId?: number; name?: string }): number {
    if (input.skillId !== undefined) return this.#graph.require(input.skillId).id;

    const name = input.name?.trim() ?? '';
    if (name.length === 0) throw invalidInput('either skillId or name is required');

    const exact = this.#graph.all().filter((node) => node.name.toLowerCase() === name.toLowerCase());
    if (exact.length === 1) return exact[0]!.id;

    const matches = this.#graph.search(name, 5);
    if (matches.length === 0) throw notFound('skill', name);
    if (matches.length === 1) return matches[0]!.id;

    throw new AppError('ambiguous_skill', `'${name}' matches more than one skill`, 409, {
      candidates: matches.map((node) => ({ id: node.id, name: node.name })),
    });
  }

  #buildGoal(input: SetGoalInput): Goal {
    const now = this.#clock().toISOString();

    if (input.kind === 'custom') {
      if (!input.title || input.title.trim().length === 0) {
        throw invalidInput('custom goals need a title');
      }
      if (!input.targets || input.targets.length === 0) {
        throw invalidInput('custom goals need at least one target skill');
      }
      return {
        kind: 'custom',
        refId: null,
        title: input.title.trim(),
        targets: input.targets.map((target) => this.#validateTarget(target)),
        added: [],
        removedSkillIds: [],
        updatedAt: now,
      };
    }

    const kind = input.kind as TemplateKind;
    if (!input.id) throw invalidInput(`${kind} goals need a catalog id`);
    const template = templateFor(this.#catalog, kind, input.id);
    if (!template) throw notFound(`${kind} goal`, input.id);

    return {
      kind,
      refId: template.id,
      title: template.title,
      targets: template.targets.map((target) => this.#validateTarget(target)),
      added: [],
      removedSkillIds: [],
      updatedAt: now,
    };
  }

  #validateTarget(target: SkillRequirement): SkillRequirement {
    this.#graph.require(target.skillId);
    return { skillId: target.skillId, requiredLevel: clampLevel(target.requiredLevel, 1) };
  }

  #rebuild(profile: Profile): { gap: GapAnalysis | null; path: LearningPath | null; diff: PathDiff } {
    if (!profile.goal) {
      profile.path = null;
      return { gap: null, path: null, diff: emptyDiff() };
    }
    const gap = analyseGap(this.#graph, profile.goal, profile.skills);
    const path = buildPath(gap, profile.goal, profile.path);
    const diff = diffPaths(profile.path, path);
    profile.path = path;
    return { gap, path, diff };
  }

  async #mutate(profile: Profile, reason: ChangeReason): Promise<MutationResult> {
    const { gap, path, diff } = this.#rebuild(profile);
    profile.updatedAt = this.#clock().toISOString();
    await this.#repository.save(profile);
    return { profile, gap, path, changes: { ...diff, reason } };
  }
}
