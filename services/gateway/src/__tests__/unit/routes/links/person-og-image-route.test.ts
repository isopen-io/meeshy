/**
 * @jest-environment node
 *
 * L'IMAGE COMPOSÉE D'UNE PERSONNE (#19396, chantier #18857) — `GET /people/:username/og.png`.
 *
 * Même loi que la page `/people/:username/og` : drapeau `PERSON_UNFURL_NAMED_CARD` éteint ⇒
 * image de marque, sans lire `User` ; compte désactivé, supprimé, caché de la recherche ou
 * inconnu ⇒ le MÊME 404. Allumé, le niveau Public seulement, sous une empreinte (ETag) qui
 * change avec la vitrine.
 */

import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import Fastify, { type FastifyInstance } from 'fastify';
import rateLimit from '@fastify/rate-limit';
import sharp from 'sharp';
import { Readable } from 'node:stream';

import { registerLinkUnfurlRoute } from '../../../../routes/links/unfurl';
import { createKeyedPngCache } from '../../../../services/linkUnfurl/ogImage/cache';
import { composePersonOgImage } from '../../../../services/linkUnfurl/ogImage/composePerson';
import type { PersonOgCard } from '../../../../services/linkUnfurl/person';
import { clearPrivacyPreferencesCache } from '../../../../services/preferences/privacy-cache';
import type { MediaObjectStore } from '../../../../services/storage/objects/MediaObjectStore';

jest.setTimeout(30_000);

const ORIGIN = 'https://staging.meeshy.me';
const IMAGE_DE_MARQUE = `${ORIGIN}/og/invitation-v1.png`;

const fiche = (o: Record<string, unknown> = {}) => ({
  id: '66f0c0ffee0000000000aaaa',
  username: 'amani',
  displayName: 'Amani Diallo',
  avatar: null,
  banner: null,
  bio: 'Je traduis des poèmes wolof.',
  city: 'Dakar',
  cityCircle: 'PUBLIC',
  profileAccentColor: '#FF6B6B',
  systemLanguage: 'fr',
  regionalLanguage: 'wo',
  customDestinationLanguage: null,
  deviceLocale: 'pt-BR',
  isActive: true,
  deletedAt: null,
  deactivatedAt: null,
  email: 'amani@example.org',
  isOnline: true,
  ...o
});

type Ligne = ReturnType<typeof fiche> | null;

const memoire = () => {
  const objets = new Map<string, Buffer>();
  const store: MediaObjectStore = {
    head: async () => null,
    read: async (key) => (objets.has(key) ? Readable.from([objets.get(key) as Buffer]) : null),
    write: async (key, object) => {
      objets.set(key, object.body as Buffer);
    },
    remove: async (key) => {
      objets.delete(key);
    }
  };
  return { store, objets };
};

const monter = async (params: { readonly ligne?: Ligne; readonly nommee?: boolean; readonly hides?: boolean; readonly objets?: ReturnType<typeof memoire> } = {}) => {
  const ligne = params.ligne === undefined ? fiche() : params.ligne;
  const findFirst = jest.fn(async (args: { where: { username?: { equals: string } } }) =>
    ligne !== null && args.where.username?.equals.toLowerCase() === ligne.username.toLowerCase() ? ligne : null);
  const prefs = jest.fn(async (args: { where: { userId: { in: string[] } } }) =>
    args.where.userId.in.map((userId) => ({ userId, privacy: { hideProfileFromSearch: params.hides === true } })));
  const prisma = { user: { findFirst }, userPreferences: { findMany: prefs }, userPreference: { findMany: jest.fn(async () => []) } };
  const stockage = params.objets ?? memoire();
  const compose = jest.fn(async (card: PersonOgCard) => composePersonOgImage({ card, loadImage: async () => null }));
  const app: FastifyInstance = Fastify({ logger: false });
  await app.register(rateLimit, { global: false, skipOnError: true });
  registerLinkUnfurlRoute(app, {
    prisma: prisma as never,
    origin: ORIGIN,
    namedPersonCard: params.nommee ?? true,
    personOgImages: () => createKeyedPngCache<PersonOgCard>({ store: () => stockage.store, compose, keyOf: (card, version) => `og-images/people/${card.userId}/${version}.png` })
  });
  await app.ready();
  return { app, findFirst, compose, stockage };
};

const demander = (app: FastifyInstance, url: string, headers: Record<string, string> = {}) => app.inject({ method: 'GET', url, headers });

beforeEach(() => clearPrivacyPreferencesCache());

describe('Drapeau éteint : l’image de marque, sans lire User', () => {
  it('redirige vers l’image de marque et ne lit rien', async () => {
    const { app, findFirst, compose } = await monter({ nommee: false });
    const reponse = await demander(app, '/people/amani/og.png');
    await app.close();
    expect(reponse.statusCode).toBe(302);
    expect(reponse.headers.location).toBe(IMAGE_DE_MARQUE);
    expect(findFirst).not.toHaveBeenCalled();
    expect(compose).not.toHaveBeenCalled();
  });

  it('la même réponse pour un pseudo vivant et un pseudo inconnu', async () => {
    const vivant = await monter({ nommee: false });
    const inconnu = await monter({ nommee: false, ligne: null });
    const a = await demander(vivant.app, '/people/amani/og.png');
    const b = await demander(inconnu.app, '/people/personne/og.png');
    await vivant.app.close();
    await inconnu.app.close();
    expect([a.statusCode, a.headers.location]).toEqual([b.statusCode, b.headers.location]);
  });
});

describe('Drapeau allumé : l’image composée au niveau Public', () => {
  it('un PNG 1200 × 630 avec son ETag, en cache public', async () => {
    const { app } = await monter();
    const reponse = await demander(app, '/people/amani/og.png');
    await app.close();
    expect(reponse.statusCode).toBe(200);
    expect(reponse.headers['content-type']).toBe('image/png');
    expect(reponse.headers.etag).toMatch(/^"[0-9a-f]{16}"$/);
    expect(String(reponse.headers['cache-control'])).toContain('public');
    expect(await sharp(reponse.rawPayload).metadata()).toMatchObject({ format: 'png', width: 1200, height: 630 });
  });

  it('la carte composée ne porte que le niveau Public', async () => {
    const { app, compose } = await monter({ ligne: fiche({ cityCircle: 'FRIEND' }) });
    await demander(app, '/people/amani/og.png');
    await app.close();
    const card = compose.mock.calls[0]?.[0] as PersonOgCard;
    expect(card.city).toBeNull();
    expect(card.languages).toEqual(['fr', 'wo']);
    expect(JSON.stringify(card)).not.toMatch(/Dakar|example\.org|isOnline|pt-BR|"pt"/);
  });

  it('la lecture ne demande ni la locale appareil, ni la présence, ni le contact', async () => {
    const { app, findFirst } = await monter();
    await demander(app, '/people/amani/og.png');
    await app.close();
    const select = (findFirst.mock.calls[0]?.[0] as unknown as { select: Record<string, unknown> }).select;
    expect(Object.keys(select)).toEqual(expect.arrayContaining(['systemLanguage', 'regionalLanguage', 'customDestinationLanguage']));
    for (const cle of ['deviceLocale', 'isOnline', 'lastActiveAt', 'email', 'phoneNumber', 'timezone', 'registrationCountry']) expect(select).not.toHaveProperty(cle);
  });

  it('If-None-Match qui correspond ⇒ 304 sans composer', async () => {
    const { app, compose } = await monter();
    const premiere = await demander(app, '/people/amani/og.png');
    compose.mockClear();
    const seconde = await demander(app, '/people/amani/og.png', { 'if-none-match': String(premiere.headers.etag) });
    await app.close();
    expect(seconde.statusCode).toBe(304);
    expect(compose).not.toHaveBeenCalled();
  });

  it('une image composée est gardée : la seconde demande ne recompose pas', async () => {
    const { app, compose } = await monter();
    await demander(app, '/people/amani/og.png');
    await demander(app, '/people/amani/og.png');
    await app.close();
    expect(compose).toHaveBeenCalledTimes(1);
  });

  it('un changement de bio donne un nouvel ETag', async () => {
    const avant = await monter();
    const apres = await monter({ ligne: fiche({ bio: 'Une autre bio.' }) });
    const a = await demander(avant.app, '/people/amani/og.png');
    const b = await demander(apres.app, '/people/amani/og.png');
    await avant.app.close();
    await apres.app.close();
    expect(a.headers.etag).not.toBe(b.headers.etag);
  });

  it('?theme=dark a sa propre empreinte et son propre PNG', async () => {
    const { app, compose } = await monter();
    const claire = await demander(app, '/people/amani/og.png');
    const sombre = await demander(app, '/people/amani/og.png?theme=dark');
    await app.close();
    expect(claire.headers.etag).not.toBe(sombre.headers.etag);
    expect((compose.mock.calls[1]?.[0] as PersonOgCard).theme).toBe('dark');
  });

  it('une composition qui tombe redirige vers l’image de marque', async () => {
    const { app, compose } = await monter();
    compose.mockRejectedValueOnce(new Error('sharp down'));
    const reponse = await demander(app, '/people/amani/og.png');
    await app.close();
    expect(reponse.statusCode).toBe(302);
    expect(reponse.headers.location).toBe(IMAGE_DE_MARQUE);
    expect(reponse.headers.etag).toBeUndefined();
  });
});

describe('Ce qui ne se montre pas rend le MÊME 404 qu’un inconnu', () => {
  const refus = async (ligne: Ligne, options: { readonly hides?: boolean; readonly username?: string } = {}) => {
    clearPrivacyPreferencesCache();
    const { app, compose } = await monter({ ligne, hides: options.hides });
    const reponse = await demander(app, `/people/${encodeURIComponent(options.username ?? 'amani')}/og.png`);
    await app.close();
    expect(compose).not.toHaveBeenCalled();
    return reponse;
  };

  it('inconnu, désactivé, supprimé, inactif, caché de la recherche, pseudo mal formé', async () => {
    const inconnu = await refus(null);
    expect(inconnu.statusCode).toBe(404);
    const cas = [
      await refus(fiche({ isActive: false })),
      await refus(fiche({ deletedAt: new Date() })),
      await refus(fiche({ deactivatedAt: new Date() })),
      await refus(fiche(), { hides: true }),
      await refus(fiche(), { username: 'pas un pseudo !' })
    ];
    for (const reponse of cas) {
      expect(reponse.statusCode).toBe(404);
      expect(reponse.body).toBe(inconnu.body);
    }
  });
});

describe('La page annonce l’image composée quand la décision est prise', () => {
  const meta = (html: string, cle: string): string | undefined =>
    html.match(new RegExp(`<meta (?:property|name)="${cle}" content="([^"]*)"`))?.[1];

  it('og:image désigne og.png avec son empreinte, 1200 × 630', async () => {
    const { app } = await monter();
    const page = await demander(app, '/people/amani/og');
    const image = await demander(app, '/people/amani/og.png');
    await app.close();
    const url = meta(page.body, 'og:image') ?? '';
    expect(url).toContain('/api/v1/people/amani/og.png?v=');
    expect(url.split('v=')[1]).toBe(String(image.headers.etag).replace(/"/g, ''));
    expect(meta(page.body, 'og:image:width')).toBe('1200');
    expect(meta(page.body, 'og:image:height')).toBe('630');
    expect(meta(page.body, 'twitter:card')).toBe('summary_large_image');
  });

  it('un pseudo plus long que le nom affichable : l’image annoncée par la page se sert', async () => {
    const long = 'aissa_ndiaye-designer_sonore_dakar_2019_x';
    const { app } = await monter({ ligne: fiche({ username: long }) });
    const page = await demander(app, `/people/${long}/og`);
    const url = new URL(meta(page.body, 'og:image') ?? 'https://x.invalid/');
    const image = await demander(app, `${url.pathname.replace(/^\/api\/v1/, '')}${url.search}`);
    await app.close();
    expect(url.pathname).toBe(`/api/v1/people/${long}/og.png`);
    expect(image.statusCode).toBe(200);
  });

  it('drapeau éteint : la page garde l’image de marque', async () => {
    const { app } = await monter({ nommee: false });
    const page = await demander(app, '/people/amani/og');
    await app.close();
    expect(meta(page.body, 'og:image')).toBe(IMAGE_DE_MARQUE);
  });
});
