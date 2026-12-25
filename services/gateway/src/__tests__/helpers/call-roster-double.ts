import { jest } from '@jest/globals';

/**
 * Le Prisma et le `CallService` doublés d'une suite, capables de dire qui a droit
 * d'écrire sur un appel (#26465) : la production lit les lignes de l'appel, là où
 * elle relisait la session entière par `getCallSession`.
 *
 *     new CallEventsHandler(...withCallRoster(prisma, callService))
 *
 * Une seule source, la session que la suite donne déjà : ses participants SONT
 * les lignes de l'appel. Toute autre lecture de `callParticipant` va au double de
 * la suite, dont les assertions tiennent.
 */
type LinesQuery = { readonly where?: Readonly<Record<string, unknown>>; readonly select?: Readonly<Record<string, unknown>> };
type FindMany = (query?: LinesQuery) => Promise<unknown>;
type PrismaDouble = { callParticipant?: { findMany?: FindMany } };
type SessionDouble = { readonly participants?: readonly unknown[] } | null | undefined;

/** La lecture du droit, et elle seule : toutes les lignes d'UN appel, qui est chacune et si elle est partie. */
const rosterCallId = (query?: LinesQuery): string | null => {
  const { callSessionId, ...rest } = query?.where ?? {};
  if (typeof callSessionId !== 'string' || Object.keys(rest).length > 0) return null;
  return query?.select?.leftAt && query.select.participant ? callSessionId : null;
};

export function withCallRoster<P, S>(prisma: P, callService: S): [P, S] {
  const sessions = callService as { getCallSession?: (callId: string) => Promise<SessionDouble> };
  const linesOf = async (callId: string): Promise<readonly unknown[]> => (await sessions.getCallSession?.(callId))?.participants ?? [];
  const table = (prisma as PrismaDouble).callParticipant ?? {};
  const findMany = new Proxy(table.findMany ?? jest.fn<FindMany>().mockResolvedValue([]), {
    apply: (target, self, args: [LinesQuery?]) => {
      const callId = rosterCallId(args[0]);
      return callId === null ? Reflect.apply(target, self, args) : linesOf(callId);
    },
  });
  Object.assign(prisma as object, { callParticipant: Object.assign(table, { findMany }) });
  return [prisma, callService];
}
