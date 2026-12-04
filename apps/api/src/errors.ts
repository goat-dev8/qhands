export class HandsError extends Error {
  constructor(public code: string, public httpStatus: number, message: string, public extra: Record<string, unknown> = {}) { super(message); this.name = 'HandsError'; }
}
