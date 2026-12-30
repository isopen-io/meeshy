/**
 * #14273 — le relais d'une réaction revérifie la réaction elle-même, avant et
 * après chaque lot (même forme que le retrait d'un lot de #14253) : une
 * réaction retirée pendant le relais — `retractReactionNotifications` peut
 * passer pendant `deliver` — ne laisse aucune ligne `friend_content_reaction`
 * orpheline. L'identité revérifiée est le triplet exact (publication,
 * acteur, emoji), comme le retrait.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';

jest.mock('../../../utils/logger', () => require('../../../__tests__/helpers/notification-service-doubles').makeLoggerModule());
jest.mock('../../../utils/logger-enhanced', () =>
  require('../../../__tests__/helpers/notification-service-doubles').makeLoggerEnhancedModule()
);

import { relayActivityToEntourage, relayRepostToEntourage, RELAY_BATCH_SIZE } from '../fanout/activity-relay';
import { AUTEUR, COMMENTATEUR as ACTEUR, SANG, POST, monde, type Link, type World } from '../../../__tests__/helpers/circle-world';

const REPOST = 'ffffffffffffffffffffffff';
const EMOJI = '❤️';
const AUTRE_EMOJI = '😂';

type Reaction = { readonly postId: string; readonly userId: string; readonly emoji: string };

type EtatReaction = {
  reactions: Reaction[];
  failing: boolean;
  lectures: number;
};

const EXACTE: Reaction = { postId: POST, userId: ACTEUR, emoji: EMOJI };

const retirerExacte = (etat: EtatReaction): void => {
  etat.reactions = etat.reactions.filter((reaction) => !(reaction.postId === POST && reaction.userId === ACTEUR && reaction.emoji === EMOJI));
};

const proches = (count: number): string[] => Array.from({ length: count }, (_, i) => `8${String(i).padStart(23, '0')}`);

type ReactionCritere = { readonly postId?: unknown; readonly userId?: unknown; readonly emoji?: unknown };

const critereDe = (args?: { where?: Record<string, unknown> }): ReactionCritere => {
  const where = args?.where ?? {};
  const unique = where['post_user_reaction_unique'];
  if (typeof unique === 'object' && unique !== null) {
    const u = unique as Record<string, unknown>;
    return { postId: u.postId, userId: u.userId, emoji: u.emoji };
  }
  return { postId: where.postId, userId: where.userId, emoji: where.emoji };
};

const correspond = (reaction: Reaction, critere: ReactionCritere): boolean =>
  (critere.postId === undefined || critere.postId === reaction.postId) &&
  (critere.userId === undefined || critere.userId === reaction.userId) &&
  (critere.emoji === undefined || critere.emoji === reaction.emoji);

/** Le double de `postReaction` : il répond à la requête par le triplet, et jette si la lecture est en panne. */
const installerPostReaction = (m: ReturnType<typeof monde>, etat: EtatReaction): void => {
  (m.prisma as unknown as { postReaction: unknown }).postReaction = {
    findFirst: async (args?: { where?: Record<string, unknown> }) => {
      etat.lectures += 1;
      if (etat.failing) throw new Error('mongo down');
      const trouvee = etat.reactions.find((reaction) => correspond(reaction, critereDe(args)));
      return trouvee ? { id: 'reaction-1' } : null;
    },
    findMany: async () => [],
  };
};

const liensSang = (ids: readonly string[]): Link[] =>
  ids.flatMap((id): readonly Link[] => [[AUTEUR, id, 'BLOOD'] as Link, [ACTEUR, id, 'BLOOD'] as Link]);

/**
 * Un relais de réaction à `ids`, avec la réaction `EXACTE` présente par défaut.
 * `pendantLEnvoi` s'applique à la prise de la clé « une fois », c'est-à-dire
 * APRÈS l'admission et AVANT le premier lot : la fenêtre que la revérification
 * doit couvrir.
 */
const relaisReaction = (
  ids: readonly string[],
  options: { readonly reactions?: readonly Reaction[]; readonly pendantLEnvoi?: (etat: EtatReaction) => void } = {}
) => {
  const m = monde({
    settings: { [AUTEUR]: { circleOnMyContentReaction: 'BLOOD' }, [ACTEUR]: { circleElsewhereReaction: 'BLOOD' } },
    extraLinks: liensSang(ids),
    post: { id: POST, authorId: AUTEUR, type: 'POST', visibility: 'PUBLIC', visibilityUserIds: [], content: '', expiresAt: null },
  });
  const etat: EtatReaction = { reactions: [...(options.reactions ?? [EXACTE])], failing: false, lectures: 0 };
  installerPostReaction(m, etat);
  if (options.pendantLEnvoi !== undefined) {
    const throttle = (m.deps as unknown as { relayThrottle: { setnx: (key: string, value: string, ttl?: number) => Promise<boolean> } }).relayThrottle;
    const setnx = throttle.setnx;
    throttle.setnx = async (key, value, ttl) => {
      if (key.startsWith('notif:relay:')) options.pendantLEnvoi?.(etat);
      return setnx(key, value, ttl);
    };
  }
  return { m, etat };
};

const reagir = (m: ReturnType<typeof monde>) =>
  relayActivityToEntourage(m.deps, { activity: 'reaction', postId: POST, actorId: ACTEUR, emoji: EMOJI });

/** Le magasin de lignes écrites par le lot, avec une ligne étrangère, et l'annonceur du retrait. */
const installerMagasin = (m: ReturnType<typeof monde>, auCreation: (compteur: number) => void) => {
  const base = new Map<string, { id: string; userId: string }>();
  const autre = { id: 'n-autre', userId: AUTEUR };
  base.set(autre.id, autre);
  let compteur = 0;
  m.createNotification.mockImplementation((async (params: { userId: string }) => {
    compteur += 1;
    auCreation(compteur);
    const row = { id: `n-${compteur}`, userId: params.userId };
    base.set(row.id, row);
    return row;
  }) as never);
  (m.prisma as unknown as { notification: unknown }).notification = {
    deleteMany: async (args: { where: { id: { in: string[] } } }) => {
      args.where.id.in.forEach((id) => base.delete(id));
      return { count: args.where.id.in.length };
    },
  };
  const announce = jest.fn(async (_rows: readonly { id: string; pushSent: boolean }[]) => undefined);
  (m.deps as unknown as { announcer: unknown }).announcer = { announceNotificationsRetracted: announce };
  return { base, announce };
};

describe('le relais d’une réaction revérifie la réaction avant et après chaque lot (#14273)', () => {
  it('témoin : réaction présente avant et après chaque lot ⇒ tous les lots partent', async () => {
    const ids = proches(RELAY_BATCH_SIZE + 5);
    const { m, etat } = relaisReaction(ids);
    await reagir(m);
    expect(m.createNotification.mock.calls).toHaveLength(RELAY_BATCH_SIZE + 5);
    expect(new Set(m.notified('friend_content_reaction'))).toEqual(new Set(ids));
    expect(etat.lectures).toBeGreaterThanOrEqual(4);
  });

  it('retirée entre l’admission et le premier lot ⇒ aucune création', async () => {
    const { m } = relaisReaction(proches(5), { pendantLEnvoi: retirerExacte });
    await reagir(m);
    expect(m.createNotification.mock.calls).toHaveLength(0);
    expect(m.notified()).toEqual([]);
  });

  it('retirée pendant le lot 1 ⇒ le lot retire ses lignes, les annonce, et le lot 2 ne part pas', async () => {
    const { m, etat } = relaisReaction(proches(RELAY_BATCH_SIZE + 5));
    const { base, announce } = installerMagasin(m, (compteur) => {
      if (compteur === 1) retirerExacte(etat);
    });
    await reagir(m);
    expect(m.createNotification.mock.calls).toHaveLength(RELAY_BATCH_SIZE);
    expect([...base.keys()]).toEqual(['n-autre']);
    expect(announce.mock.calls).toHaveLength(1);
    expect(announce.mock.calls[0]?.[0]).toHaveLength(RELAY_BATCH_SIZE);
    expect(announce.mock.calls[0]?.[0].every((row) => row.pushSent)).toBe(true);
  });

  it('retirée pendant un lot ultérieur ⇒ seul ce lot est retiré, les antérieurs restent, le suivant ne part pas', async () => {
    const { m, etat } = relaisReaction(proches(RELAY_BATCH_SIZE * 2 + 5));
    const { base, announce } = installerMagasin(m, (compteur) => {
      if (compteur > RELAY_BATCH_SIZE) retirerExacte(etat);
    });
    await reagir(m);
    expect(m.createNotification.mock.calls).toHaveLength(RELAY_BATCH_SIZE * 2);
    expect([...base.keys()]).toEqual(['n-autre', ...Array.from({ length: RELAY_BATCH_SIZE }, (_, i) => `n-${i + 1}`)]);
    expect(announce.mock.calls).toHaveLength(1);
    expect(announce.mock.calls[0]?.[0]).toHaveLength(RELAY_BATCH_SIZE);
    expect(announce.mock.calls[0]?.[0].every((row) => row.pushSent)).toBe(true);
  });

  it.each<[string, Reaction]>([
    ['un autre emoji est présent, le relayé est absent', { postId: POST, userId: ACTEUR, emoji: AUTRE_EMOJI }],
    ['une réaction d’un autre acteur est présente', { postId: POST, userId: SANG, emoji: EMOJI }],
    ['une réaction sur une autre publication est présente', { postId: REPOST, userId: ACTEUR, emoji: EMOJI }],
  ])('%s ⇒ aucune ligne (le triplet exact)', async (_label, presente) => {
    const { m } = relaisReaction(proches(3), { reactions: [presente] });
    await reagir(m);
    expect(m.createNotification.mock.calls).toHaveLength(0);
    expect(m.notified()).toEqual([]);
  });

  it('lecture de la réaction en échec avant le premier lot ⇒ aucune création', async () => {
    const { m } = relaisReaction(proches(5), {
      pendantLEnvoi: (etat) => {
        etat.failing = true;
      },
    });
    await reagir(m);
    expect(m.createNotification.mock.calls).toHaveLength(0);
    expect(m.notified()).toEqual([]);
  });

  it('lecture de la réaction en échec pendant un lot ⇒ pas de nouveau lot, les lignes du lot restent comme en #14253', async () => {
    const { m, etat } = relaisReaction(proches(RELAY_BATCH_SIZE + 5));
    const { base, announce } = installerMagasin(m, (compteur) => {
      if (compteur === 1) etat.failing = true;
    });
    await reagir(m);
    expect(m.createNotification.mock.calls).toHaveLength(RELAY_BATCH_SIZE);
    expect(base.size).toBe(RELAY_BATCH_SIZE + 1);
    expect(announce).not.toHaveBeenCalled();
  });

  it('réaction relayée sans emoji ⇒ aucune lecture de réaction, le relais part', async () => {
    const { m, etat } = relaisReaction(proches(3));
    etat.failing = true;
    await relayActivityToEntourage(m.deps, { activity: 'reaction', postId: POST, actorId: ACTEUR });
    expect(m.notified('friend_content_reaction')).toHaveLength(3);
    expect(etat.lectures).toBe(0);
  });
});

describe('les autres activités ne lisent pas la réaction (#14273)', () => {
  it('partage : la lecture de la réaction en échec ne l’empêche pas', async () => {
    const ids = proches(3);
    const m = monde({
      settings: { [AUTEUR]: { circleOnMyContentShare: 'BLOOD' }, [ACTEUR]: { circleElsewhereShare: 'BLOOD' } },
      extraLinks: liensSang(ids),
      post: { id: POST, authorId: AUTEUR, type: 'POST', visibility: 'PUBLIC', visibilityUserIds: [], content: '', expiresAt: null },
    });
    const etat: EtatReaction = { reactions: [], failing: true, lectures: 0 };
    installerPostReaction(m, etat);
    await relayActivityToEntourage(m.deps, { activity: 'share', postId: POST, actorId: ACTEUR });
    expect(new Set(m.notified('friend_content_share'))).toEqual(new Set(ids));
    expect(etat.lectures).toBe(0);
  });

  it.each<[string, boolean, string]>([
    ['republication', false, 'friend_content_repost'],
    ['citation', true, 'friend_content_quote'],
  ])('%s : la lecture de la réaction en échec ne l’empêche pas', async (_label, isQuote, type) => {
    const original = { id: POST, authorId: AUTEUR, type: 'POST', visibility: 'PUBLIC', visibilityUserIds: [], content: '', expiresAt: null };
    const repost = { ...original, id: REPOST, authorId: ACTEUR, isQuote, repostOfId: POST };
    const world: World = {
      extraLinks: [[ACTEUR, SANG, 'BLOOD'] as Link],
      post: original,
      ...(isQuote
        ? { settings: { [AUTEUR]: { circleOnMyContentQuote: 'BLOOD' }, [ACTEUR]: { circleElsewhereQuote: 'BLOOD' } } }
        : {}),
    };
    const m = monde(world);
    m.prisma.post.findFirst = (async (args?: { where?: { id?: string } }) =>
      args?.where?.id === REPOST ? repost : args?.where?.id === POST ? original : null) as unknown as typeof m.prisma.post.findFirst;
    const etat: EtatReaction = { reactions: [], failing: true, lectures: 0 };
    installerPostReaction(m, etat);
    await relayRepostToEntourage(m.deps, { originalPostId: POST, repostId: REPOST, actorId: ACTEUR, reposterEntourageNotified: false });
    expect(m.notified(type)).toContain(SANG);
    expect(etat.lectures).toBe(0);
  });
});
