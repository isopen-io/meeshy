/**
 * @jest-environment node
 *
 * L'IMAGE QUE LA PAGE D'APERÇU ANNONCE (#21169) — `GET /posts/:postId/og.png`.
 *
 * La passerelle compose l'image au premier robot, la garde dans le stockage des
 * médias sous une clé qui nomme ce qu'elle montre, et la ressert ensuite. Même
 * loi que la page, relue à chaque requête : un contenu inconnu, privé, supprimé
 * ou mal nommé rend le MÊME 404. Les témoins passent par `app.inject` et
 * décodent le PNG servi.
 */

import { describe, it, expect, jest } from '@jest/globals';
import Fastify, { type FastifyInstance } from 'fastify';
import rateLimit from '@fastify/rate-limit';
import sharp from 'sharp';
import { Readable } from 'node:stream';

import { registerLinkUnfurlRoute } from '../../../../routes/links/unfurl';
import { composeOgImage } from '../../../../services/linkUnfurl/ogImage/compose';
import { createOgImageCache, type OgImageComposer } from '../../../../services/linkUnfurl/ogImage/cache';
import type { OgCard } from '../../../../services/linkUnfurl/ogImage/faces';
import type { MediaObjectStore } from '../../../../services/storage/objects/MediaObjectStore';

jest.setTimeout(30_000);

const ORIGIN = 'https://staging.meeshy.me';
const POST_ID = '66f0c0ffee0000000000c0de';
const ORIGINAL_ID = '66f0c0ffee0000000000beef';

const media = (o: Record<string, unknown> = {}) => ({
  mimeType: 'image/jpeg',
  fileSize: 4_200_000,
  fileUrl: '2026/11/66f0c0ffee0000000000aaaa/plage.jpg',
  thumbnailUrl: '2026/11/66f0c0ffee0000000000aaaa/plage_thumb.jpg',
  width: 3024,
  height: 4032,
  duration: null,
  imageVariants: [
    { width: 640, height: 853, url: '2026/11/66f0c0ffee0000000000aaaa/plage_640w.webp', size: 40_000, format: 'webp' },
    { width: 1080, height: 1440, url: '2026/11/66f0c0ffee0000000000aaaa/plage_1080w.webp', size: 120_000, format: 'webp' },
    { width: 2048, height: 2731, url: '2026/11/66f0c0ffee0000000000aaaa/plage_2048w.webp', size: 420_000, format: 'webp' }
  ],
  renditions: null,
  videoCodec: null,
  ...o
});

const auteur = {
  username: 'amani',
  displayName: 'Amani Diallo',
  avatar: null,
  isActive: true,
  deletedAt: null,
  deactivatedAt: null
};

const contenu = (o: Record<string, unknown> = {}) => ({
  id: POST_ID,
  type: 'POST',
  visibility: 'PUBLIC',
  deletedAt: null,
  expiresAt: null,
  content: 'Coucher de soleil sur la Petite Côte.',
  originalLanguage: 'fr',
  translations: { en: { text: 'Coucher de soleil sur la Petite Côte.', translationModel: 'nllb' } },
  moodEmoji: null,
  repostOfId: null,
  repostOf: null,
  author: auteur,
  media: [],
  viewCount: 1234,
  bookmarkCount: 56,
  createdAt: new Date('2026-11-30T08:00:00Z'),
  ...o
});

type Ligne = ReturnType<typeof contenu> | null;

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

const PNG_FACTICE: OgImageComposer = async () => sharp({ create: { width: 4, height: 4, channels: 3, background: '#000' } }).png().toBuffer();

const monter = async (params: { readonly ligne?: Ligne; readonly compose?: OgImageComposer; readonly store?: MediaObjectStore | null } = {}) => {
  const ligne = params.ligne === undefined ? contenu() : params.ligne;
  const compose = jest.fn<OgImageComposer>(params.compose ?? PNG_FACTICE);
  const postFindFirst = jest.fn(async (args: { where: { id?: string } }) => (ligne && args.where.id === ligne.id ? ligne : null));
  const prisma = { post: { findFirst: postFindFirst } };
  const store = params.store === undefined ? memoire().store : params.store;
  const app: FastifyInstance = Fastify({ logger: false });
  await app.register(rateLimit, { global: false, skipOnError: true });
  registerLinkUnfurlRoute(app, { prisma: prisma as never, origin: ORIGIN, ogImages: () => createOgImageCache({ store: () => store, compose }) });
  await app.ready();
  return { app, compose, postFindFirst };
};

const demander = async (app: FastifyInstance, url: string, headers: Record<string, string> = {}) => app.inject({ method: 'GET', url, headers });

const carteComposee = (compose: jest.Mock<OgImageComposer>): OgCard => compose.mock.calls[0]?.[0] as OgCard;

describe('Un contenu servable rend son image composée', () => {
  it('un PNG 1200 × 630, rendu par la vraie composition', async () => {
    const { app } = await monter({ compose: (card, format) => composeOgImage({ card, format, loadImage: async () => null }) });
    const reponse = await demander(app, `/posts/${POST_ID}/og.png?l=fr`);
    await app.close();
    expect(reponse.statusCode).toBe(200);
    expect(reponse.headers['content-type']).toBe('image/png');
    expect(await sharp(reponse.rawPayload).metadata()).toMatchObject({ format: 'png', width: 1200, height: 630 });
  });

  it('f=square rend le carré 1200 × 1200', async () => {
    const { app } = await monter({ compose: (card, format) => composeOgImage({ card, format, loadImage: async () => null }) });
    const reponse = await demander(app, `/posts/${POST_ID}/og.png?f=square`);
    await app.close();
    expect(await sharp(reponse.rawPayload).metadata()).toMatchObject({ width: 1200, height: 1200 });
  });

  it('la carte ne porte que la graine, l’auteur (nom, avatar, humeur, décoration), le type et la face : aucun compteur, aucune date (#22628)', async () => {
    const { app, compose } = await monter();
    await demander(app, `/posts/${POST_ID}/og.png?l=fr`);
    await app.close();
    const card = carteComposee(compose);
    expect(Object.keys(card).sort()).toEqual(['authorAvatar', 'authorMood', 'authorName', 'authorRing', 'face', 'kindLabel', 'seedId']);
    expect(card).toEqual({
      seedId: POST_ID,
      authorName: 'Amani Diallo',
      authorAvatar: null,
      authorMood: null,
      authorRing: null,
      kindLabel: 'Publication',
      face: { kind: 'text', text: 'Coucher de soleil sur la Petite Côte.' }
    });
    expect(JSON.stringify(card)).not.toMatch(/1234|56|2026/);
  });

  it('l’habillage descend la langue que la page a posée dans l’adresse, le texte reste l’original', async () => {
    const { app, compose } = await monter();
    await demander(app, `/posts/${POST_ID}/og.png?l=en`);
    await app.close();
    expect(carteComposee(compose)).toMatchObject({ kindLabel: 'Post', face: { kind: 'text', text: 'Coucher de soleil sur la Petite Côte.' } });
  });

  it('une photo se compose depuis la plus grande variante du cadre, désignée par sa CLÉ de stockage', async () => {
    const { app, compose } = await monter({ ligne: contenu({ media: [media(), media()] }) });
    await demander(app, `/posts/${POST_ID}/og.png?l=fr`);
    await app.close();
    expect(carteComposee(compose).face).toEqual({
      kind: 'image',
      image: { key: '2026/11/66f0c0ffee0000000000aaaa/plage_1080w.webp', width: 1080, height: 1440 },
      count: 2
    });
  });

  it('une adresse tierce n’a pas de clé : la photo d’un CDN extérieur n’est jamais allée chercher', async () => {
    const tiers = media({ imageVariants: null, thumbnailUrl: null, fileUrl: 'https://cdn.exemple.org/plage.jpg' });
    const { app, compose } = await monter({ ligne: contenu({ media: [tiers] }) });
    await demander(app, `/posts/${POST_ID}/og.png?l=fr`);
    await app.close();
    expect(carteComposee(compose).face).toEqual({ kind: 'text', text: 'Coucher de soleil sur la Petite Côte.' });
  });

  it('une vidéo se compose sur sa vignette, avec sa durée', async () => {
    const video = media({ mimeType: 'video/mp4', fileUrl: '2026/11/66f0c0ffee0000000000aaaa/danse.mp4', thumbnailUrl: '2026/11/66f0c0ffee0000000000aaaa/danse_thumb.jpg', duration: 42_000, imageVariants: null });
    const { app, compose } = await monter({ ligne: contenu({ type: 'REEL', media: [video] }) });
    await demander(app, `/posts/${POST_ID}/og.png?l=fr`);
    await app.close();
    expect(carteComposee(compose)).toMatchObject({ kindLabel: 'Réel', face: { kind: 'video', poster: { key: '2026/11/66f0c0ffee0000000000aaaa/danse_thumb.jpg' }, durationMs: 42_000 } });
  });

  it('un son se compose sur la graine, avec sa durée, sans montrer son fichier', async () => {
    const vocal = media({ mimeType: 'audio/mp4', fileUrl: '2026/11/66f0c0ffee0000000000aaaa/voix.m4a', thumbnailUrl: null, imageVariants: null, duration: 65_000 });
    const { app, compose } = await monter({ ligne: contenu({ content: null, media: [vocal] }) });
    await demander(app, `/posts/${POST_ID}/og.png?l=fr`);
    await app.close();
    expect(carteComposee(compose).face).toEqual({ kind: 'audio', durationMs: 65_000 });
  });

  it('une republication nue tire la graine de l’ORIGINAL', async () => {
    const original = { visibility: 'PUBLIC', deletedAt: null, expiresAt: null, content: 'Le texte de l’original.', originalLanguage: 'fr', translations: null, media: [], author: { isActive: true, deletedAt: null, deactivatedAt: null } };
    const { app, compose } = await monter({ ligne: contenu({ content: null, repostOfId: ORIGINAL_ID, repostOf: original }) });
    await demander(app, `/posts/${POST_ID}/og.png?l=fr`);
    await app.close();
    expect(carteComposee(compose)).toMatchObject({ seedId: ORIGINAL_ID, face: { kind: 'text', text: 'Le texte de l’original.' } });
  });
});

describe('Ce qu’un visiteur sans compte ne peut pas lire rend le MÊME 404', () => {
  const lireRefus = async (ligne: Ligne, id: string = POST_ID) => {
    const { app, compose } = await monter({ ligne });
    const reponse = await demander(app, `/posts/${encodeURIComponent(id)}/og.png?l=fr`);
    await app.close();
    expect(compose).not.toHaveBeenCalled();
    return reponse;
  };

  it('inconnu, privé, supprimé, expiré, auteur parti ou identifiant malformé : même statut, même corps, aucune empreinte', async () => {
    const reponses = await Promise.all([
      lireRefus(null),
      lireRefus(contenu({ visibility: 'PRIVATE' })),
      lireRefus(contenu({ deletedAt: new Date('2026-11-01') })),
      lireRefus(contenu({ type: 'STORY', expiresAt: new Date('2020-01-01') })),
      lireRefus(contenu({ author: { ...auteur, isActive: false } })),
      lireRefus(contenu(), 'pas-un-id')
    ]);
    reponses.forEach((reponse) => {
      expect(reponse.statusCode).toBe(404);
      expect(reponse.body).toBe(reponses[0].body);
      expect(reponse.headers.etag).toBeUndefined();
      expect(reponse.headers['cache-control']).toBe(reponses[0].headers['cache-control']);
    });
  });
});

describe('L’image se garde, et se dit gardable une minute', () => {
  it('Cache-Control d’une minute et ETag qui nomme ce qu’elle montre ; If-None-Match rend 304 sans composer', async () => {
    const { app, compose } = await monter();
    const premiere = await demander(app, `/posts/${POST_ID}/og.png?l=fr`);
    expect(premiere.headers['cache-control']).toBe('public, max-age=60');
    expect(premiere.headers.etag).toMatch(/^"[0-9a-f]{16}-wide"$/);
    const revalidee = await demander(app, `/posts/${POST_ID}/og.png?l=fr`, { 'if-none-match': premiere.headers.etag as string });
    await app.close();
    expect(revalidee.statusCode).toBe(304);
    expect(compose).toHaveBeenCalledTimes(1);
  });

  it('composée une fois, puis relue du stockage — même par une autre passerelle', async () => {
    const partage = memoire();
    const a = await monter({ store: partage.store });
    await demander(a.app, `/posts/${POST_ID}/og.png?l=fr`);
    await a.app.close();
    const b = await monter({ store: partage.store });
    const reponse = await demander(b.app, `/posts/${POST_ID}/og.png?l=fr`);
    await b.app.close();
    expect(a.compose).toHaveBeenCalledTimes(1);
    expect(b.compose).not.toHaveBeenCalled();
    expect(reponse.statusCode).toBe(200);
    expect([...partage.objets.keys()]).toEqual([expect.stringMatching(new RegExp(`^og-images/${POST_ID}/[0-9a-f]{16}-wide\\.png$`))]);
  });

  it('deux robots en même temps : une seule composition', async () => {
    const { app, compose } = await monter();
    const [a, b] = await Promise.all([demander(app, `/posts/${POST_ID}/og.png?l=fr`), demander(app, `/posts/${POST_ID}/og.png?l=fr`)]);
    await app.close();
    expect([a.statusCode, b.statusCode]).toEqual([200, 200]);
    expect(compose).toHaveBeenCalledTimes(1);
  });

  it('une édition change la clé : jamais une image périmée', async () => {
    const partage = memoire();
    const a = await monter({ store: partage.store });
    await demander(a.app, `/posts/${POST_ID}/og.png?l=fr`);
    await a.app.close();
    const b = await monter({ store: partage.store, ligne: contenu({ content: 'Un autre texte.' }) });
    await demander(b.app, `/posts/${POST_ID}/og.png?l=fr`);
    await b.app.close();
    expect(b.compose).toHaveBeenCalledTimes(1);
    expect(partage.objets.size).toBe(2);
  });

  it('un stockage qui tombe ne fait échouer aucune réponse', async () => {
    const enPanne: MediaObjectStore = {
      head: async () => null,
      read: async () => { throw new Error('seau muet'); },
      write: async () => { throw new Error('seau muet'); },
      remove: async () => undefined
    };
    const { app } = await monter({ store: enPanne });
    const reponse = await demander(app, `/posts/${POST_ID}/og.png?l=fr`);
    await app.close();
    expect(reponse.statusCode).toBe(200);
    expect(reponse.headers['content-type']).toBe('image/png');
  });

  it('une composition qui échoue renvoie vers l’image de marque, sans se garder', async () => {
    const { app } = await monter({ compose: async () => { throw new Error('pango'); } });
    const reponse = await demander(app, `/posts/${POST_ID}/og.png?l=fr`);
    await app.close();
    expect(reponse.statusCode).toBe(302);
    expect(reponse.headers.location).toBe(`${ORIGIN}/og/invitation-v1.png`);
    expect(reponse.headers['cache-control']).toBe('no-store');
    expect(reponse.headers.etag).toBeUndefined();
  });
});

describe('Une image déjà composée ne ressort jamais après le changement de loi', () => {
  const basculees: Array<[string, Record<string, unknown>]> = [
    ['privée', { visibility: 'PRIVATE' }],
    ['amis', { visibility: 'FRIENDS' }],
    ['supprimée', { deletedAt: new Date('2026-11-01') }],
    ['story expirée', { type: 'STORY', expiresAt: new Date('2020-01-01') }],
    ['auteur désactivé', { author: { ...auteur, deactivatedAt: new Date('2026-11-01') } }],
    ['auteur supprimé', { author: { ...auteur, deletedAt: new Date('2026-11-01') } }],
    ['republication d’un original réservé aux amis', { content: null, repostOfId: '66f0c0ffee0000000000bbbb', repostOf: { ...contenu({ id: '66f0c0ffee0000000000bbbb', visibility: 'FRIENDS' }) } }]
  ];
  it.each(basculees)('%s : 404 même avec l’ancien ETag, aucun octet du stockage relu', async (_nom, bascule) => {
    const partage = memoire();
    const a = await monter({ store: partage.store });
    const premiere = await demander(a.app, `/posts/${POST_ID}/og.png?l=fr`);
    await a.app.close();
    expect(premiere.statusCode).toBe(200);
    expect(partage.objets.size).toBe(1);
    const b = await monter({ store: partage.store, ligne: contenu(bascule) as Ligne });
    const apres = await demander(b.app, `/posts/${POST_ID}/og.png?l=fr`, { 'if-none-match': premiere.headers.etag as string });
    const apresCarre = await demander(b.app, `/posts/${POST_ID}/og.png?f=square`);
    await b.app.close();
    expect(apres.statusCode).toBe(404);
    expect(apres.headers.etag).toBeUndefined();
    expect(apresCarre.statusCode).toBe(404);
    expect(b.compose).not.toHaveBeenCalled();
  });
});
