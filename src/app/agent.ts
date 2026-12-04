import { z } from 'zod';
import type { SkillGraph } from '../domain/graph.js';
import type { GapAnalysis } from '../domain/gap.js';
import { phaseTitle } from '../domain/progress.js';
import type { LearningPath, SkillLevel } from '../domain/types.js';
import {
  FaultyLlmClient,
  LlmError,
  parseJsonObject,
  type FaultKind,
  type LlmClient,
  type LlmFailureCode,
} from '../llm/index.js';

export const AgentPlanSchema = z.object({
  summary: z.string().min(1).max(1500),
  weeks: z
    .array(
      z.object({
        title: z.string().min(1).max(120),
        focus: z.string().min(1).max(500),
        hours: z.number().min(1).max(80),
        skills: z.array(z.string().min(1).max(80)).min(1).max(10),
      }),
    )
    .min(1)
    .max(8),
  practice: z.array(z.string().min(1).max(240)).max(8),
  risks: z.array(z.string().min(1).max(240)).max(6),
});

export type AgentPlan = z.infer<typeof AgentPlanSchema>;

export const ExtractedSkillSchema = z.object({
  name: z.string().min(1).max(80),
  level: z.number().int().min(1).max(5),
  years: z.number().min(0).max(50).optional(),
  evidence: z.string().min(1).max(240).optional(),
});

export type ExtractedSkill = z.infer<typeof ExtractedSkillSchema>;

const ExtractionSchema = z.object({ skills: z.array(ExtractedSkillSchema).max(40) });

export type AgentSource = 'llm' | 'fallback' | 'no_gap';

export interface AgentMeta {
  source: AgentSource;
  model: string | null;
  latencyMs: number;
  attempts: number;
  errorCode?: LlmFailureCode;
  errorMessage?: string;
}

export interface AgentPlanResult {
  plan: AgentPlan;
  meta: AgentMeta;
}

export interface SkillMatch {
  skillId: number;
  skillName: string;
  confidence: 'exact' | 'fuzzy';
}

export interface ExtractionCandidate extends ExtractedSkill {
  matched: SkillMatch | null;
}

export interface ExtractionResult {
  candidates: ExtractionCandidate[];
  unmapped: string[];
  meta: AgentMeta;
}

/** Short names people actually write in a CV. Kept next to the matcher, not in the graph. */
const ALIASES: Record<string, string> = {
  js: 'JavaScript',
  ts: 'TypeScript',
  node: 'Node.js',
  nodejs: 'Node.js',
  postgres: 'PostgreSQL',
  'postgres sql': 'PostgreSQL',
  reactjs: 'React.js',
  'react js': 'React.js',
  vuejs: 'Vue.js',
  nextjs: 'Next.js',
  'k8s': 'Kubernetes',
  'sql server': 'MSSQL',
  'power bi': 'Microsoft Power BI',
  golang: 'Golang',
  'spring': 'Spring Boot',
  'rest': 'REST API',
  'ci/cd': 'GitHub Actions',
  'llm': 'OpenAI API',
};

const normalize = (value: string): string =>
  value
    .toLowerCase()
    .replace(/[._-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

export function matchSkillName(graph: SkillGraph, rawName: string): SkillMatch | null {
  const name = normalize(rawName);
  if (name.length === 0) return null;

  const aliased = ALIASES[name];
  const target = aliased ? normalize(aliased) : name;

  const exact = graph.all().find((node) => normalize(node.name) === target);
  if (exact) {
    return { skillId: exact.id, skillName: exact.name, confidence: 'exact' };
  }

  let best: { node: { id: number; name: string }; score: number } | null = null;
  for (const node of graph.all()) {
    const candidate = normalize(node.name);
    const shortEnough = Math.min(candidate.length, target.length) >= 3;
    if (!shortEnough) continue;
    if (candidate.includes(target) || target.includes(candidate)) {
      const score = Math.min(candidate.length, target.length) / Math.max(candidate.length, target.length);
      if (!best || score > best.score) best = { node, score };
    }
  }

  if (best && best.score >= 0.5) {
    return { skillId: best.node.id, skillName: best.node.name, confidence: 'fuzzy' };
  }
  return null;
}

interface StepGroup {
  phase: number;
  hours: number;
  steps: Array<{ name: string; hours: number }>;
  names: string[];
}

const groupByPhase = (path: LearningPath): StepGroup[] => {
  const groups = new Map<number, StepGroup>();
  for (const step of path.steps) {
    const group = groups.get(step.phase) ?? { phase: step.phase, hours: 0, steps: [], names: [] };
    group.hours += step.hours;
    group.steps.push({ name: step.skillName, hours: step.hours });
    group.names.push(step.skillName);
    groups.set(step.phase, group);
  }
  return [...groups.values()].sort((a, b) => a.phase - b.phase);
};

/** A week is a study budget, not a phase: 12 hours is a realistic part-time week. */
const MAX_WEEK_HOURS = 12;

export function fallbackPlan(gap: GapAnalysis, path: LearningPath, reason: string): AgentPlan {
  const groups = groupByPhase(path);
  const packed: Array<{ phase: number; names: string[]; hours: number }> = [];

  for (const group of groups) {
    let bucket: { phase: number; names: string[]; hours: number } | null = null;
    for (const step of group.steps) {
      if (bucket && bucket.hours + step.hours > MAX_WEEK_HOURS) {
        packed.push(bucket);
        bucket = null;
      }
      bucket ??= { phase: group.phase, names: [], hours: 0 };
      bucket.names.push(step.name);
      bucket.hours += step.hours;
    }
    if (bucket) packed.push(bucket);
  }

  // The schema allows at most 8 weeks; fold the tail into one planning week.
  const kept = packed.slice(0, 7);
  const tail = packed.slice(7);
  if (tail.length > 0) {
    kept.push({
      phase: tail[0]?.phase ?? 1,
      names: tail.flatMap((week) => week.names),
      hours: tail.reduce((sum, week) => sum + week.hours, 0),
    });
  }

  const weeks = kept.map((week, index) => ({
    title: `Week ${index + 1}: ${phaseTitle(week.phase)}`,
    focus: `Close these gaps, in this order: ${week.names.join(', ')}. Budget about ${week.hours} hours.`,
    hours: Math.min(80, Math.max(1, week.hours)),
    skills: week.names.slice(0, 10),
  }));

  return {
    summary: `Rule-based plan: ${path.steps.length} skills left, about ${path.totalHours} hours in total, split into ${weeks.length} weeks of at most ${MAX_WEEK_HOURS} hours. The LLM was not used (${reason}), so this plan follows the skill graph order exactly.`,
    weeks:
      weeks.length > 0
        ? weeks
        : [
            {
              title: 'Week 1: first step',
              focus: 'Everything else is already covered. Pick one skill and go one level deeper.',
              hours: 2,
              skills: gap.met.slice(0, 3).map((skill) => skill.name),
            },
          ],
    practice: [
      'After every skill, build a small working thing and write two sentences about what was hard.',
      'Explain the skill out loud for five minutes without notes before marking it done.',
    ],
    risks: [
      `This is the deterministic fallback (${reason}).`,
      'Hour estimates assume part-time study and will drift after the first week.',
    ],
  };
}

export function noGapPlan(gap: GapAnalysis): AgentPlan {
  return {
    summary: `Nothing is missing for "${gap.goalTitle}": every required skill is already at the needed level.`,
    weeks: [
      {
        title: 'Week 1: keep it sharp',
        focus: 'Pick one skill from the goal and move it one level higher, or add a new skill to the goal.',
        hours: 2,
        skills: gap.met.slice(0, 5).map((skill) => skill.name),
      },
    ],
    practice: ['Teach one of these skills to a colleague and note the questions you cannot answer.'],
    risks: ['A goal that is already met stops being useful: raise the levels or change the goal.'],
  };
}

export interface AgentOptions {
  focus?: string;
  simulate?: FaultKind;
}

/**
 * The agent feature. One LLM call, strict schema, and a deterministic plan when
 * the call fails. The caller always gets a plan; only `meta` says how.
 */
export class AgentService {
  readonly #graph: SkillGraph;
  readonly #llm: LlmClient;

  constructor(graph: SkillGraph, llm: LlmClient) {
    this.#graph = graph;
    this.#llm = llm;
  }

  get llmConfigured(): boolean {
    return this.#llm.configured;
  }

  get model(): string {
    return this.#llm.model;
  }

  async plan(
    gap: GapAnalysis,
    path: LearningPath,
    options: AgentOptions = {},
  ): Promise<AgentPlanResult> {
    if (gap.items.length === 0) {
      return {
        plan: noGapPlan(gap),
        meta: { source: 'no_gap', model: null, latencyMs: 0, attempts: 0 },
      };
    }

    const client = options.simulate ? new FaultyLlmClient(this.#llm, options.simulate) : this.#llm;
    const startedAt = Date.now();

    try {
      const text = await client.complete({
        system: [
          'You are a pragmatic technical mentor.',
          'Answer with one JSON object and nothing else.',
          'Schema: {"summary": string, "weeks": [{"title": string, "focus": string, "hours": number, "skills": string[]}], "practice": string[], "risks": string[]}.',
          'Use 2-6 weeks. Only use skills from the provided list. Keep every string under 200 characters.',
        ].join(' '),
        user: this.#planContext(gap, path, options.focus),
        maxTokens: 1200,
      });

      const plan = AgentPlanSchema.parse(parseJsonObject(text));
      return {
        plan,
        meta: {
          source: 'llm',
          model: client.model,
          latencyMs: Date.now() - startedAt,
          attempts: 1,
        },
      };
    } catch (error) {
      const failure = this.#describeFailure(error);
      return {
        plan: fallbackPlan(gap, path, failure.message),
        meta: {
          source: 'fallback',
          model: client.model,
          latencyMs: Date.now() - startedAt,
          attempts: 1,
          errorCode: failure.code,
          errorMessage: failure.message,
        },
      };
    }
  }

  async extract(text: string, options: AgentOptions = {}): Promise<ExtractionResult> {
    const client = options.simulate ? new FaultyLlmClient(this.#llm, options.simulate) : this.#llm;
    const startedAt = Date.now();

    try {
      const raw = await client.complete({
        system: [
          'Extract skills from the text.',
          'Answer with one JSON object and nothing else.',
          'Schema: {"skills": [{"name": string, "level": 1-5, "years": number, "evidence": string}]}.',
          'Level 1 means awareness, 3 means working experience, 5 means expert. Only include skills that are clearly supported by the text.',
        ].join(' '),
        user: text.slice(0, 6000),
        temperature: 0,
        maxTokens: 900,
      });

      const parsed = ExtractionSchema.parse(parseJsonObject(raw));
      return {
        ...this.#withMatches(parsed.skills),
        meta: { source: 'llm', model: client.model, latencyMs: Date.now() - startedAt, attempts: 1 },
      };
    } catch (error) {
      const failure = this.#describeFailure(error);
      return {
        ...this.#withMatches(scanTextForSkills(this.#graph, text)),
        meta: {
          source: 'fallback',
          model: client.model,
          latencyMs: Date.now() - startedAt,
          attempts: 1,
          errorCode: failure.code,
          errorMessage: failure.message,
        },
      };
    }
  }

  #withMatches(skills: ExtractedSkill[]): Omit<ExtractionResult, 'meta'> {
    const candidates: ExtractionCandidate[] = skills.map((skill) => ({
      ...skill,
      matched: matchSkillName(this.#graph, skill.name),
    }));
    return {
      candidates,
      unmapped: candidates.filter((candidate) => candidate.matched === null).map((candidate) => candidate.name),
    };
  }

  #planContext(gap: GapAnalysis, path: LearningPath, focus?: string): string {
    return JSON.stringify({
      goal: gap.goalTitle,
      percentComplete: gap.percentComplete,
      focus: focus ?? null,
      totalHours: path.totalHours,
      allowedSkills: path.steps.map((step) => step.skillName),
      phases: groupByPhase(path),
      alreadyMet: gap.met.map((skill) => `${skill.name} (level ${skill.level}/${skill.requiredLevel})`),
      openSkills: gap.items.map((item) => ({
        skill: item.name,
        from: item.currentLevel,
        to: item.requiredLevel,
        hours: item.hours,
        unlocks: item.unlocks,
      })),
    });
  }

  #describeFailure(error: unknown): { code: LlmFailureCode; message: string } {
    if (error instanceof LlmError) {
      return { code: error.code, message: error.message };
    }
    if (error instanceof z.ZodError) {
      return {
        code: 'invalid_response',
        message: `model output did not match the schema: ${error.issues[0]?.message ?? 'unknown issue'}`,
      };
    }
    return { code: 'invalid_response', message: String(error) };
  }
}

/**
 * Deterministic extractor used when no LLM is available: find skill names in the
 * text, keep the sentence around them as evidence.
 */
export function scanTextForSkills(graph: SkillGraph, text: string): ExtractedSkill[] {
  const sentences = text.split(/(?<=[.!?\n])\s+/).map((sentence) => sentence.trim());
  const found = new Map<string, ExtractedSkill>();

  for (const sentence of sentences) {
    const haystack = normalize(sentence);
    if (haystack.length === 0) continue;

    for (const node of graph.all()) {
      const needle = normalize(node.name);
      if (needle.length < 2) continue;
      const pattern = new RegExp(`(^|[^a-z0-9])${escapeRegExp(needle)}([^a-z0-9]|$)`, 'i');
      if (!pattern.test(haystack)) continue;
      if (found.has(node.name)) continue;

      const yearsMatch = new RegExp(`(\\d{1,2})\\s*(?:\\+\\s*)?(?:years?|yrs?)`, 'i').exec(sentence);
      const level = (yearsMatch ? Math.min(5, Math.max(1, Number(yearsMatch[1]) >= 3 ? 3 : 2)) : 2) as SkillLevel;

      found.set(node.name, {
        name: node.name,
        level,
        ...(yearsMatch ? { years: Number(yearsMatch[1]) } : {}),
        evidence: sentence.slice(0, 200),
      });
    }
  }

  return [...found.values()];
}

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
