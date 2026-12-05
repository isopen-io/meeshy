/**
 * #21973 — une communauté PRIVÉE ne se signale que par qui a pu l'atteindre.
 *
 * `verifierCible` rendait atteignable toute communauté existante, sauf pour son
 * créateur : un identifiant de communauté privée deviné se signalait par
 * n'importe qui, et le 201/404 disait qu'elle existait. La loi de lecture
 * refuse pourtant le détail d'une privée à un non-membre.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { verifierCible } from '../../../routes/reports/target';

const MOI = '507f1f77bcf86cd799439031';
const CREATEUR = '507f1f77bcf86cd799439032';
const COMMUNAUTE = '507f1f77bcf86cd799439050';
const ANONYME = '507f1f77bcf86cd799439070';

type Ligne = Readonly<Record<string, unknown>>;

const correspond = (ligne: Ligne, where: Record<string, unknown>) =>
  Object.entries(where).every(([cle, valeur]) => ligne[cle] === valeur);

const base = (options: {
  readonly isPrivate: boolean;
  readonly membres?: readonly Ligne[];
  readonly demandes?: readonly Ligne[];
}) => ({
  community: {
    findUnique: async () => ({ id: COMMUNAUTE, createdBy: CREATEUR, isPrivate: options.isPrivate }),
  },
  communityMember: {
    findFirst: async (a: { where: Record<string, unknown> }) =>
      (options.membres ?? []).find((ligne) => correspond(ligne, a.where)) ?? null,
  },
  communityJoinRequest: {
    findFirst: async (a: { where: Record<string, unknown> }) =>
      (options.demandes ?? []).find((ligne) => correspond(ligne, a.where)) ?? null,
  },
}) as never;

const verdict = (prisma: never, signalant: { userId?: string; participantId?: string } = { userId: MOI }) =>
  verifierCible({ prisma, signalant, type: 'community', entityId: COMMUNAUTE });

const membre = (isActive: boolean): Ligne => ({ id: 'm', communityId: COMMUNAUTE, userId: MOI, isActive });
const demande = (status: string): Ligne => ({ id: 'd', communityId: COMMUNAUTE, userId: MOI, status });

describe('verifierCible — communauté privée : seul qui l\'a atteinte la signale (#21973)', () => {
  it('un inscrit sans lien avec une communauté privée reçoit le même refus qu\'un identifiant inventé', async () => {
    const refus = await verdict(base({ isPrivate: true }));
    expect(refus.atteignable).toBe(false);
    const inventee = await verifierCible({
      prisma: { community: { findUnique: async () => null } } as never,
      signalant: { userId: MOI },
      type: 'community',
      entityId: COMMUNAUTE,
    });
    expect(inventee.atteignable).toBe(false);
  });

  it('l\'appartenance d\'un AUTRE à la communauté ne m\'ouvre rien', async () => {
    const autre: Ligne = { id: 'm', communityId: COMMUNAUTE, userId: CREATEUR, isActive: true };
    expect((await verdict(base({ isPrivate: true, membres: [autre] }))).atteignable).toBe(false);
  });

  it('une ligne d\'appartenance dans une AUTRE communauté ne m\'ouvre rien', async () => {
    const ailleurs: Ligne = { id: 'm', communityId: '507f1f77bcf86cd799439099', userId: MOI, isActive: true };
    expect((await verdict(base({ isPrivate: true, membres: [ailleurs] }))).atteignable).toBe(false);
  });

  it('un membre actif la signale', async () => {
    expect((await verdict(base({ isPrivate: true, membres: [membre(true)] }))).atteignable).toBe(true);
  });

  it('un ancien membre la signale : on part souvent d\'une communauté parce qu\'on y a été harcelé', async () => {
    expect((await verdict(base({ isPrivate: true, membres: [membre(false)] }))).atteignable).toBe(true);
  });

  it.each(['pending', 'rejected', 'accepted', 'expired'])('qui y a demandé l\'entrée (%s) la signale', async (status) => {
    expect((await verdict(base({ isPrivate: true, demandes: [demande(status)] }))).atteignable).toBe(true);
  });

  it('un anonyme ne signale jamais une communauté privée, sans même que la base soit interrogée sur lui', async () => {
    const lectures: string[] = [];
    const sonde = {
      community: { findUnique: async () => ({ id: COMMUNAUTE, createdBy: CREATEUR, isPrivate: true }) },
      communityMember: { findFirst: async () => { lectures.push('membre'); return { id: 'm' }; } },
      communityJoinRequest: { findFirst: async () => { lectures.push('demande'); return { id: 'd' }; } },
    } as never;
    expect((await verdict(sonde, { participantId: ANONYME })).atteignable).toBe(false);
    expect(lectures).toEqual([]);
  });

  it('le créateur ne signale pas la sienne, privée ou publique', async () => {
    for (const isPrivate of [true, false]) {
      expect((await verdict(base({ isPrivate }), { userId: CREATEUR })).atteignable).toBe(false);
    }
  });
});

describe('verifierCible — communauté publique : quiconque la trouve la signale', () => {
  it('un inscrit sans lien la signale', async () => {
    expect((await verdict(base({ isPrivate: false }))).atteignable).toBe(true);
  });

  it('un anonyme la signale', async () => {
    expect((await verdict(base({ isPrivate: false }), { participantId: ANONYME })).atteignable).toBe(true);
  });
});
