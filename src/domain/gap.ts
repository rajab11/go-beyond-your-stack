import type { SkillGraph } from './graph.js';
import type { Goal, RequirementOrigin, SkillLevel, UserSkill } from './types.js';

/**
 * A prerequisite is needed at foundation level unless the goal itself asks for
 * more. This keeps the gap honest ("learn enough SQL to write a join") without
 * turning every chain into an expert-level wish list.
 */
export const PREREQUISITE_LEVEL: SkillLevel = 2;

export interface Requirement {
  skillId: number;
  requiredLevel: SkillLevel;
  origin: RequirementOrigin;
}

export interface GapItem {
  skillId: number;
  name: string;
  label: string;
  currentLevel: SkillLevel;
  requiredLevel: SkillLevel;
  origin: RequirementOrigin;
  /** Depth inside the needed set, so phase 1 is always startable today. */
  depth: number;
  hours: number;
  /** Needed skills that this one unblocks. */
  unlocks: string[];
  /** Needed skills that must come first. */
  prerequisites: string[];
}

export interface MetSkill {
  skillId: number;
  name: string;
  level: SkillLevel;
  requiredLevel: SkillLevel;
  origin: RequirementOrigin;
}

export interface GapAnalysis {
  goalTitle: string;
  items: GapItem[];
  met: MetSkill[];
  /** Skills the user removed from the derived requirements. */
  removedSkillIds: number[];
  totalHours: number;
  percentComplete: number;
}

const ORIGIN_RANK: Record<RequirementOrigin, number> = {
  goal: 0,
  added: 1,
  prerequisite: 2,
};

export function hoursForSkill(currentLevel: SkillLevel, requiredLevel: SkillLevel): number {
  const levels = Math.max(0, requiredLevel - currentLevel);
  return Math.max(2, levels * 4);
}

/**
 * Expands the goal into every skill it needs, prerequisites included.
 * Removal happens last, so a removed skill also removes its own prerequisites
 * only if nothing else needs them.
 */
export function resolveRequirements(goal: Goal, graph: SkillGraph): Map<number, Requirement> {
  const requirements = new Map<number, Requirement>();

  /** Returns true when the requirement is new or was raised. */
  const put = (skillId: number, level: SkillLevel, origin: RequirementOrigin): boolean => {
    graph.require(skillId);
    const existing = requirements.get(skillId);
    if (!existing) {
      requirements.set(skillId, { skillId, requiredLevel: level, origin });
      return true;
    }
    if (level <= existing.requiredLevel) return false;
    existing.requiredLevel = level;
    if (ORIGIN_RANK[origin] < ORIGIN_RANK[existing.origin]) existing.origin = origin;
    return true;
  };

  for (const target of goal.targets) put(target.skillId, target.requiredLevel, 'goal');
  for (const extra of goal.added) put(extra.skillId, extra.requiredLevel, 'added');

  const queue = [...requirements.keys()];
  while (queue.length > 0) {
    const skillId = queue.shift() as number;
    const requirement = requirements.get(skillId) as Requirement;
    const prerequisiteLevel = Math.min(
      requirement.requiredLevel,
      PREREQUISITE_LEVEL,
    ) as SkillLevel;

    for (const prerequisite of graph.prerequisitesOf(skillId)) {
      if (put(prerequisite, prerequisiteLevel, 'prerequisite')) queue.push(prerequisite);
    }
  }

  for (const removed of goal.removedSkillIds) requirements.delete(removed);
  return requirements;
}

export function analyseGap(
  graph: SkillGraph,
  goal: Goal,
  skills: readonly UserSkill[],
): GapAnalysis {
  const requirements = resolveRequirements(goal, graph);
  const levelBySkill = new Map<number, SkillLevel>();
  for (const skill of skills) levelBySkill.set(skill.skillId, skill.level);

  // Depth only counts prerequisites that are still part of the needed set, so
  // removing a skill can flatten the path instead of leaving a phantom phase.
  const depthCache = new Map<number, number>();
  const depthOf = (skillId: number, trail: Set<number> = new Set()): number => {
    const cached = depthCache.get(skillId);
    if (cached !== undefined) return cached;
    if (trail.has(skillId)) return 0;

    trail.add(skillId);
    const openPrerequisites = graph
      .prerequisitesOf(skillId)
      .filter((prerequisite) => requirements.has(prerequisite));
    const depth =
      openPrerequisites.length === 0
        ? 0
        : 1 + Math.max(...openPrerequisites.map((p) => depthOf(p, trail)));
    trail.delete(skillId);
    depthCache.set(skillId, depth);
    return depth;
  };

  const unlockMap = new Map<number, string[]>();
  for (const skillId of requirements.keys()) {
    for (const prerequisite of graph.prerequisitesOf(skillId)) {
      if (!requirements.has(prerequisite)) continue;
      const names = unlockMap.get(prerequisite) ?? [];
      names.push(graph.nameOf(skillId));
      unlockMap.set(prerequisite, names);
    }
  }

  const items: GapItem[] = [];
  const met: MetSkill[] = [];

  for (const requirement of requirements.values()) {
    const currentLevel = levelBySkill.get(requirement.skillId) ?? 0;
    if (currentLevel >= requirement.requiredLevel) {
      met.push({
        skillId: requirement.skillId,
        name: graph.nameOf(requirement.skillId),
        level: currentLevel,
        requiredLevel: requirement.requiredLevel,
        origin: requirement.origin,
      });
      continue;
    }

    items.push({
      skillId: requirement.skillId,
      name: graph.nameOf(requirement.skillId),
      label: graph.label(requirement.skillId),
      currentLevel,
      requiredLevel: requirement.requiredLevel,
      origin: requirement.origin,
      depth: depthOf(requirement.skillId),
      hours: hoursForSkill(currentLevel, requirement.requiredLevel),
      unlocks: (unlockMap.get(requirement.skillId) ?? []).sort(),
      prerequisites: graph
        .prerequisitesOf(requirement.skillId)
        .filter((prerequisite) => requirements.has(prerequisite))
        .map((prerequisite) => graph.nameOf(prerequisite))
        .sort(),
    });
  }

  items.sort((a, b) => a.depth - b.depth || a.name.localeCompare(b.name));
  met.sort((a, b) => a.name.localeCompare(b.name));

  const total = items.length + met.length;
  return {
    goalTitle: goal.title,
    items,
    met,
    removedSkillIds: [...goal.removedSkillIds],
    totalHours: items.reduce((sum, item) => sum + item.hours, 0),
    percentComplete: total === 0 ? 0 : Math.round((met.length / total) * 100),
  };
}
