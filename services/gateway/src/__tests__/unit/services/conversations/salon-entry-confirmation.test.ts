/**
 * #16711 — une entrée CONCURRENTE d'un retrait ne survit pas.
 *
 * `planSalonEntry` admet sans rien écrire un membre actif de la communauté ;
 * s'il en est retiré entre ce verdict et l'écriture de sa ligne `Participant`,
 * la sortie de #16704 (qui lit les salons APRÈS avoir écrit le retrait) peut ne
 * pas voir la ligne neuve. L'entrée revérifie donc l'appartenance APRÈS son
 * écriture : l'une des deux lectures voit forcément l'autre écriture.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, beforeEach } from '@jest/globals';

const invalidateParticipantLookup = jest.fn();
jest.mock('../../../../utils/participant-lookup-cache', () => ({
  invalidateParticipantLookup: (...args: unknown[]) => invalidateParticipantLookup(...args),
}));

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() }) },
}));

import { activeMembers } from '../../../../services/community-activity-reads';
import { checkSalonEntry, confirmSalonEntry, writeSalonAdmission } from '../../../../services/conversations/salonEntryConfirmation';
import type { CommunityAdmission, SalonCommunity } from '../../../../services/conversations/communityMembershipSync';

const COMMUNITY = '507f1f77bcf86cd799439044';
const CREATOR = '507f1f77bcf86cd799439011';
const ACTOR = '507f1f77bcf86cd799439012';
const ENTRANT = '507f1f77bcf86cd799439033';
const PARTICIPANT = '507f1f77bcf86cd7994390c1';
const SALON = '507f1f77bcf86cd7994390a1';
const NOW = new Date('2026-11-29T00:00:00Z');

const community: SalonCommunity = { communityId: COMMUNITY, createdBy: CREATOR, actorId: ACTOR, actorRole: 'admin' };
const nothingToWrite: CommunityAdmission = { kind: 'admitted', reactivations: [], creations: [] };

function prismaWith(options: { activeMember: boolean; readFails?: boolean; withdrawFails?: boolean; alreadyClosed?: boolean }) {
  const findFirst = jest.fn(async (_args: unknown) => {
    if (options.readFails) throw new Error('mongo down');
    return options.activeMember ? { id: 'm1' } : null;
  });
  const updateMany = jest.fn(async (_args: unknown) => {
    if (options.withdrawFails) throw new Error('mongo down');
    return { count: options.alreadyClosed ? 0 : 1 };
  });
  return { prisma: { communityMember: { findFirst }, participant: { updateMany } } as never, findFirst, updateMany };
}

const entry = (overrides: Partial<Parameters<typeof confirmSalonEntry>[1]> = {}) => ({
  community,
  admission: nothingToWrite,
  userId: ENTRANT,
  participantId: PARTICIPANT,
  conversationId: SALON,
  now: NOW,
  ...overrides,
});

describe('confirmSalonEntry — #16711', () => {
  beforeEach(() => invalidateParticipantLookup.mockClear());

  it('un salon hors communauté gardée n’est pas relu', async () => {
    const { prisma, findFirst, updateMany } = prismaWith({ activeMember: false });

    await expect(confirmSalonEntry(prisma, entry({ community: null }))).resolves.toBe(true);
    expect(findFirst).not.toHaveBeenCalled();
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('un membre toujours actif garde son entrée', async () => {
    const { prisma, findFirst, updateMany } = prismaWith({ activeMember: true });

    await expect(confirmSalonEntry(prisma, entry())).resolves.toBe(true);
    expect(findFirst).toHaveBeenCalledWith({
      where: { communityId: COMMUNITY, userId: ENTRANT, ...activeMembers },
      select: { id: true },
    });
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('retiré pendant l’entrée : la ligne écrite se referme et l’entrée est refusée', async () => {
    const { prisma, updateMany } = prismaWith({ activeMember: false });

    await expect(confirmSalonEntry(prisma, entry())).resolves.toBe(false);
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: PARTICIPANT, isActive: true },
      data: { isActive: false, leftAt: NOW },
    });
    expect(invalidateParticipantLookup).toHaveBeenCalledWith(PARTICIPANT, SALON);
  });

  it('une lecture qui lève ferme l’entrée (fail-closed)', async () => {
    const { prisma, updateMany } = prismaWith({ activeMember: true, readFails: true });

    await expect(confirmSalonEntry(prisma, entry())).resolves.toBe(false);
    expect(updateMany).toHaveBeenCalled();
  });

  it('un retrait qui lève refuse quand même, sans rejeter', async () => {
    const { prisma } = prismaWith({ activeMember: false, withdrawFails: true });

    await expect(confirmSalonEntry(prisma, entry())).resolves.toBe(false);
  });

  it('le créateur de la communauté entre toujours, sans relecture', async () => {
    const { prisma, findFirst } = prismaWith({ activeMember: false });

    await expect(confirmSalonEntry(prisma, entry({ userId: CREATOR }))).resolves.toBe(true);
    expect(findFirst).not.toHaveBeenCalled();
  });

  it('une entrée que l’admission ÉCRIT (création ou réactivation) n’est pas relue : elle la rend membre', async () => {
    const { prisma, findFirst } = prismaWith({ activeMember: false });
    const created: CommunityAdmission = { kind: 'admitted', reactivations: [], creations: [{ userId: ENTRANT, role: 'member', via: 'invited' }] };
    const reactivated: CommunityAdmission = { kind: 'admitted', reactivations: [{ id: 'r', userId: ENTRANT, role: 'member', via: 'invited' }], creations: [] };

    await expect(confirmSalonEntry(prisma, entry({ admission: created }))).resolves.toBe(true);
    await expect(confirmSalonEntry(prisma, entry({ admission: reactivated }))).resolves.toBe(true);
    expect(findFirst).not.toHaveBeenCalled();
  });

  it('une admission qui écrit QUELQU’UN D’AUTRE ne dispense pas l’entrant', async () => {
    const { prisma, updateMany } = prismaWith({ activeMember: false });
    const other: CommunityAdmission = { kind: 'admitted', reactivations: [], creations: [{ userId: ACTOR, role: 'admin', via: 'self' }] };

    await expect(confirmSalonEntry(prisma, entry({ admission: other }))).resolves.toBe(false);
    expect(updateMany).toHaveBeenCalled();
  });
});

/**
 * #20900 — l'admission dans la communauté s'écrit APRÈS la ligne `Participant`.
 * Si elle lève, la personne occupe un salon d'une communauté privée sans en
 * être membre, hors de portée du rattrapage (qui ne relit que les ANCIENS
 * membres). La ligne se referme donc, sauf si la relecture prouve que
 * l'adhésion a bien été écrite (c'est une étape SUIVANTE qui a levé).
 */
describe('writeSalonAdmission — #20900', () => {
  beforeEach(() => invalidateParticipantLookup.mockClear());
  const created: CommunityAdmission = { kind: 'admitted', reactivations: [], creations: [{ userId: ENTRANT, role: 'member', via: 'invited' }] };

  it('une admission écrite laisse l’entrée telle quelle, sans relecture', async () => {
    const { prisma, findFirst, updateMany } = prismaWith({ activeMember: false });
    const write = jest.fn(async () => undefined);

    await expect(writeSalonAdmission(prisma, entry({ admission: created }), write)).resolves.toBeUndefined();
    expect(write).toHaveBeenCalledTimes(1);
    expect(findFirst).not.toHaveBeenCalled();
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('une admission qui lève sans avoir fait entrer la personne referme la ligne, puis rejette', async () => {
    const { prisma, updateMany } = prismaWith({ activeMember: false });
    const panne = new Error('createMany down');

    await expect(writeSalonAdmission(prisma, entry({ admission: created }), async () => { throw panne; })).rejects.toBe(panne);
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: PARTICIPANT, isActive: true },
      data: { isActive: false, leftAt: NOW },
    });
    expect(invalidateParticipantLookup).toHaveBeenCalledWith(PARTICIPANT, SALON);
  });

  it('sur une porte de RETOUR, la ligne retourne à son état d’avant', async () => {
    const { prisma, updateMany } = prismaWith({ activeMember: false });
    const before = new Date('2026-11-01T00:00:00Z');

    await expect(writeSalonAdmission(prisma, entry({ admission: created, withdrawTo: { leftAt: before } }), async () => { throw new Error('x'); })).rejects.toThrow('x');
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: PARTICIPANT, isActive: true },
      data: { isActive: false, leftAt: before },
    });
  });

  it('une étape SUIVANTE qui lève, l’adhésion étant écrite, laisse l’entrée debout sans rejeter', async () => {
    const { prisma, updateMany } = prismaWith({ activeMember: true });

    await expect(writeSalonAdmission(prisma, entry({ admission: created }), async () => { throw new Error('closePendingJoinRequests down'); })).resolves.toBeUndefined();
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('une relecture qui lève après la panne referme aussi (fail-closed)', async () => {
    const { prisma, updateMany } = prismaWith({ activeMember: true, readFails: true });

    await expect(writeSalonAdmission(prisma, entry({ admission: created }), async () => { throw new Error('x'); })).rejects.toThrow('x');
    expect(updateMany).toHaveBeenCalled();
  });

  it('le créateur de la communauté garde son entrée quand son admission lève', async () => {
    const { prisma, findFirst, updateMany } = prismaWith({ activeMember: false });

    await expect(writeSalonAdmission(prisma, entry({ userId: CREATOR, admission: created }), async () => { throw new Error('x'); })).resolves.toBeUndefined();
    expect(findFirst).not.toHaveBeenCalled();
    expect(updateMany).not.toHaveBeenCalled();
  });
});

describe('#20933 — la ligne fermée par une sortie concurrente garde sa corbeille', () => {
  const before = { leftAt: new Date('2026-05-01T10:00:00Z'), deletedForMe: new Date('2026-05-02T10:00:00Z') };

  it('la sortie de la communauté a déjà refermé la ligne rallumée : « supprimé pour moi » est reposé', async () => {
    const { prisma, updateMany } = prismaWith({ activeMember: false, alreadyClosed: true });
    expect(await confirmSalonEntry(prisma, entry({ withdrawTo: before }))).toBe(false);
    expect(updateMany).toHaveBeenLastCalledWith({
      where: { id: PARTICIPANT, isActive: false, OR: [{ deletedForMe: null }, { deletedForMe: { isSet: false } }] },
      data: { deletedForMe: before.deletedForMe },
    });
  });

  it('rien n’est reposé quand la ligne n’était pas dans la corbeille', async () => {
    const { prisma, updateMany } = prismaWith({ activeMember: false, alreadyClosed: true });
    await confirmSalonEntry(prisma, entry({ withdrawTo: { leftAt: before.leftAt, deletedForMe: null } }));
    expect(updateMany).toHaveBeenCalledTimes(1);
  });

  it('#20951 — la sortie concurrente a refermé la ligne : le rang, la borne d’historique et le lien d’avant sont reposés, sans toucher au départ', async () => {
    const { prisma, updateMany } = prismaWith({ activeMember: false, alreadyClosed: true });
    const columns = { role: 'admin', historyVisibleFrom: new Date('2026-04-15T10:00:00Z'), shareLinkId: '507f1f77bcf86cd7994390aa' };
    await confirmSalonEntry(prisma, entry({ withdrawTo: { ...before, ...columns } }));
    expect(updateMany).toHaveBeenCalledWith({ where: { id: PARTICIPANT, isActive: false }, data: { ...columns, isActive: false } });
  });

  it('#20951 — sur un démenti, la fermeture rend TOUTES les colonnes d’avant en une écriture', async () => {
    const { prisma, updateMany } = prismaWith({ activeMember: false });
    const columns = { role: 'admin', historyVisibleFrom: null, shareLinkId: null, permissions: { canSendMessages: true, canViewHistory: false } };
    await confirmSalonEntry(prisma, entry({ withdrawTo: { ...before, ...columns } }));
    expect(updateMany).toHaveBeenCalledTimes(1);
    expect(updateMany).toHaveBeenCalledWith({ where: { id: PARTICIPANT, isActive: true }, data: { ...before, ...columns, isActive: false } });
  });

  it('une ligne neuve (sans état d’avant) n’est jamais touchée une seconde fois', async () => {
    const { prisma, updateMany } = prismaWith({ activeMember: false, alreadyClosed: true });
    await confirmSalonEntry(prisma, entry());
    expect(updateMany).toHaveBeenCalledTimes(1);
  });
});

/**
 * #20993 — une ligne en mémoire dont `updateMany` ÉVALUE le `where` (égalités, `OR` de `unsetOrNull`),
 * à la sémantique Mongo : `null` n'apparie qu'un `null` explicite, une clé absente n'apparie pas `null`.
 */
function rowStore(initial: Record<string, unknown>) {
  const row: Record<string, unknown> = { ...initial };
  const matches = (where: Record<string, unknown>): boolean => Object.entries(where).every(([key, value]) => {
    if (key === 'OR') return (value as Record<string, unknown>[]).some((clause) => matches(clause));
    if (value && typeof value === 'object' && 'isSet' in (value as object)) return (key in row) === (value as { isSet: boolean }).isSet;
    return key in row && JSON.stringify(row[key]) === JSON.stringify(value);
  });
  const updateMany = jest.fn(async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
    if (!matches(where)) return { count: 0 };
    Object.assign(row, data);
    return { count: 1 };
  });
  const findFirst = jest.fn(async () => null);
  return { row, prisma: { communityMember: { findFirst }, participant: { updateMany } } as never };
}

describe('#20993 — un passage concurrent n’est ni refermé ni écrasé', () => {
  const before = { leftAt: new Date('2026-05-01T10:00:00Z'), deletedForMe: new Date('2026-05-02T10:00:00Z'), role: 'admin', shareLinkId: '507f1f77bcf86cd7994390aa', language: 'es' };
  const wrote = { type: 'user', displayName: 'Bob', role: 'member', language: 'fr', shareLinkId: null, permissions: { canViewHistory: false } };
  const exitAt = new Date('2026-11-29T00:00:05Z');
  /** La ligne après l'écriture de la porte A puis la sortie concurrente qui l'a refermée. */
  const closedAfterDoorA = { id: PARTICIPANT, ...wrote, isActive: false, leftAt: exitAt, deletedForMe: null };

  it('la sortie a refermé la ligne de la porte A : l’état d’avant ET la corbeille sont reposés, même quand l’instantané diffère de l’empreinte', async () => {
    const { row, prisma } = rowStore(closedAfterDoorA);
    expect(await confirmSalonEntry(prisma, entry({ withdrawTo: before, wrote }))).toBe(false);
    expect(row).toMatchObject({ role: 'admin', shareLinkId: before.shareLinkId, language: 'es', deletedForMe: before.deletedForMe, leftAt: exitAt, isActive: false });
  });

  it('un passage B a réécrit la ligne avant le rattrapage de A : rien de B n’est écrasé', async () => {
    const passageB = { ...closedAfterDoorA, role: 'member', shareLinkId: '507f1f77bcf86cd7994390bb', historyVisibleFrom: null };
    const { row, prisma } = rowStore(passageB);
    await confirmSalonEntry(prisma, entry({ withdrawTo: before, wrote }));
    expect(row).toEqual(passageB);
  });

  it('un renommage dans la fenêtre ne fait pas rater l’empreinte', async () => {
    const { row, prisma } = rowStore({ ...closedAfterDoorA, displayName: 'Bobby' });
    await confirmSalonEntry(prisma, entry({ withdrawTo: before, wrote }));
    expect(row).toMatchObject({ role: 'admin', deletedForMe: before.deletedForMe });
  });

  it('la fermeture d’une entrée démentie ne change pas : elle ne vise que la ligne encore active', async () => {
    const { prisma, updateMany } = prismaWith({ activeMember: false });
    await confirmSalonEntry(prisma, entry({ withdrawTo: before, wrote }));
    expect(updateMany).toHaveBeenCalledTimes(1);
    expect(updateMany).toHaveBeenCalledWith({ where: { id: PARTICIPANT, isActive: true }, data: { ...before, isActive: false } });
  });

  it('une valeur que la porte n’a pas écrite n’entre pas dans l’empreinte', async () => {
    const { prisma, updateMany } = prismaWith({ activeMember: false, alreadyClosed: true });
    await confirmSalonEntry(prisma, entry({ withdrawTo: before, wrote: { role: 'member' } }));
    expect(updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: PARTICIPANT, isActive: false, role: 'member' } }));
  });
});

describe('checkSalonEntry — #20930 : le démenti et la panne ne se confondent plus', () => {
  beforeEach(() => invalidateParticipantLookup.mockClear());

  it('un membre toujours actif : « confirmed », rien ne se referme', async () => {
    const { prisma, updateMany } = prismaWith({ activeMember: true });

    await expect(checkSalonEntry(prisma, entry())).resolves.toBe('confirmed');
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('un salon hors communauté gardée : « confirmed » sans relecture', async () => {
    const { prisma, findFirst } = prismaWith({ activeMember: false });

    await expect(checkSalonEntry(prisma, entry({ community: null }))).resolves.toBe('confirmed');
    expect(findFirst).not.toHaveBeenCalled();
  });

  it('retiré pendant l’entrée : « withdrawn », la ligne se referme', async () => {
    const { prisma, updateMany } = prismaWith({ activeMember: false });

    await expect(checkSalonEntry(prisma, entry())).resolves.toBe('withdrawn');
    expect(updateMany).toHaveBeenCalled();
  });

  it('une relecture qui lève : « unverifiable », et la ligne se referme quand même (fail-closed)', async () => {
    const { prisma, updateMany } = prismaWith({ activeMember: true, readFails: true });

    await expect(checkSalonEntry(prisma, entry())).resolves.toBe('unverifiable');
    expect(updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: PARTICIPANT, isActive: true },
      data: { isActive: false, leftAt: NOW },
    }));
  });

  it('confirmSalonEntry reste la projection booléenne : seule « confirmed » vaut true', async () => {
    await expect(confirmSalonEntry(prismaWith({ activeMember: true }).prisma, entry())).resolves.toBe(true);
    await expect(confirmSalonEntry(prismaWith({ activeMember: false }).prisma, entry())).resolves.toBe(false);
    await expect(confirmSalonEntry(prismaWith({ activeMember: true, readFails: true }).prisma, entry())).resolves.toBe(false);
  });
});
