import { readFile } from 'node:fs/promises';
import type { AgentPlanResult, ExtractionResult } from '../app/agent.js';
import type { MutationResult } from '../app/service.js';
import { createAppContext } from '../bootstrap.js';
import { AppError } from '../domain/errors.js';
import type { GapAnalysis } from '../domain/gap.js';
import { describeLevel, levelFromLabel } from '../domain/levels.js';
import type { PathDiff } from '../domain/path.js';
import type { ProgressReport } from '../domain/progress.js';
import type { LearningPath, Profile, SkillLevel } from '../domain/types.js';

interface ParsedArgs {
  positional: string[];
  flags: Map<string, string | boolean>;
}

function parseArgs(argv: string[]): ParsedArgs {
  const positional: string[] = [];
  const flags = new Map<string, string | boolean>();

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] as string;
    if (!arg.startsWith('--')) {
      positional.push(arg);
      continue;
    }
    const body = arg.slice(2);
    const equals = body.indexOf('=');
    if (equals !== -1) {
      flags.set(body.slice(0, equals), body.slice(equals + 1));
      continue;
    }
    const next = argv[index + 1];
    if (next !== undefined && !next.startsWith('--')) {
      flags.set(body, next);
      index += 1;
    } else {
      flags.set(body, true);
    }
  }

  return { positional, flags };
}

const pad = (value: string, width: number): string => value.padEnd(width, ' ');
const cut = (value: string, width: number): string =>
  value.length <= width ? value : `${value.slice(0, Math.max(1, width - 3))}...`;

function table(headers: string[], rows: string[][]): string {
  const widths = headers.map((header, column) =>
    Math.max(header.length, ...rows.map((row) => (row[column] ?? '').length)),
  );
  const line = (cells: string[]): string =>
    cells.map((cell, column) => pad(cell, widths[column] ?? 0)).join('  ').trimEnd();
  return [
    line(headers),
    widths.map((width) => '-'.repeat(width)).join('  '),
    ...rows.map(line),
  ].join('\n');
}

const levelText = (level: number): string => `${level} (${describeLevel(level as SkillLevel)})`;

function printGap(gap: GapAnalysis): void {
  console.log(`Goal: ${gap.goalTitle}`);
  console.log(
    `Skills met: ${gap.met.length}/${gap.met.length + gap.items.length} (${gap.percentComplete}%)  Remaining: ${gap.items.length} skills, about ${gap.totalHours}h\n`,
  );
  if (gap.items.length === 0) {
    console.log('Nothing missing. Every required skill is at the needed level.');
    return;
  }
  console.log(
    table(
      ['#', 'SKILL', 'FROM -> TO', 'HOURS', 'ORIGIN', 'UNLOCKS'],
      gap.items.map((item, index) => [
        String(index + 1),
        item.name,
        `${item.currentLevel} -> ${item.requiredLevel}`,
        `${item.hours}h`,
        item.origin,
        cut(item.unlocks.join(', '), 42),
      ]),
    ),
  );
}

function printPath(path: LearningPath): void {
  console.log(
    `Path v${path.version}  fingerprint ${path.fingerprint}  ${path.steps.length} steps  ${path.totalHours}h\n`,
  );
  const phases = new Map<number, typeof path.steps>();
  for (const step of path.steps) {
    const group = phases.get(step.phase) ?? [];
    group.push(step);
    phases.set(step.phase, group);
  }
  for (const [phase, steps] of [...phases.entries()].sort((a, b) => a[0] - b[0])) {
    const hours = steps.reduce((sum, step) => sum + step.hours, 0);
    console.log(`Phase ${phase} (${hours}h)`);
    for (const step of steps) {
      console.log(
        `  [ ] ${pad(step.id, 12)} ${pad(cut(step.skillName, 26), 26)} ${step.currentLevel} -> ${step.targetLevel}   ${pad(`${step.hours}h`, 4)} ${step.prerequisites.length > 0 ? `after: ${step.prerequisites.join(', ')}` : 'can start now'}`,
      );
    }
    console.log('');
  }
}

function printProgress(report: ProgressReport): void {
  console.log(`Goal: ${report.goalTitle}`);
  console.log(
    `Progress: ${report.percentComplete}%  open steps: ${report.openSteps}  remaining: ${report.remainingHours}h`,
  );
  if (report.next) {
    console.log(
      `Next: ${report.next.step.skillName} (${report.next.step.id}) - ${report.next.canStart ? 'can start now' : `blocked by ${report.next.blockedBy.join(', ')}`}`,
    );
  } else {
    console.log('Next: nothing left, the goal is met.');
  }
  if (report.completedSteps.length > 0) {
    console.log(
      `Completed: ${report.completedSteps.map((entry) => `${entry.skillName} (${entry.completedAt.slice(0, 10)})`).join(', ')}`,
    );
  }
  if (report.canStartNow.length > 1) {
    console.log(`Can start today: ${report.canStartNow.map((step) => step.skillName).join(', ')}`);
  }
}

function printDiff(diff: PathDiff): void {
  const parts: string[] = [];
  if (diff.goalChanged) parts.push('goal changed');
  if (diff.added.length > 0) parts.push(`added ${diff.added.map((step) => step.skillName).join(', ')}`);
  if (diff.removed.length > 0) parts.push(`removed ${diff.removed.map((step) => step.skillName).join(', ')}`);
  console.log(`Path: ${parts.length > 0 ? parts.join('; ') : 'unchanged'}`);
}

function printMutation(result: MutationResult): void {
  printDiff(result.changes);
  if (result.gap) printGap(result.gap);
}

function printPlan(result: AgentPlanResult): void {
  const model = result.meta.errorCode === 'not_configured' ? 'none' : (result.meta.model ?? 'none');
  console.log(`Agent plan  source=${result.meta.source}  model=${model}  ${result.meta.latencyMs}ms`);
  if (result.meta.errorCode) {
    console.log(`LLM failed: ${result.meta.errorCode} - ${result.meta.errorMessage ?? ''}`);
  }
  console.log(`\n${result.plan.summary}\n`);
  for (const week of result.plan.weeks) {
    console.log(`${week.title} (${week.hours}h) - ${week.skills.join(', ')}`);
    console.log(`  ${week.focus}`);
  }
  if (result.plan.practice.length > 0) {
    console.log('\nPractice');
    for (const item of result.plan.practice) console.log(`  - ${item}`);
  }
  if (result.plan.risks.length > 0) {
    console.log('\nRisks');
    for (const item of result.plan.risks) console.log(`  - ${item}`);
  }
}

function printExtraction(result: ExtractionResult & { applied?: Array<{ skillName: string; level: number }> }): void {
  const model = result.meta.errorCode === 'not_configured' ? 'none' : (result.meta.model ?? 'none');
  console.log(
    `Skill extraction  source=${result.meta.source}  model=${model}  ${result.meta.latencyMs}ms`,
  );
  if (result.meta.errorCode) console.log(`LLM failed: ${result.meta.errorCode} - ${result.meta.errorMessage ?? ''}`);
  console.log('');
  const rows = result.candidates.map((candidate) => [
    candidate.name,
    String(candidate.level),
    candidate.years !== undefined ? String(candidate.years) : '',
    candidate.matched ? `${candidate.matched.skillName} (${candidate.matched.confidence})` : 'not in graph',
    cut(candidate.evidence ?? '', 50),
  ]);
  console.log(table(['MENTIONED', 'LEVEL', 'YEARS', 'MATCHED SKILL', 'EVIDENCE'], rows));
  if (result.unmapped.length > 0) console.log(`\nUnmapped: ${result.unmapped.join(', ')}`);
  if (result.applied && result.applied.length > 0) {
    console.log(`Applied: ${result.applied.map((entry) => `${entry.skillName}=${entry.level}`).join(', ')}`);
  }
}

function printProfile(profile: Profile, nameOf: (skillId: number) => string): void {
  console.log(`${profile.name}  (${profile.id})`);
  console.log(`Created: ${profile.createdAt.slice(0, 10)}   Goal: ${profile.goal?.title ?? 'none'}`);
  if (profile.skills.length === 0) {
    console.log('Skills: none recorded');
    return;
  }
  console.log('');
  console.log(
    table(
      ['SKILL', 'LEVEL', 'YEARS', 'SOURCE'],
      [...profile.skills]
        .sort((a, b) => b.level - a.level)
        .map((skill) => [
          nameOf(skill.skillId),
          levelText(skill.level),
          skill.years !== undefined ? String(skill.years) : '',
          skill.source,
        ]),
    ),
  );
}

const USAGE = `Learning path service - command line

  new "<name>"                          create a profile
  profiles                              list profiles
  show                                  show the latest profile (or --profile <id>)
  skills [query]                        search the skill graph
  goals                                 list role, stack and project goals

  skill add "<name>" <level>            record a skill, level 0-5 or foundations/working/...
  skill remove <skillId>                forget a skill

  goal <role|stack|project> <id>        set the goal, for example: goal stack typescript-node
  gap                                   skills still missing for the goal
  path                                  the ordered learning path
  progress                              where you are and what comes next
  done <stepId>                         complete a step and see the new next step

  add-extra <skillId> <level>           add a skill to the goal
  remove-extra <skillId>                remove a skill from the goal
  restore-extra <skillId>               undo a removal

  agent plan [--focus "..."]            LLM study plan, with deterministic fallback
  agent extract <file> [--apply]        pull skills out of a CV or notes

Flags
  --profile <id>    profile to use (default: most recently updated)
  --simulate <kind> timeout | http_error | invalid_json | not_configured
  --json            print the raw result
  --years <n>       years of experience for "skill add"`;

async function main(): Promise<void> {
  const context = await createAppContext();
  const { service, catalog } = context;
  const args = parseArgs(process.argv.slice(2));
  const asJson = args.flags.has('json');
  const [command, ...rest] = args.positional;

  const flag = (name: string): string | undefined => {
    const value = args.flags.get(name);
    return typeof value === 'string' ? value : undefined;
  };

  const selectProfile = async (): Promise<Profile> => {
    const requested = flag('profile');
    if (requested) return service.getProfile(requested);
    const profiles = await service.listProfiles();
    const latest = [...profiles].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
    if (!latest) {
      throw new AppError('not_found', 'no profile yet, run: npm run cli -- new "Your name"', 404);
    }
    return latest;
  };

  const resolveSkillId = (raw: string): number => {
    if (/^\d+$/.test(raw)) return Number(raw);
    const matches = service.listSkills(raw, 5);
    const exact = matches.find((skill) => skill.name.toLowerCase() === raw.toLowerCase());
    if (exact) return exact.id;
    if (matches.length === 1) return (matches[0] as { id: number }).id;
    if (matches.length === 0) throw new AppError('not_found', `no skill matches '${raw}'`, 404);
    throw new AppError(
      'ambiguous_skill',
      `'${raw}' is ambiguous: ${matches.map((skill) => `${skill.name} (${skill.id})`).join(', ')}`,
      409,
    );
  };

  switch (command) {
    case undefined:
    case 'help': {
      console.log(USAGE);
      return;
    }

    case 'new': {
      const name = rest.join(' ').trim() || flag('name');
      if (!name) throw new AppError('invalid_input', 'usage: npm run cli -- new "Your name"', 400);
      const profile = await service.createProfile(name);
      if (asJson) return console.log(JSON.stringify(profile, null, 2));
      console.log(`Created profile ${profile.id} for ${profile.name}`);
      console.log('Next: npm run cli -- skill add "TypeScript" 2');
      return;
    }

    case 'profiles': {
      const profiles = await service.listProfiles();
      if (asJson) return console.log(JSON.stringify(profiles, null, 2));
      console.log(
        table(
          ['ID', 'NAME', 'GOAL', 'SKILLS'],
          profiles.map((profile) => [
            profile.id,
            profile.name,
            profile.goal?.title ?? 'none',
            String(profile.skills.length),
          ]),
        ),
      );
      return;
    }

    case 'show': {
      const profile = await selectProfile();
      if (asJson) return console.log(JSON.stringify(profile, null, 2));
      printProfile(profile, (skillId) => service.graph.get(skillId)?.name ?? String(skillId));
      return;
    }

    case 'skills': {
      const query = rest.join(' ');
      const skills = service.listSkills(query, 25);
      if (asJson) return console.log(JSON.stringify(skills, null, 2));
      console.log(
        table(
          ['ID', 'SKILL', 'PATH IN TAXONOMY'],
          skills.map((skill) => [String(skill.id), skill.name, service.graph.label(skill.id)]),
        ),
      );
      return;
    }

    case 'goals': {
      if (asJson) return console.log(JSON.stringify(catalog.goals, null, 2));
      for (const [group, templates] of Object.entries(catalog.goals)) {
        console.log(`${group.toUpperCase()}`);
        for (const template of templates) {
          console.log(`  ${pad(template.id, 26)} ${template.title} (${template.targets.length} skills)`);
        }
        console.log('');
      }
      return;
    }

    case 'skill': {
      const [action, ...skillArgs] = rest;
      const profile = await selectProfile();

      if (action === 'add') {
        const rawName = skillArgs[0];
        const rawLevel = skillArgs[1];
        if (!rawName || !rawLevel) {
          throw new AppError('invalid_input', 'usage: skill add "<name>" <level> [--years N]', 400);
        }
        const level = levelFromLabel(rawLevel);
        if (level === null) {
          throw new AppError('invalid_input', `level must be 0-5 or one of: ${describeLevel(0)}, beginner, intermediate, advanced`, 400);
        }
        const years = flag('years') !== undefined ? Number(flag('years')) : undefined;
        const result = await service.addSkill(profile.id, {
          name: rawName,
          level,
          ...(years !== undefined ? { years } : {}),
        });
        if (asJson) return console.log(JSON.stringify(result, null, 2));
        console.log(`Recorded ${rawName} at level ${level} (${describeLevel(level)})`);
        printMutation(result);
        return;
      }

      if (action === 'remove') {
        const raw = skillArgs[0];
        if (!raw) throw new AppError('invalid_input', 'usage: skill remove <skillId>', 400);
        const result = await service.removeSkill(profile.id, resolveSkillId(raw));
        if (asJson) return console.log(JSON.stringify(result, null, 2));
        console.log(`Removed ${raw}`);
        printMutation(result);
        return;
      }

      throw new AppError('invalid_input', 'usage: skill add|remove', 400);
    }

    case 'goal': {
      const [kind, id] = rest;
      if (!kind || !id || !['role', 'stack', 'project'].includes(kind)) {
        throw new AppError('invalid_input', 'usage: goal <role|stack|project> <id>', 400);
      }
      const profile = await selectProfile();
      const result = await service.setGoal(profile.id, {
        kind: kind as 'role' | 'stack' | 'project',
        id,
      });
      if (asJson) return console.log(JSON.stringify(result, null, 2));
      console.log(`Goal set: ${result.profile.goal?.title}`);
      if (result.gap) printGap(result.gap);
      if (result.path) {
        console.log('');
        printPath(result.path);
      }
      printDiff(result.changes);
      return;
    }

    case 'gap': {
      const profile = await selectProfile();
      const gap = await service.getGap(profile.id);
      if (asJson) return console.log(JSON.stringify(gap, null, 2));
      printGap(gap);
      return;
    }

    case 'path': {
      const profile = await selectProfile();
      const path = await service.getPath(profile.id);
      if (asJson) return console.log(JSON.stringify(path, null, 2));
      printPath(path);
      return;
    }

    case 'progress': {
      const profile = await selectProfile();
      const result = await service.getProgress(profile.id);
      if (asJson) return console.log(JSON.stringify(result, null, 2));
      printProgress(result.progress);
      return;
    }

    case 'done': {
      const stepId = rest[0];
      if (!stepId) throw new AppError('invalid_input', 'usage: done <stepId>', 400);
      const profile = await selectProfile();
      const result = await service.completeStep(profile.id, stepId);
      if (asJson) return console.log(JSON.stringify(result, null, 2));
      console.log(`Completed ${result.completed.skillName} at level ${result.completed.targetLevel}`);
      if (result.next) {
        console.log(`Next: ${result.next.skillName} (${result.next.id})`);
      } else {
        console.log('Next: nothing left, the goal is met.');
      }
      console.log(`Progress: ${result.progress.percentComplete}%  remaining ${result.progress.remainingHours}h`);
      printDiff(result.changes);
      return;
    }

    case 'add-extra':
    case 'remove-extra':
    case 'restore-extra': {
      const raw = rest[0];
      if (!raw) throw new AppError('invalid_input', `usage: ${command} <skillId> [level]`, 400);
      const profile = await selectProfile();
      const skillId = resolveSkillId(raw);

      if (command === 'add-extra') {
        const level = levelFromLabel(rest[1] ?? '3');
        if (level === null) throw new AppError('invalid_input', 'level must be 0-5', 400);
        const result = await service.addRequirement(profile.id, skillId, level);
        if (asJson) return console.log(JSON.stringify(result, null, 2));
        printMutation(result);
        return;
      }

      const result =
        command === 'remove-extra'
          ? await service.removeRequirement(profile.id, skillId)
          : await service.restoreRequirement(profile.id, skillId);
      if (asJson) return console.log(JSON.stringify(result, null, 2));
      console.log(`${command === 'remove-extra' ? 'Removed' : 'Restored'} skill ${skillId}`);
      printMutation(result);
      return;
    }

    case 'agent': {
      const [action, ...agentArgs] = rest;
      const profile = await selectProfile();
      const simulate = flag('simulate');
      const fault = ['timeout', 'http_error', 'invalid_json', 'not_configured'].includes(simulate ?? '')
        ? (simulate as 'timeout' | 'http_error' | 'invalid_json' | 'not_configured')
        : undefined;

      if (action === 'plan') {
        const result = await service.plan(profile.id, {
          focus: flag('focus'),
          simulate: fault,
        });
        if (asJson) return console.log(JSON.stringify(result, null, 2));
        printPlan(result);
        return;
      }

      if (action === 'extract') {
        const file = agentArgs[0];
        if (!file) throw new AppError('invalid_input', 'usage: agent extract <file> [--apply]', 400);
        const text = await readFile(file, 'utf8');
        const result = await service.extractSkills(profile.id, text, {
          apply: args.flags.has('apply'),
          simulate: fault,
        });
        if (asJson) return console.log(JSON.stringify(result, null, 2));
        printExtraction(result);
        return;
      }

      throw new AppError('invalid_input', 'usage: agent plan|extract', 400);
    }

    default: {
      throw new AppError('invalid_input', `unknown command '${command}', run without arguments for help`, 400);
    }
  }
}

try {
  await main();
} catch (error) {
  if (error instanceof AppError) {
    console.error(`error: ${error.message}`);
    if (error.details !== undefined) console.error(JSON.stringify(error.details, null, 2));
  } else {
    console.error(error);
  }
  process.exitCode = 1;
}
