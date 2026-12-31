/**
 * #14275 — la clé « une fois » d'un relais n'est consommée que si quelque
 * chose est parti. `deliver` pose `notif:relay:*` (7 jours) avant le premier
 * lot : une relecture en échec, une publication masquée puis restaurée, ou
 * un lot entièrement sans ligne ne doivent pas perdre le relais pour 7
 * jours. La clé est rendue quand rien ne part ; le témoin est un relais
 * ultérieur identique, après restauration, qui repart.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';

jest.mock('../../../utils/logger', () => require('../../../__tests__/helpers/notification-service-doubles').makeLoggerModule());
jest.mock('../../../utils/logger-enhanced', () =>
  require('../../../__tests__/helpers/notification-service-doubles').makeLoggerEnhancedModule()
);

import { relayActivityToEntourage, RELAY_BATCH_SIZE } from '../fanout/activity-relay';
import { AUTEUR, COMMENTATEUR as ACTEUR, POST, monde, type Link } from '../../../__tests__/helpers/circle-world';

const EMOJI = '❤️';
const EXACTE = { postId: POST, userId: ACTEUR, emoji: EMOJI } as const;

type Reaction = { readonly postId: string; readonly userId: string; readonly emoji: string };

type EtatPost = { gone: Set<string>; privates: Set<string>; expired: Set<string>; failing: boolean };
type EtatReaction = { reactions: Reaction[]; failing: boolean; lectures: number };

type Etat = {
  post: EtatPost;
  reaction: EtatReaction;
  acteurAbsent: boolean;
  tousNuls: boolean;
  tousRejetes: boolean;
  compteur: number;
};

const proches = (count: number): string[] => Array.from({ length: count }, (_, i) => `8${String(i).padStart(23, '0')}`);

const liensSang = (ids: readonly string[]): Link[] =>
  ids.flatMap((id): readonly Link[] => [[AUTEUR, id, 'BLOOD'] as Link, [ACTEUR, id, 'BLOOD'] as Link]);

const retirerExacte = (etat: EtatReaction): void => {
  etat.reactions = etat.reactions.filter(
    (reaction) => !(reaction.postId === POST && reaction.userId === ACTEUR && reaction.emoji === EMOJI)
  );
};

type OptionsRelais = {
  /** Appliqué une seule fois, à la prise de la clé « une fois » (après l'admission, avant le premier lot). */
  readonly pendantLEnvoi?: (etat: Etat) => void;
  /** Appliqué à chaque `createNotification`, avant qu'il ne rende sa ligne. */
  readonly auCreation?: (compteur: number, etat: Etat) => void;
  /** Un `relayThrottle` sans `del` : le rendu est optionnel, l'ancien comportement doit subsister. */
  readonly sansDel?: boolean;
};

/**
 * Un relais de réaction à `ids`, dont `createNotification` rend de vraies
 * lignes (sauf si `tousNuls`/`tousRejetes`), avec les lectures de
 * publication et de réaction pilotables par `etat`. `restaurer` rend tout
 * à l'état vivant, sans réarmer `auCreation` (basé sur le compteur global).
 */
const mondeRelais = (ids: readonly string[], options: OptionsRelais = {}) => {
  const m = monde({
    settings: { [AUTEUR]: { circleOnMyContentReaction: 'BLOOD' }, [ACTEUR]: { circleElsewhereReaction: 'BLOOD' } },
    extraLinks: liensSang(ids),
    post: { id: POST, authorId: AUTEUR, type: 'POST', visibility: 'PUBLIC', visibilityUserIds: [], content: '', expiresAt: null },
  });
  const etat: Etat = {
    post: { gone: new Set(), privates: new Set(), expired: new Set(), failing: false },
    reaction: { reactions: [{ ...EXACTE }], failing: false, lectures: 0 },
    acteurAbsent: false,
    tousNuls: false,
    tousRejetes: false,
    compteur: 0,
  };
  const base = new Map<string, { id: string; userId: string }>();
  const autre = { id: 'n-autre', userId: AUTEUR };
  base.set(autre.id, autre);

  (m.prisma as unknown as { postReaction: unknown }).postReaction = {
    findFirst: async (args?: { where?: Record<string, unknown> }) => {
      etat.reaction.lectures += 1;
      if (etat.reaction.failing) throw new Error('mongo down');
      const where = args?.where ?? {};
      const trouvee = etat.reaction.reactions.find(
        (reaction) =>
          (where.postId === undefined || where.postId === reaction.postId) &&
          (where.userId === undefined || where.userId === reaction.userId) &&
          (where.emoji === undefined || where.emoji === reaction.emoji)
      );
      return trouvee ? { id: 'reaction-1' } : null;
    },
    findMany: async () => [],
  };

  m.prisma.post.findFirst = (async (args?: { where?: { id?: string } }) => {
    if (etat.post.failing) throw new Error('mongo down');
    const id = args?.where?.id ?? '';
    if (id !== POST || etat.post.gone.has(id)) return null;
    return {
      id: POST,
      authorId: AUTEUR,
      type: 'POST',
      visibility: etat.post.privates.has(id) ? 'PRIVATE' : 'PUBLIC',
      visibilityUserIds: [],
      communityId: null,
      content: '',
      expiresAt: etat.post.expired.has(id) ? new Date(0) : null,
      isQuote: false,
      repostOfId: null,
      originalRepostOfId: null,
    };
  }) as unknown as typeof m.prisma.post.findFirst;

  (m.prisma as unknown as { user: { findUnique: unknown } }).user.findUnique = async (args: { where: { id: string } }) => {
    if (etat.acteurAbsent && args.where.id === ACTEUR) return null;
    return { id: args.where.id, username: args.where.id, displayName: args.where.id, avatar: null };
  };

  m.createNotification.mockImplementation((async (params: { userId: string }) => {
    etat.compteur += 1;
    options.auCreation?.(etat.compteur, etat);
    if (etat.tousRejetes) throw new Error('createNotification down');
    if (etat.tousNuls) return null;
    const row = { id: `n-${etat.compteur}`, userId: params.userId };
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

  let pendantInjecte = false;
  const injecterPendantLEnvoi = (): void => {
    if (pendantInjecte) return;
    pendantInjecte = true;
    options.pendantLEnvoi?.(etat);
  };

  if (options.sansDel === true) {
    const claimed = new Set<string>();
    (m.deps as unknown as { relayThrottle: unknown }).relayThrottle = {
      get: async (key: string) => (claimed.has(key) ? '1' : null),
      setnx: async (key: string, _value: string, _ttl?: number) => {
        if (key.startsWith('notif:relay:')) injecterPendantLEnvoi();
        if (claimed.has(key)) return false;
        claimed.add(key);
        return true;
      },
    };
  } else {
    const throttle = (m.deps as unknown as {
      relayThrottle: { setnx: (key: string, value: string, ttl?: number) => Promise<boolean> };
    }).relayThrottle;
    const setnxInitial = throttle.setnx;
    throttle.setnx = async (key, value, ttl) => {
      if (key.startsWith('notif:relay:')) injecterPendantLEnvoi();
      return setnxInitial(key, value, ttl);
    };
  }

  const restaurer = (): void => {
    etat.post.gone.clear();
    etat.post.privates.clear();
    etat.post.expired.clear();
    etat.post.failing = false;
    etat.reaction.failing = false;
    etat.reaction.reactions = [{ ...EXACTE }];
    etat.acteurAbsent = false;
    etat.tousNuls = false;
    etat.tousRejetes = false;
  };
  const creations = (): number => m.createNotification.mock.calls.length;

  return { m, etat, base, announce, restaurer, creations };
};

const reagir = (m: ReturnType<typeof monde>) =>
  relayActivityToEntourage(m.deps, { activity: 'reaction', postId: POST, actorId: ACTEUR, emoji: EMOJI });

describe('la clé « une fois » n’est consommée que si quelque chose est parti (#14275)', () => {
  it('témoin : un lot parti garde la clé, un relais identique ultérieur n’envoie rien', async () => {
    const ids = proches(3);
    const { m, creations } = mondeRelais(ids);
    await reagir(m);
    expect(creations()).toBe(3);
    expect(new Set(m.notified('friend_content_reaction'))).toEqual(new Set(ids));

    await reagir(m);
    expect(creations()).toBe(3);
  });

  it('lecture de la réaction en échec avant le premier lot, puis rétablie ⇒ le relais ultérieur part', async () => {
    const ids = proches(3);
    const { m, restaurer, creations } = mondeRelais(ids, {
      pendantLEnvoi: (etat) => {
        etat.reaction.failing = true;
      },
    });
    await reagir(m);
    expect(creations()).toBe(0);
    expect(m.notified()).toEqual([]);

    restaurer();
    await reagir(m);
    expect(creations()).toBe(3);
    expect(new Set(m.notified('friend_content_reaction'))).toEqual(new Set(ids));
  });

  it('publication rendue PRIVATE pendant la fenêtre, puis restaurée ⇒ le relais ultérieur part', async () => {
    const ids = proches(3);
    const { m, restaurer, creations } = mondeRelais(ids, {
      pendantLEnvoi: (etat) => {
        etat.post.privates.add(POST);
      },
    });
    await reagir(m);
    expect(creations()).toBe(0);
    expect(m.notified()).toEqual([]);

    restaurer();
    await reagir(m);
    expect(creations()).toBe(3);
    expect(new Set(m.notified('friend_content_reaction'))).toEqual(new Set(ids));
  });

  it('réaction retirée avant le premier lot, puis rétablie ⇒ le relais ultérieur part', async () => {
    const ids = proches(3);
    const { m, restaurer, creations } = mondeRelais(ids, {
      pendantLEnvoi: (etat) => {
        retirerExacte(etat.reaction);
      },
    });
    await reagir(m);
    expect(creations()).toBe(0);
    expect(m.notified()).toEqual([]);

    restaurer();
    await reagir(m);
    expect(creations()).toBe(3);
  });

  it('lecture de la publication en échec avant le premier lot, puis rétablie ⇒ le relais ultérieur part', async () => {
    const ids = proches(3);
    const { m, restaurer, creations } = mondeRelais(ids, {
      pendantLEnvoi: (etat) => {
        etat.post.failing = true;
      },
    });
    await reagir(m);
    expect(creations()).toBe(0);
    expect(m.notified()).toEqual([]);

    restaurer();
    await reagir(m);
    expect(creations()).toBe(3);
  });

  it('suppression pendant le premier lot (retrait du lot), puis restauration ⇒ le relais ultérieur part', async () => {
    const ids = proches(5);
    const { m, base, announce, restaurer, creations } = mondeRelais(ids, {
      auCreation: (compteur, etat) => {
        if (compteur === 1) etat.post.gone.add(POST);
      },
    });
    await reagir(m);
    expect(creations()).toBe(5);
    expect([...base.keys()]).toEqual(['n-autre']);
    expect(announce.mock.calls).toHaveLength(1);
    expect(announce.mock.calls[0]?.[0]).toHaveLength(5);
    expect(announce.mock.calls[0]?.[0].every((row) => row.pushSent)).toBe(true);

    restaurer();
    await reagir(m);
    expect(creations()).toBe(10);
    expect([...base.keys()]).toEqual(['n-autre', 'n-6', 'n-7', 'n-8', 'n-9', 'n-10']);
  });

  it('lot ultérieur retiré mais lots antérieurs partis ⇒ la clé est conservée, le relais ultérieur n’envoie rien', async () => {
    const ids = proches(RELAY_BATCH_SIZE * 2 + 5);
    const { m, base, announce, restaurer, creations } = mondeRelais(ids, {
      auCreation: (compteur, etat) => {
        if (compteur > RELAY_BATCH_SIZE) retirerExacte(etat.reaction);
      },
    });
    await reagir(m);
    expect(creations()).toBe(RELAY_BATCH_SIZE * 2);
    expect([...base.keys()]).toEqual([
      'n-autre',
      ...Array.from({ length: RELAY_BATCH_SIZE }, (_, i) => `n-${i + 1}`),
    ]);
    expect(announce.mock.calls).toHaveLength(1);
    expect(announce.mock.calls[0]?.[0]).toHaveLength(RELAY_BATCH_SIZE);

    restaurer();
    await reagir(m);
    expect(creations()).toBe(RELAY_BATCH_SIZE * 2);
  });

  it('relecture d’après-lot en échec (jet) après un lot avec lignes ⇒ les lignes restent, la clé est conservée', async () => {
    const ids = proches(RELAY_BATCH_SIZE + 5);
    const { m, base, announce, restaurer, creations } = mondeRelais(ids, {
      auCreation: (compteur, etat) => {
        if (compteur === 1) etat.reaction.failing = true;
      },
    });
    await reagir(m);
    expect(creations()).toBe(RELAY_BATCH_SIZE);
    expect(base.size).toBe(RELAY_BATCH_SIZE + 1);
    expect(announce).not.toHaveBeenCalled();

    restaurer();
    await reagir(m);
    expect(creations()).toBe(RELAY_BATCH_SIZE);
  });

  it('tous les createNotification rendent null ⇒ rien ne part, le relais ultérieur part', async () => {
    const ids = proches(3);
    const { m, etat, base, restaurer, creations } = mondeRelais(ids);
    etat.tousNuls = true;
    await reagir(m);
    expect(creations()).toBe(3);
    expect([...base.keys()]).toEqual(['n-autre']);

    restaurer();
    await reagir(m);
    expect(creations()).toBe(6);
    expect(base.size).toBe(4);
  });

  it('tous les createNotification sont rejetés ⇒ rien ne part, le relais ultérieur part', async () => {
    const ids = proches(3);
    const { m, etat, base, restaurer, creations } = mondeRelais(ids);
    etat.tousRejetes = true;
    await reagir(m);
    expect(creations()).toBe(3);
    expect([...base.keys()]).toEqual(['n-autre']);

    restaurer();
    await reagir(m);
    expect(creations()).toBe(6);
    expect(base.size).toBe(4);
  });

  it('acteur introuvable ⇒ rien ne part, le relais ultérieur part quand il réapparaît', async () => {
    const ids = proches(3);
    const { m, etat, restaurer, creations } = mondeRelais(ids);
    etat.acteurAbsent = true;
    await reagir(m);
    expect(creations()).toBe(0);
    expect(m.notified()).toEqual([]);

    restaurer();
    await reagir(m);
    expect(creations()).toBe(3);
    expect(new Set(m.notified('friend_content_reaction'))).toEqual(new Set(ids));
  });

  it('double relayThrottle sans del ⇒ premier relais sans ligne, sans jet, et clé conservée (ancien comportement)', async () => {
    const { m, restaurer, creations } = mondeRelais(proches(3), {
      sansDel: true,
      pendantLEnvoi: (etat) => {
        etat.reaction.failing = true;
      },
    });
    await expect(reagir(m)).resolves.toBeUndefined();
    expect(creations()).toBe(0);

    restaurer();
    await reagir(m);
    expect(creations()).toBe(0);
  });
});
