export class ArenaError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
  }
}

export function requireRule(condition: unknown, code: string, message: string): asserts condition {
  if (!condition) throw new ArenaError(code, message);
}