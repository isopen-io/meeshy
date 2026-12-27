import { describe, expect, it, jest } from '@jest/globals';
import { JUST_LEFT_MS, recoverFailedDeparture, type DepartureRecoveryDeps } from '../call-departure-recovery';

type World = {
  readonly type?: 'direct' | 'group';
  readonly status?: string;
  readonly mine?: 'alive' | 'just-left' | 'left' | 'none';
  readonly invited?: readonly string[];
  readonly mayDecline?: boolean;
};

const ME = 'marie';

const LEFT_AT: Record<NonNullable<World['mine']>, () => Date | null> = {
  alive: () => null,
  'just-left': () => new Date(Date.now() - 1_000),
  left: () => new Date(Date.now() - 2 * JUST_LEFT_MS),
  none: () => null,
};

const lineOf = (userId: string, leftAt: Date | null) => ({ id: `line-${userId}`, participantId: `p-${userId}`, leftAt, participant: { userId } });

const recover = async ({ type = 'group', status = 'active', mine = 'alive', invited = [], mayDecline }: World) => {
  const session = {
    id: 'call',
    status,
    conversation: { type },
    invitedUserIds: invited,
    participants: [
      lineOf('paul', null),
      lineOf('lea', null),
      ...(mine === 'none' ? [] : [lineOf(ME, LEFT_AT[mine]())]),
    ],
  };
  const endForBoth = jest.fn(async () => undefined);
  const leaveAlone = jest.fn(async () => undefined);
  const deps = {
    callService: { getCallSession: async () => session },
    ...(mayDecline === undefined ? {} : { mayDeclineBeforeJoining: async () => mayDecline }),
    endForBoth,
    leaveAlone,
  } as unknown as DepartureRecoveryDeps;
  await recoverFailedDeparture(deps, { callId: 'call', userId: ME });
  return { ended: endForBoth.mock.calls.length, left: (leaveAlone.mock.calls as unknown[][]).map(([, line]) => (line as { id: string }).id) };
};

describe('recoverFailedDeparture (#26465)', () => {
  it.each<readonly [string, World, { ended: number; left: readonly string[] }]>([
    ['en groupe, la personne part seule', { type: 'group' }, { ended: 0, left: [`line-${ME}`] }],
    ['en groupe, qui n’a jamais rejoint n’y change rien', { type: 'group', mine: 'none' }, { ended: 0, left: [] }],
    ['en groupe, qui est partie depuis longtemps n’y change rien', { type: 'group', mine: 'left' }, { ended: 0, left: [] }],
    ['en groupe, un départ écrit à l’instant reste à annoncer', { type: 'group', mine: 'just-left' }, { ended: 0, left: [`line-${ME}`] }],
    ['à deux, un départ écrit à l’instant termine l’appel', { type: 'direct', mine: 'just-left' }, { ended: 1, left: [] }],
    ['à deux, qui est partie depuis longtemps n’y change rien', { type: 'direct', mine: 'left' }, { ended: 0, left: [] }],
    ['en groupe, même un refus permis n’arrête pas les autres', { type: 'group', mine: 'none', mayDecline: true }, { ended: 0, left: [] }],
    ['à deux, le départ de l’une termine l’appel', { type: 'direct' }, { ended: 1, left: [] }],
    ['à deux, l’appelée qui refuse sans avoir rejoint le termine', { type: 'direct', mine: 'none', mayDecline: true }, { ended: 1, left: [] }],
    ['à deux, une étrangère à l’appel n’y change rien', { type: 'direct', mine: 'none', mayDecline: false }, { ended: 0, left: [] }],
    ['à deux, quitter n’est pas refuser : sans ligne vivante, rien', { type: 'direct', mine: 'none' }, { ended: 0, left: [] }],
    ['un tête-à-tête où une troisième a été invitée est un appel à plusieurs', { type: 'direct', invited: ['tom'] }, { ended: 0, left: [`line-${ME}`] }],
    ['un appel déjà fini ne se rejoue pas', { type: 'direct', status: 'ended' }, { ended: 0, left: [] }],
  ])('%s', async (_label, world, expected) => {
    expect(await recover(world)).toEqual(expected);
  });

  it('ne rejette jamais, même si la relecture échoue aussi', async () => {
    const deps = {
      callService: { getCallSession: () => Promise.reject(new Error('base muette')) },
      endForBoth: jest.fn(),
      leaveAlone: jest.fn(),
    } as unknown as DepartureRecoveryDeps;

    await expect(recoverFailedDeparture(deps, { callId: 'call', userId: ME })).resolves.toBeUndefined();
    expect(deps.endForBoth).not.toHaveBeenCalled();
    expect(deps.leaveAlone).not.toHaveBeenCalled();
  });
});
