type LimitCandidate = { readonly id: string; readonly createdAt: Date; readonly lastActivityAt: Date };

export type ConnectedSessions = { readonly kind: 'known'; readonly ids: ReadonlySet<string> } | { readonly kind: 'unknown' };

export type SessionLimitPlan<T> =
  | { readonly kind: 'within' }
  | { readonly kind: 'evict'; readonly sessions: readonly T[] }
  | { readonly kind: 'refuse' };

const timeOf = (value: Date): number => (value instanceof Date ? value.getTime() : Number.NEGATIVE_INFINITY);

const leastUsedFirst = (a: LimitCandidate, b: LimitCandidate): number =>
  timeOf(a.lastActivityAt) - timeOf(b.lastActivityAt) ||
  timeOf(a.createdAt) - timeOf(b.createdAt) ||
  (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

export function planSessionLimit<T extends LimitCandidate>(input: {
  readonly sessions: readonly T[];
  readonly newcomerId: string;
  readonly connected: ConnectedSessions;
  readonly max: number;
}): SessionLimitPlan<T> {
  const overflow = input.sessions.length - input.max;
  if (overflow <= 0) return { kind: 'within' };
  const { connected } = input;
  if (connected.kind === 'unknown') return { kind: 'refuse' };
  const victims = input.sessions
    .filter((session) => !connected.ids.has(session.id))
    .sort(leastUsedFirst)
    .slice(0, overflow);
  const newcomerFalls = victims.some((session) => session.id === input.newcomerId);
  if (victims.length < overflow || newcomerFalls) return { kind: 'refuse' };
  return { kind: 'evict', sessions: victims };
}
