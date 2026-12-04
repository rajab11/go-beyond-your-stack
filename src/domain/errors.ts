export type ErrorCode =
  | 'invalid_input'
  | 'not_found'
  | 'ambiguous_skill'
  | 'no_goal'
  | 'conflict'
  | 'invalid_graph';

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly statusCode: number;
  readonly details?: unknown;

  constructor(code: ErrorCode, message: string, statusCode: number, details?: unknown) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
  }
}

export const notFound = (what: string, id: string): AppError =>
  new AppError('not_found', `${what} '${id}' does not exist`, 404, { id });

export const invalidInput = (message: string, details?: unknown): AppError =>
  new AppError('invalid_input', message, 400, details);

export const noGoal = (profileId: string): AppError =>
  new AppError('no_goal', `Profile '${profileId}' has no goal yet`, 409, { profileId });

/** Clamp any number to the 0-5 level scale. Boundaries are inclusive. */
export function toSkillLevel(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(5, Math.max(0, Math.round(value)));
}
