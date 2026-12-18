import type { Row, SessionTokens } from './contracts.js';

// Only server-created instances can request a special response. A user-supplied
// JSON object with the same property names is always ordinary data.
export class SessionChange {
  constructor(
    readonly credentials: SessionTokens | null,
    readonly extras: object = {}
  ) {}
}
export class Content {
  constructor(
    readonly type: string,
    readonly data: Buffer | string,
    readonly filename?: string
  ) {}
}
export class Statement {
  constructor(
    readonly period: { from: string; to: string },
    readonly data: { totals: Row[]; entries: Row[] },
    readonly member: string
  ) {}
}
