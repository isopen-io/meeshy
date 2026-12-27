/**
 * `GET /directory/people/:handle` — la fiche par cercle (#18861).
 *
 * `?expand=circle` rend la relation et l'état de chaque capacité ; `?as=<cercle>`,
 * réservé au PROPRIÉTAIRE, rend la fiche telle que ce cercle la voit, par la MÊME
 * loi. Fuseau et pays d'inscription ne partent que selon le cercle.
 *
 * Les témoins s'écrivent sur un cercle AUTRE que le premier (Ami, Connaissance) et
 * mesurent ce qui part À CÔTÉ d'un état fermé : tout passe par `app.inject`, donc
 * par le VRAI sérialiseur.
 *
 * @jest-environment node
 */
import { withBlockRawRead } from '../../../helpers/block-raw-read';
import { describe, it, expect, jest } from '@jest/globals';
import Fastify, { FastifyInstance } from 'fastify';

// Le `CacheStore` partagé n'est pas monté ici : chaque témoin relit l'audience (#19368).
jest.mock('../../../../services/CacheStore', () => ({ getCacheStore: () => undefined }));

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ error: jest.fn(), info: jest.fn(), warn: jest.fn(), debug: jest.fn() }) },
}));
jest.mock('../../../../utils/rate-limiter.js', () => ({
  createCustomRateLimiter: () => ({ middleware: () => async () => undefined }),
}));
jest.mock('../../../../routes/users/presence-gate', () => ({
  ...(jest.requireActual('../../../../routes/users/presence-gate') as object),
  getOptionalAuth: () => async () => undefined,
}));

import { directoryPersonRoutes } from '../../../../routes/directory/person';
import { clearPrivacyPreferencesCache } from '../../../../services/preferences/privacy-cache';

const CIBLE = '507f1f77bcf86cd799439011';
const LECTEUR = '507f1f77bcf86cd799439022';
const LOW = CIBLE < LECTEUR ? CIBLE : LECTEUR;
const HIGH = CIBLE < LECTEUR ? LECTEUR : CIBLE;

const lien = (parLecteur: string, parCible: string) => ({
  id: 'r1',
  userLowId: LOW,
  userHighId: HIGH,
  grantedByLow: LOW === LECTEUR ? parLecteur : parCible,
  grantedByHigh: LOW === LECTEUR ? parCible : parLecteur,
  transitions: [],
});

type Cible = {
  readonly privacy?: Record<string, boolean>;
  readonly deactivatedAt?: Date | null;
  readonly birthDate?: Date | null;
  readonly lecteurBloqueCible?: boolean;
  readonly adresses?: ReadonlyArray<Record<string, unknown>>;
  readonly communautes?: boolean;
};

function prismaDouble(row: ReturnType<typeof lien> | null, cible: Cible = {}) {
  return {
    userPreferences: {
      findMany: jest.fn<any>(async () => (cible.privacy ? [{ userId: CIBLE, privacy: cible.privacy }] : [])),
    },
    userPreference: { findMany: jest.fn<any>(async () => []) },
    profileAddress: { findMany: async () => cible.adresses ?? [] },
    trackingLink: { findMany: async () => [] },
    userCommunityPreferences: { findMany: async () => [] },
    community: {
      findMany: async () => (cible.communautes
        ? [{ id: 'c1', identifier: 'mshy_c1', name: 'Club', avatar: null, deletedAt: null, _count: { members: 12 } }]
        : []),
    },
    user: withBlockRawRead({
      findMany: jest.fn<any>(async (args: any) =>
        (args?.where?.blockedUserIds ? [] : args?.where?.id?.in ?? []).map((id: string) => ({
          id,
          role: 'USER',
          birthDate: id === CIBLE ? cible.birthDate ?? null : null,
          isActive: true,
          deletedAt: null,
          deactivatedAt: id === CIBLE ? cible.deactivatedAt ?? null : null,
        })),
      ),
      findFirst: jest.fn<any>(async (args?: any) =>
        args?.where?.blockedUserIds || args?.where?.OR
          ? null
          : {
              id: CIBLE,
              username: 'cible',
              role: 'USER',
              isOnline: true,
              lastActiveAt: new Date(),
              deactivatedAt: cible.deactivatedAt ?? null,
              createdAt: new Date('2025-01-01T00:00:00Z'),
              registrationCountry: 'FR',
              timezone: 'Europe/Paris',
              profileAccentColor: '#FF2E63',
              voiceModel: null,
            },
      ),
      findUnique: jest.fn<any>(async () => ({ blockedUserIds: cible.lecteurBloqueCible ? [CIBLE] : [], createdAt: new Date('2025-01-01') })),
    }),
    userRelation: { findUnique: jest.fn<any>(async () => row), findMany: jest.fn<any>(async () => (row ? [row] : [])) },
    friendRequest: { findFirst: jest.fn<any>(async () => null), findMany: jest.fn<any>(async () => []), count: jest.fn<any>(async () => 0) },
    communityMember: { findMany: jest.fn<any>(async () => (cible.communautes ? [{ communityId: 'c1' }] : [])) },
    message: { count: jest.fn<any>(async () => 0), groupBy: jest.fn<any>(async () => []) },
    participant: { findMany: jest.fn<any>(async () => []), count: jest.fn<any>(async () => 0) },
    post: { count: jest.fn<any>(async () => 0) },
  };
}

async function monter(viewerId: string | null, row: ReturnType<typeof lien> | null, cible: Cible = {}): Promise<FastifyInstance> {
  clearPrivacyPreferencesCache();
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  app.decorate('prisma', prismaDouble(row, cible) as never);
  (app as unknown as { redis?: unknown }).redis = undefined;
  app.addHook('onRequest', async (req: any) => {
    req.authContext = viewerId
      ? { isAuthenticated: true, type: 'user', userId: viewerId, registeredUser: { id: viewerId, role: 'USER' } }
      : { isAuthenticated: false, isAnonymous: true, type: 'anonymous', userId: 'anonymous' };
  });
  await app.register(directoryPersonRoutes, { prefix: '/api/v1/directory' });
  await app.ready();
  return app;
}

const lire = (app: FastifyInstance, qs: string) =>
  app.inject({ method: 'GET', url: `/api/v1/directory/people/${CIBLE}${qs}` });

type Charge = Record<string, any>;

describe('?expand=circle — ce que le cercle du lecteur ouvre', () => {
  it('un lecteur AMI reçoit la relation, la présence ouverte et la détaillée fermée par Proche', async () => {
    const app = await monter(LECTEUR, lien('FRIEND', 'FRIEND'));
    const data = (await lire(app, '?expand=circle')).json().data as Charge;
    expect(data.circle.level).toBe('FRIEND');
    expect(data.circle.grantedByViewer).toBe('FRIEND');
    expect(data.circle.missing).toEqual({ level: 'CLOSE', byViewer: true, byTarget: true });
    expect(data.circle.capabilities.presence.state).toBe('open');
    expect(data.circle.capabilities.presenceDetailed).toMatchObject({ state: 'locked', circle: 'CLOSE' });
    await app.close();
  });

  it('un état fermé ne porte QUE state, circle, consentRequired — jamais la valeur ni un champ voisin', async () => {
    const app = await monter(LECTEUR, lien('FRIEND', 'FRIEND'));
    const data = (await lire(app, '?expand=circle')).json().data as Charge;
    for (const state of Object.values<Charge>(data.circle.capabilities)) {
      expect(Object.keys(state).sort()).toEqual(['circle', 'consentRequired', 'state']);
    }
    await app.close();
  });

  it('sans l expansion, la charge ne porte pas `circle` (ancien client inchangé)', async () => {
    const app = await monter(LECTEUR, lien('FRIEND', 'FRIEND'));
    const data = (await lire(app, '')).json().data as Charge;
    expect('circle' in data).toBe(false);
    await app.close();
  });

  it('un lecteur anonyme est refusé comme avant', async () => {
    const app = await monter(null, null);
    expect((await lire(app, '?expand=circle')).statusCode).toBeGreaterThanOrEqual(400);
    await app.close();
  });
});

describe('fuseau et pays d inscription servis selon le cercle', () => {
  it('Connaissance : ni pays ni fuseau', async () => {
    const app = await monter(LECTEUR, lien('ACQUAINTANCE', 'ACQUAINTANCE'));
    const data = (await lire(app, '')).json().data as Charge;
    expect(data.registrationCountry ?? null).toBeNull();
    expect(data.timezone ?? null).toBeNull();
    await app.close();
  });

  it('Ami : le pays, pas le fuseau', async () => {
    const app = await monter(LECTEUR, lien('FRIEND', 'FRIEND'));
    const data = (await lire(app, '')).json().data as Charge;
    expect(data.registrationCountry).toBe('FR');
    expect(data.timezone ?? null).toBeNull();
    await app.close();
  });

  it('Proche : le pays ET le fuseau', async () => {
    const app = await monter(LECTEUR, lien('CLOSE', 'CLOSE'));
    const data = (await lire(app, '')).json().data as Charge;
    expect(data.registrationCountry).toBe('FR');
    expect(data.timezone).toBe('Europe/Paris');
    await app.close();
  });

  it('une demande d un seul côté Proche reste au niveau Ami : pas de fuseau', async () => {
    const app = await monter(LECTEUR, lien('CLOSE', 'FRIEND'));
    const data = (await lire(app, '')).json().data as Charge;
    expect(data.timezone ?? null).toBeNull();
    await app.close();
  });

  it('`fields=` ne lève pas la garde : demander le fuseau à un Ami ne le sert pas', async () => {
    const app = await monter(LECTEUR, lien('FRIEND', 'FRIEND'));
    const data = (await lire(app, '?fields=timezone')).json().data as Charge;
    expect(data.timezone ?? null).toBeNull();
    await app.close();
  });

  it('le propriétaire lit les siens', async () => {
    const app = await monter(CIBLE, null);
    const data = (await lire(app, '')).json().data as Charge;
    expect(data.registrationCountry).toBe('FR');
    expect(data.timezone).toBe('Europe/Paris');
    await app.close();
  });
});

describe('?as=<cercle> — l\'aperçu est FIDÈLE à ce que reçoit le cercle (loi 4, communautés)', () => {
  const adresse = (id: string, circle: string, position: number) => ({
    id, userId: CIBLE, title: `Lien ${id}`, url: `https://${id}.example.org/`, glyph: 'site', circle, position, isShown: true, trackingToken: null,
  });

  it('un propriétaire qui a une adresse Proche voit, comme Connaissance, la rangée verrouillée [CLOSE × 1] — sans rien de l\'adresse', async () => {
    const app = await monter(CIBLE, null, { adresses: [adresse('pub', 'PUBLIC', 0), adresse('proche', 'CLOSE', 1)] });
    const res = await lire(app, '?as=ACQUAINTANCE');
    const data = res.json().data as Charge;
    expect(data.addresses.map((a: Charge) => a.id)).toEqual(['pub']);
    expect(data.lockedAddresses).toEqual([{ circle: 'CLOSE', count: 1 }]);
    expect(res.body).not.toContain('proche.example.org');
    await app.close();
  });

  it('comme Proche, rien n\'est verrouillé : la rangée est absente', async () => {
    const app = await monter(CIBLE, null, { adresses: [adresse('pub', 'PUBLIC', 0), adresse('proche', 'CLOSE', 1)] });
    const data = (await lire(app, '?as=CLOSE')).json().data as Charge;
    expect(data.addresses.map((a: Charge) => a.id)).toEqual(['pub', 'proche']);
    expect('lockedAddresses' in data).toBe(false);
    await app.close();
  });

  it('ses communautés ouvertes se lisent comme par un lecteur qui n\'en est pas membre', async () => {
    const app = await monter(CIBLE, null, { communautes: true });
    const data = (await lire(app, '?as=FRIEND')).json().data as Charge;
    expect(data.openCommunities).toEqual([expect.objectContaining({ id: 'c1', isMember: false })]);
    await app.close();
  });
});

describe('?as=<cercle> — « Voir comme », réservé au propriétaire', () => {
  it('le propriétaire voit sa fiche comme un AMI : pays oui, fuseau non, présence détaillée fermée', async () => {
    const app = await monter(CIBLE, null);
    const data = (await lire(app, '?as=FRIEND&expand=circle,presence')).json().data as Charge;
    expect(data.registrationCountry).toBe('FR');
    expect(data.timezone ?? null).toBeNull();
    expect(data.circle.level).toBe('FRIEND');
    expect(data.circle.capabilities.presenceDetailed.state).toBe('locked');
    expect(data.lastActiveAt ?? null).toBeNull();
    await app.close();
  });

  it('le propriétaire voit sa fiche comme une CONNAISSANCE : ni pays ni fuseau ni présence', async () => {
    const app = await monter(CIBLE, null);
    const data = (await lire(app, '?as=ACQUAINTANCE&expand=circle,presence')).json().data as Charge;
    expect(data.registrationCountry ?? null).toBeNull();
    expect(data.timezone ?? null).toBeNull();
    expect(data.isOnline ?? null).toBeNull();
    await app.close();
  });

  it('comme un PROCHE : tout ce que Proche ouvre', async () => {
    const app = await monter(CIBLE, null);
    const data = (await lire(app, '?as=CLOSE&expand=circle')).json().data as Charge;
    expect(data.timezone).toBe('Europe/Paris');
    expect(data.circle.capabilities.presenceDetailed.state).toBe('open');
    await app.close();
  });

  it('« Voir comme » ne sert jamais les compteurs intimes, même au propriétaire', async () => {
    const app = await monter(CIBLE, null);
    const stats = (await lire(app, '?as=FRIEND&expand=stats')).json().data.stats as Charge;
    expect('totalMessages' in stats).toBe(false);
    await app.close();
  });

  it('un autre lecteur qui passe `as` est refusé (403), sans rien servir', async () => {
    const app = await monter(LECTEUR, lien('BLOOD', 'BLOOD'));
    const res = await lire(app, '?as=BLOOD');
    expect(res.statusCode).toBe(403);
    expect(JSON.stringify(res.json())).not.toContain('Europe/Paris');
    await app.close();
  });

  it('un cercle inconnu est refusé (400)', async () => {
    const app = await monter(CIBLE, null);
    expect((await lire(app, '?as=TOUT')).statusCode).toBe(400);
    await app.close();
  });
});

describe('la couleur d’accent de la vitrine (cercle Public, #19201)', () => {
  it('une CONNAISSANCE la reçoit', async () => {
    const app = await monter(LECTEUR, lien('ACQUAINTANCE', 'ACQUAINTANCE'));
    expect(((await lire(app, '')).json().data as Charge).profileAccentColor).toBe('#FF2E63');
    await app.close();
  });

  it('« Voir comme » la montre au propriétaire, comme tout lecteur la recevrait', async () => {
    const app = await monter(CIBLE, null);
    expect(((await lire(app, '?as=PUBLIC')).json().data as Charge).profileAccentColor).toBe('#FF2E63');
    expect(((await lire(app, '?as=FRIEND')).json().data as Charge).profileAccentColor).toBe('#FF2E63');
    await app.close();
  });
});

describe('pays et fuseau suivent la présence SERVIE — préférences et désactivation de la cible (#18861, audit)', () => {
  it('Proche, la cible a caché sa présence : ni fuseau ni pays, à côté d une présence masquée', async () => {
    const app = await monter(LECTEUR, lien('CLOSE', 'CLOSE'), { privacy: { showOnlineStatus: false, showLastSeen: false } });
    const data = (await lire(app, '?expand=presence')).json().data as Charge;
    expect(data.isOnline ?? null).toBeNull();
    expect('timezone' in data).toBe(false);
    expect('registrationCountry' in data).toBe(false);
    await app.close();
  });

  it('Proche, la cible a caché sa dernière vue seulement : le pays part, l heure locale non', async () => {
    const app = await monter(LECTEUR, lien('CLOSE', 'CLOSE'), { privacy: { showLastSeen: false } });
    const data = (await lire(app, '')).json().data as Charge;
    expect(data.registrationCountry).toBe('FR');
    expect('timezone' in data).toBe(false);
    await app.close();
  });

  it('Proche, compte désactivé : ni fuseau ni pays', async () => {
    const app = await monter(LECTEUR, lien('CLOSE', 'CLOSE'), { deactivatedAt: new Date('2026-11-01T00:00:00Z') });
    const data = (await lire(app, '')).json().data as Charge;
    expect('timezone' in data).toBe(false);
    expect('registrationCountry' in data).toBe(false);
    await app.close();
  });

  it('Proche, rien de caché : pays et fuseau partent (témoin de non-régression)', async () => {
    const app = await monter(LECTEUR, lien('CLOSE', 'CLOSE'), { privacy: { showOnlineStatus: true, showLastSeen: true } });
    const data = (await lire(app, '')).json().data as Charge;
    expect(data.registrationCountry).toBe('FR');
    expect(data.timezone).toBe('Europe/Paris');
    await app.close();
  });
});

const MINEURE = new Date(Date.now() - 15 * 365 * 24 * 3600 * 1000);

describe('« Voir comme » rend ce qu un VRAI lecteur du cercle reçoit — préférences, âge et rôle du propriétaire (#18861, audit)', () => {
  it('dernière vue cachée, vu comme Proche : ni heure locale ni dernière vue', async () => {
    const app = await monter(CIBLE, null, { privacy: { showLastSeen: false } });
    const data = (await lire(app, '?as=CLOSE&expand=presence,circle')).json().data as Charge;
    expect('timezone' in data).toBe(false);
    expect(data.lastActiveAt ?? null).toBeNull();
    expect(data.registrationCountry).toBe('FR');
    await app.close();
  });

  it('présence cachée, vu comme Proche : ni « en ligne » ni pays', async () => {
    const app = await monter(CIBLE, null, { privacy: { showOnlineStatus: false } });
    const data = (await lire(app, '?as=CLOSE&expand=presence,circle')).json().data as Charge;
    expect(data.isOnline ?? null).toBeNull();
    expect('registrationCountry' in data).toBe(false);
    expect('timezone' in data).toBe(false);
    await app.close();
  });

  it('propriétaire mineur déclaré, vu comme Connaissance : l appel se ferme comme pour un vrai lecteur', async () => {
    const app = await monter(CIBLE, null, { birthDate: MINEURE });
    const data = (await lire(app, '?as=ACQUAINTANCE&expand=circle')).json().data as Charge;
    expect(data.circle.capabilities.ring.state).toBe('locked');
    expect(data.circle.capabilities.messageRequest.state).toBe('open');
    await app.close();
  });

  it('sans préférence, vu comme Proche : pays, fuseau, en ligne et dernière vue (non-régression)', async () => {
    const app = await monter(CIBLE, null);
    const data = (await lire(app, '?as=CLOSE&expand=presence,circle')).json().data as Charge;
    expect(data.registrationCountry).toBe('FR');
    expect(data.timezone).toBe('Europe/Paris');
    expect(data.isOnline).toBe(true);
    expect(data.lastActiveAt).toEqual(expect.any(String));
    await app.close();
  });
});

describe('?expand=circle vers une cible bloquée ou désactivée : aucun accord, tout fermé (#18861, audit)', () => {
  const sansAccord = (circle: Charge) => {
    expect('grantedByViewer' in circle).toBe(false);
    expect('grantedByTarget' in circle).toBe(false);
    expect('missing' in circle).toBe(false);
    const etats = Object.entries(circle.capabilities as Record<string, Charge>).map(([cle, etat]) => [cle, etat.state]);
    expect(etats.length).toBeGreaterThan(10);
    expect(etats).toEqual(etats.map(([cle]) => [cle, 'locked']));
  };

  it('le lecteur a bloqué la cible : ni les accords ni ce qui manque, rien d ouvert', async () => {
    const app = await monter(LECTEUR, lien('CLOSE', 'FRIEND'), { lecteurBloqueCible: true });
    const data = (await lire(app, '?expand=circle')).json().data as Charge;
    sansAccord(data.circle);
    await app.close();
  });

  it('la cible est désactivée : ni les accords ni ce qui manque, rien d ouvert', async () => {
    const app = await monter(LECTEUR, lien('BLOOD', 'BLOOD'), { deactivatedAt: new Date('2026-11-01T00:00:00Z') });
    const data = (await lire(app, '?expand=circle')).json().data as Charge;
    sansAccord(data.circle);
    await app.close();
  });
});
