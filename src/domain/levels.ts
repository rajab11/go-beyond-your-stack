import type { SkillLevel } from './types.js';

export const LEVEL_LABELS = [
  'No experience',
  'Awareness',
  'Foundations',
  'Working',
  'Strong',
  'Expert',
] as const;

export function describeLevel(level: SkillLevel): string {
  return LEVEL_LABELS[level] ?? 'Unknown';
}

/** `working` -> 3. Used by the CLI so a demo does not need bare numbers. */
export function levelFromLabel(label: string): SkillLevel | null {
  const normalized = label.trim().toLowerCase();
  const index = LEVEL_LABELS.findIndex((entry) => entry.toLowerCase() === normalized);
  if (index > 0) return index as SkillLevel;
  if (normalized === 'none' || normalized === '0') return 0;
  if (normalized === 'beginner' || normalized === 'junior') return 2;
  if (normalized === 'intermediate' || normalized === 'mid') return 3;
  if (normalized === 'advanced' || normalized === 'senior') return 4;
  const numeric = Number(normalized);
  return Number.isInteger(numeric) && numeric >= 0 && numeric <= 5 ? (numeric as SkillLevel) : null;
}
