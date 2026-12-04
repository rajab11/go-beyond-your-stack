import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { AppError } from '../domain/errors.js';
import { SkillGraph } from '../domain/graph.js';
import type { GoalKind, SkillLevel, SkillRequirement } from '../domain/types.js';

const levelSchema = z.number().int().min(1).max(5);

const requiredLevelSchema = levelSchema.transform((value) => value as SkillLevel);

const skillFileSchema = z.array(
  z.object({
    id: z.number().int().positive(),
    name: z.string().min(1),
    parent_id: z.number().int().positive().nullable(),
  }),
);

const prerequisitesFileSchema = z.record(z.string(), z.array(z.number().int().positive()));

const goalTemplateSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  targets: z
    .array(z.object({ skillId: z.number().int().positive(), requiredLevel: requiredLevelSchema }))
    .min(1),
});

const goalsFileSchema = z.object({
  roles: z.array(goalTemplateSchema),
  stacks: z.array(goalTemplateSchema),
  projects: z.array(goalTemplateSchema),
});

export interface GoalTemplate {
  id: string;
  title: string;
  targets: SkillRequirement[];
}

export interface GoalCatalog {
  roles: GoalTemplate[];
  stacks: GoalTemplate[];
  projects: GoalTemplate[];
}

export interface Catalog {
  graph: SkillGraph;
  goals: GoalCatalog;
}

export type TemplateKind = Exclude<GoalKind, 'custom'>;

/** Repository root: three levels up from `src/data/catalog.ts`. */
export const projectRoot = (): string => fileURLToPath(new URL('../..', import.meta.url));

async function readJson(fileName: string, rootDir: string): Promise<unknown> {
  const filePath = path.join(rootDir, fileName);
  try {
    return JSON.parse(await readFile(filePath, 'utf8'));
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new AppError('invalid_graph', `cannot read ${fileName}: ${reason}`, 500, { filePath });
  }
}

export function parseCatalog(
  skills: unknown,
  prerequisites: unknown,
  goals: unknown,
): Catalog {
  const parsedSkills = skillFileSchema.parse(skills);
  const parsedPrerequisites = prerequisitesFileSchema.parse(prerequisites);
  const parsedGoals = goalsFileSchema.parse(goals);

  const graph = new SkillGraph(
    parsedSkills.map((skill) => ({
      id: skill.id,
      name: skill.name,
      parentId: skill.parent_id,
    })),
    parsedPrerequisites,
  );

  return { graph, goals: parsedGoals };
}

export async function loadCatalog(rootDir: string = projectRoot()): Promise<Catalog> {
  const [skills, prerequisites, goals] = await Promise.all([
    readJson('skills.json', rootDir),
    readJson(path.join('src', 'data', 'prerequisites.json'), rootDir),
    readJson(path.join('src', 'data', 'goals.json'), rootDir),
  ]);
  return parseCatalog(skills, prerequisites, goals);
}

const TEMPLATE_KEY = {
  role: 'roles',
  stack: 'stacks',
  project: 'projects',
} as const satisfies Record<TemplateKind, keyof GoalCatalog>;

export function templateFor(
  catalog: GoalCatalog,
  kind: TemplateKind,
  id: string,
): GoalTemplate | undefined {
  return catalog[TEMPLATE_KEY[kind]].find((template) => template.id === id);
}
