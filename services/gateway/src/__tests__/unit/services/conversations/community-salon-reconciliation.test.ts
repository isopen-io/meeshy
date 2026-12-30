/**
 * #16711 — une sortie de salon PERDUE se rattrape.
 *
 * `exitCommunitySalons` ne rejette jamais : si sa lecture des salons lève, la
 * route de départ répond 200 et l'ancien membre garde ses lignes `Participant`
 * actives sans que rien ne les referme. Le rattrapage relit, communauté privée
 * par communauté privée, les ANCIENS membres (une ligne `CommunityMember`
 * inactive, aucune active) et rejoue pour eux la sortie de #16704 — qui ne
 * touche que des lignes encore actives, donc rejouée deux fois, elle ne fait
 * rien la seconde.
 *
 * Il ne touche JAMAIS un occupant qui n'a jamais été membre : ce n'est pas une
 * sortie perdue, c'est la question de la bascule en privée (#16723), tranchée
 * au moment de la bascule.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, beforeEach } from '@jest/globals';

const exitCommunitySalonsOf = jest.fn<any>(async () => ({ exitedConversationIds: [], announcements: Promise.resolve() }));
jest.mock('../../../../services/conversations/communitySalonExit', () => ({
  exitCommunitySalonsOf: (...args: unknown[]) => exitCommunitySalonsOf(...args),
}));

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() }) },
}));

import { activeMembersAsked } from '../../../helpers/community-activity-asked';
import {
  reconcileCommunitySalons,
  reconcilePrivateCommunitySalons,
  salonReconciliationModeOf,
  SALON_RECONCILIATION_PAGE,
} from '../../../../services/conversations/communitySalonReconciliation';

const COMMUNITY = '507f1f77bcf86cd799439044';
const OTHER_COMMUNITY = '507f1f77bcf86cd799439055';
const CREATOR = '507f1f77bcf86cd799439011';
const DEPARTED = '507f1f77bcf86cd799439033';
const MEMBER = '507f1f77bcf86cd799439022';
const NOW = new Date('2026-11-29T00:00:00Z');

type Membre = { readonly id: string; readonly communityId: string; readonly userId: string; readonly leftAt: Date | null };
type Communaute = { readonly id: string; readonly createdBy: string; readonly isPrivate: boolean; readonly deletedAt: Date | null };

const hexId = (n: number) => n.toString(16).padStart(24, '0');

function monde(spec: { communautes: readonly Communaute[]; membres: readonly Membre[]; panne?: boolean; occupants?: number }) {
  const communityFindFirst = jest.fn(async ({ where }: any) => spec.communautes.find((c) => c.id === where.id) ?? null);
  const communityFindMany = jest.fn(async ({ where, take }: any) => spec.communautes
    .filter((c) => (where.isPrivate === true ? c.isPrivate : true))
    .filter((c) => (where.id?.gt ? c.id > where.id.gt : true))
    .sort((a, b) => a.id.localeCompare(b.id))
    .slice(0, take));
  const memberFindMany = jest.fn(async ({ where, take }: any) => {
    if (spec.panne) throw new Error('mongo down');
    return spec.membres
      .filter((m) => m.communityId === where.communityId)
      .filter((m) => (m.leftAt === null) === activeMembersAsked(where))
      .filter((m) => (where.userId?.in ? where.userId.in.includes(m.userId) : true))
      .filter((m) => (where.id?.gt ? m.id > where.id.gt : true))
      .sort((a, b) => a.id.localeCompare(b.id))
      .slice(0, take ?? Infinity)
      .map((m) => ({ id: m.id, userId: m.userId }));
  });
  const conversationFindMany = jest.fn(async () => [{ id: 'salon-1' }]);
  const participantCount = jest.fn(async (_args: unknown) => spec.occupants ?? 0);
  const prisma = {
    community: { findFirst: communityFindFirst, findMany: communityFindMany },
    communityMember: { findMany: memberFindMany },
    conversation: { findMany: conversationFindMany },
    participant: { count: participantCount },
  };
  return { deps: { prisma: prisma as never, socketIOHandler: null }, communityFindFirst, communityFindMany, memberFindMany, participantCount };
}

const prive: Communaute = { id: COMMUNITY, createdBy: CREATOR, isPrivate: true, deletedAt: null };
const membre = (id: number, userId: string, present: boolean, communityId = COMMUNITY): Membre => ({ id: hexId(id), communityId, userId, leftAt: present ? null : NOW });

const sortisDuDernierAppel = (): readonly string[] => {
  const call = exitCommunitySalonsOf.mock.calls.at(-1) as [unknown, { userIds: readonly string[] }] | undefined;
  return call ? [...call[1].userIds].sort() : [];
};

describe('reconcileCommunitySalons — #16711', () => {
  beforeEach(() => exitCommunitySalonsOf.mockClear());

  it('rejoue la sortie de l’ANCIEN membre d’une communauté privée', async () => {
    const { deps } = monde({ communautes: [prive], membres: [membre(1, DEPARTED, false), membre(2, MEMBER, true)] });

    await reconcileCommunitySalons(deps, { communityId: COMMUNITY, now: NOW, mode: 'apply' });

    expect(exitCommunitySalonsOf).toHaveBeenCalledTimes(1);
    expect(exitCommunitySalonsOf.mock.calls[0][1]).toEqual(expect.objectContaining({ communityId: COMMUNITY, userIds: [DEPARTED], now: NOW }));
  });

  it('relit l’appartenance au moment de fermer : un ancien membre que l’on vient de réinviter ne sort pas', async () => {
    const membres: Membre[] = [membre(1, DEPARTED, false)];
    const { deps } = monde({ communautes: [prive], membres });

    await reconcileCommunitySalons(deps, { communityId: COMMUNITY, now: NOW, mode: 'apply' });
    const stillDeparting = (exitCommunitySalonsOf.mock.calls[0][1] as { stillDeparting: (ids: readonly string[]) => Promise<ReadonlySet<string>> }).stillDeparting;
    membres.push(membre(2, DEPARTED, true));

    expect([...await stillDeparting([DEPARTED, CREATOR])]).toEqual([]);
    membres.pop();
    expect([...await stillDeparting([DEPARTED, CREATOR])]).toEqual([DEPARTED]);
  });

  it('en mode count (défaut), mesure les occupants sans rien fermer', async () => {
    const { deps, participantCount } = monde({ communautes: [prive], membres: [membre(1, DEPARTED, false)], occupants: 3 });

    const result = await reconcileCommunitySalons(deps, { communityId: COMMUNITY, now: NOW, mode: 'count' });

    expect(result.lingering).toBe(3);
    expect(exitCommunitySalonsOf).not.toHaveBeenCalled();
    expect(participantCount).toHaveBeenCalledWith({ where: { userId: { in: [DEPARTED] }, isActive: true, conversationId: { in: ['salon-1'] } } });
  });

  it('seul « apply » écrit : toute autre valeur de l’environnement mesure', () => {
    expect(salonReconciliationModeOf('apply')).toBe('apply');
    expect(salonReconciliationModeOf(undefined)).toBe('count');
    expect(salonReconciliationModeOf('APPLY')).toBe('count');
    expect(salonReconciliationModeOf('on')).toBe('count');
  });

  it('une paire en double dont une ligne est ACTIVE reste membre : la ligne active fait foi', async () => {
    const { deps } = monde({ communautes: [prive], membres: [membre(1, MEMBER, false), membre(2, MEMBER, true)] });

    await reconcileCommunitySalons(deps, { communityId: COMMUNITY, now: NOW, mode: 'apply' });

    expect(exitCommunitySalonsOf).not.toHaveBeenCalled();
  });

  it('le créateur de la communauté ne sort jamais, même sans ligne active', async () => {
    const { deps } = monde({ communautes: [prive], membres: [membre(1, CREATOR, false), membre(2, DEPARTED, false)] });

    await reconcileCommunitySalons(deps, { communityId: COMMUNITY, now: NOW, mode: 'apply' });

    expect(sortisDuDernierAppel()).toEqual([DEPARTED]);
  });

  it('une communauté publique vivante laisse ses salons ouverts : rien ne se relit', async () => {
    const { deps, memberFindMany } = monde({ communautes: [{ ...prive, isPrivate: false }], membres: [membre(1, DEPARTED, false)] });

    await reconcileCommunitySalons(deps, { communityId: COMMUNITY, now: NOW, mode: 'apply' });

    expect(memberFindMany).not.toHaveBeenCalled();
    expect(exitCommunitySalonsOf).not.toHaveBeenCalled();
  });

  it('une communauté publique DÉSACTIVÉE n’est pas rattrapée (la désactivation décide seule, #16739)', async () => {
    const { deps } = monde({ communautes: [{ ...prive, isPrivate: false, deletedAt: NOW }], membres: [membre(1, DEPARTED, false)] });

    await reconcileCommunitySalons(deps, { communityId: COMMUNITY, now: NOW, mode: 'apply' });

    expect(exitCommunitySalonsOf).not.toHaveBeenCalled();
  });

  it('une communauté privée DÉSACTIVÉE reste gardée : ses anciens membres sortent', async () => {
    const { deps } = monde({ communautes: [{ ...prive, deletedAt: NOW }], membres: [membre(1, DEPARTED, false)] });

    await reconcileCommunitySalons(deps, { communityId: COMMUNITY, now: NOW, mode: 'apply' });

    expect(sortisDuDernierAppel()).toEqual([DEPARTED]);
  });

  it('sans ancien membre, aucune sortie n’est demandée', async () => {
    const { deps } = monde({ communautes: [prive], membres: [membre(1, MEMBER, true)] });

    await reconcileCommunitySalons(deps, { communityId: COMMUNITY, now: NOW, mode: 'apply' });

    expect(exitCommunitySalonsOf).not.toHaveBeenCalled();
  });

  it('les anciens membres se lisent par pages, et tous sortent', async () => {
    const total = SALON_RECONCILIATION_PAGE + 3;
    const membres = Array.from({ length: total }, (_, i) => membre(i + 1, hexId(10_000 + i), false));
    const { deps, memberFindMany } = monde({ communautes: [prive], membres });

    await reconcileCommunitySalons(deps, { communityId: COMMUNITY, now: NOW, mode: 'apply' });

    expect(sortisDuDernierAppel()).toHaveLength(total);
    const pages = memberFindMany.mock.calls.filter(([args]: any) => activeMembersAsked(args.where) === false);
    expect(pages.length).toBeGreaterThanOrEqual(2);
    pages.forEach(([args]: any) => expect(args.take).toBe(SALON_RECONCILIATION_PAGE));
  });

  it('une panne de lecture ne rejette pas : le prochain passage rattrapera', async () => {
    const { deps } = monde({ communautes: [prive], membres: [membre(1, DEPARTED, false)], panne: true });

    await expect(reconcileCommunitySalons(deps, { communityId: COMMUNITY, now: NOW, mode: 'apply' })).resolves.toBeDefined();
    expect(exitCommunitySalonsOf).not.toHaveBeenCalled();
  });
});

describe('reconcilePrivateCommunitySalons — le balayage tournant, #16711', () => {
  beforeEach(() => exitCommunitySalonsOf.mockClear());

  it('ne parcourt que les communautés privées, dans l’ordre, et rend le curseur d’une page pleine', async () => {
    const publique: Communaute = { id: '507f1f77bcf86cd799439000', createdBy: CREATOR, isPrivate: false, deletedAt: null };
    const autre: Communaute = { id: OTHER_COMMUNITY, createdBy: CREATOR, isPrivate: true, deletedAt: null };
    const { deps, communityFindMany } = monde({
      communautes: [publique, prive, autre],
      membres: [membre(1, DEPARTED, false), membre(2, MEMBER, false, OTHER_COMMUNITY)],
    });

    const first = await reconcilePrivateCommunitySalons(deps, { after: null, take: 1, now: NOW, mode: 'apply' });

    expect(communityFindMany.mock.calls[0][0]).toMatchObject({ where: { isPrivate: true } });
    expect(first.next).toBe(COMMUNITY);
    expect(sortisDuDernierAppel()).toEqual([DEPARTED]);

    const second = await reconcilePrivateCommunitySalons(deps, { after: first.next, take: 1, now: NOW, mode: 'apply' });

    expect(second.next).toBe(OTHER_COMMUNITY);
    expect(sortisDuDernierAppel()).toEqual([MEMBER]);

    const third = await reconcilePrivateCommunitySalons(deps, { after: second.next, take: 1, now: NOW, mode: 'apply' });
    expect(third.next).toBeNull();
  });

  it('une page incomplète remet le curseur au début', async () => {
    const { deps } = monde({ communautes: [prive], membres: [] });

    const pass = await reconcilePrivateCommunitySalons(deps, { after: null, take: 10, now: NOW, mode: 'apply' });

    expect(pass.next).toBeNull();
  });

  it('attend les annonces de chaque sortie avant de rendre la main', async () => {
    let announced = false;
    exitCommunitySalonsOf.mockImplementationOnce(async () => ({
      exitedConversationIds: ['c'],
      announcements: new Promise<void>((resolve) => setImmediate(() => { announced = true; resolve(); })),
    }));
    const { deps } = monde({ communautes: [prive], membres: [membre(1, DEPARTED, false)] });

    await reconcilePrivateCommunitySalons(deps, { after: null, take: 10, now: NOW, mode: 'apply' });

    expect(announced).toBe(true);
  });
});
