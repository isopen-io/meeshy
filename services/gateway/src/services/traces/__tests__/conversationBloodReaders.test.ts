/**
 * « La configuration fantôme ne s'applique pas au Sang » (#25217) — quand
 * l'audience nominale d'une trace est la room d'une CONVERSATION (présence dans
 * la conversation, média consulté), à qui part-elle quand son sujet la retient ?
 *
 * À ses Sangs qui sont participants VIVANTS de cette conversation : lien RÉEL
 * accordé des deux côtés, aucun blocage, comptes utilisables — la loi de
 * `bloodBondedAmong`, jamais une boucle réécrite. Un mineur du Sang suit les
 * règles du Sang (#25223). Le monde ÉVALUE chaque `where` : un filtre faux rend
 * un résultat faux.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import { conversationBloodReaders } from '../conversationBloodReaders';
import { circleLink, messagingWorld, ADULT_BIRTH, MINOR_BIRTH, type CircleLink, type Row } from '../../../__tests__/helpers/messaging-circle-world';
import { relationStore } from '../../../__tests__/helpers/user-relation-store';

const CONV = 'cccccc0000000000000000a5';
const OTHER_CONV = 'cccccc0000000000000000a6';
const GHOST = '6400000000000000000000c1';
const SANG = '6400000000000000000000c2';
const AMI = '6400000000000000000000c3';
const SANG_SANS_ACCORD = '6400000000000000000000c4';
const SANG_MINEUR = '6400000000000000000000c5';
const SANG_AILLEURS = '6400000000000000000000c6';
const SANG_BANNI = '6400000000000000000000c7';
const SANG_BLOQUEUR = '6400000000000000000000c8';
const SANG_DESACTIVE = '6400000000000000000000c9';

const LINKS: readonly CircleLink[] = [
  [GHOST, SANG, 'BLOOD'],
  [GHOST, AMI, 'FRIEND'],
  [GHOST, SANG_SANS_ACCORD, 'BLOOD'],
  [GHOST, SANG_MINEUR, 'BLOOD'],
  [GHOST, SANG_AILLEURS, 'BLOOD'],
  [GHOST, SANG_BANNI, 'BLOOD'],
  [GHOST, SANG_BLOQUEUR, 'BLOOD'],
  [GHOST, SANG_DESACTIVE, 'BLOOD'],
];

/** Le Sang n'est tenu que si les DEUX côtés l'accordent : ici l'un n'accorde que Proche. */
const relationRows = (links: readonly CircleLink[]): Row[] =>
  links.map((link, index) => {
    const row = circleLink(link, index);
    return link[1] === SANG_SANS_ACCORD ? { ...row, grantedByHigh: 'CLOSE' } : row;
  });

function world(
  options: { readonly links?: readonly CircleLink[]; readonly failRelations?: boolean; readonly subject?: Row } = {},
) {
  const members = [GHOST, SANG, AMI, SANG_SANS_ACCORD, SANG_MINEUR, SANG_BANNI, SANG_BLOQUEUR, SANG_DESACTIVE];
  const base = messagingWorld({
    users: [...members, SANG_AILLEURS].map((id) => ({
      id,
      birthDate: id === SANG_MINEUR ? MINOR_BIRTH : ADULT_BIRTH,
      ...(id === SANG_BLOQUEUR ? { blockedUserIds: [GHOST] } : {}),
      ...(id === SANG_DESACTIVE ? { deactivatedAt: new Date('2026-12-01T00:00:00.000Z') } : {}),
    })),
    participants: [
      ...members.map((userId, index) => ({
        id: `pa${String(index).padStart(22, '0')}`,
        conversationId: CONV,
        userId,
        isActive: true,
        ...(userId === SANG_BANNI ? { bannedAt: new Date('2026-12-01T00:00:00.000Z') } : {}),
        ...(userId === GHOST ? options.subject ?? {} : {}),
      })),
      { id: 'pb0000000000000000000000', conversationId: OTHER_CONV, userId: SANG_AILLEURS, isActive: true },
    ],
  });
  const relations = relationStore({ relations: relationRows(options.links ?? LINKS) });
  const relationReads = jest.fn(async (args: Parameters<typeof relations.prisma.userRelation.findMany>[0]) => {
    if (options.failRelations) throw new Error('liens illisibles');
    return relations.prisma.userRelation.findMany(args);
  });
  const participantReads = jest.fn(base.participant.findMany);
  const prisma = {
    ...base.prisma,
    ...relations.prisma,
    userRelation: { ...relations.prisma.userRelation, findMany: relationReads },
    participant: { ...base.participant, findMany: participantReads },
  };
  const onError = jest.fn();
  const read = (subjectUserId: string | null = GHOST) =>
    conversationBloodReaders(prisma as never, { subjectUserId, conversationId: CONV, onError });
  return { read, relationReads, participantReads, onError };
}

describe('conversationBloodReaders — les Sangs d’un sujet dans une conversation (#25217)', () => {
  it('rend le Sang accordé des deux côtés, participant vivant — et lui seul parmi les liens ordinaires', async () => {
    const readers = await world().read();
    expect(readers.has(SANG)).toBe(true);
    expect(readers.has(AMI)).toBe(false);
  });

  it('un Sang dont l’accord n’est pas tenu des deux côtés ne lève pas le fantôme', async () => {
    const readers = await world().read();
    expect(readers.has(SANG_SANS_ACCORD)).toBe(false);
  });

  it('la loi du Sang décide au-delà des liens stockés : un blocage ou un compte désactivé rend le fantôme', async () => {
    const readers = await world().read();
    expect(readers.has(SANG_BLOQUEUR)).toBe(false);
    expect(readers.has(SANG_DESACTIVE)).toBe(false);
  });

  it('un mineur du Sang est servi comme le Sang (la loi n’y lit pas l’âge, #25223)', async () => {
    const readers = await world().read();
    expect(readers.has(SANG_MINEUR)).toBe(true);
  });

  it('un Sang qui n’est pas participant VIVANT de cette conversation ne reçoit rien (absent, ou banni)', async () => {
    const readers = await world().read();
    expect(readers.has(SANG_AILLEURS)).toBe(false);
    expect(readers.has(SANG_BANNI)).toBe(false);
    expect([...readers].sort()).toEqual([SANG, SANG_MINEUR].sort());
  });

  it('un sujet qui n’est plus participant VIVANT de la conversation (parti, ou banni) n’est nommé à personne', async () => {
    expect((await world({ subject: { isActive: false } }).read()).size).toBe(0);
    expect((await world({ subject: { bannedAt: new Date('2026-12-01T00:00:00.000Z') } }).read()).size).toBe(0);
  });

  it('sans aucun lien de Sang stocké : une lecture de liens, AUCUNE lecture de participants', async () => {
    const w = world({ links: [[GHOST, AMI, 'FRIEND']] });
    const readers = await w.read();
    expect(readers.size).toBe(0);
    expect(w.relationReads).toHaveBeenCalledTimes(1);
    expect(w.participantReads).not.toHaveBeenCalled();
  });

  it('la lecture des participants est bornée aux Sangs stockés, jamais toute la conversation', async () => {
    const w = world();
    await w.read();
    const narrowed = w.participantReads.mock.calls.map(([args]) => JSON.stringify(args?.where ?? {}));
    expect(narrowed).toHaveLength(1);
    expect(narrowed[0]).toContain(SANG);
    expect(narrowed[0]).not.toContain(AMI);
  });

  it('FERMÉ : des liens illisibles rendent personne, et l’échec est remonté', async () => {
    const w = world({ failRelations: true });
    const readers = await w.read();
    expect(readers.size).toBe(0);
    expect(w.onError).toHaveBeenCalled();
  });

  it('un sujet sans compte n’a pas de Sang', async () => {
    const w = world();
    expect((await w.read(null)).size).toBe(0);
    expect(w.relationReads).not.toHaveBeenCalled();
  });
});
