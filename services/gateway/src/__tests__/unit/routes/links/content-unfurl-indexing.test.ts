/**
 * @jest-environment node
 *
 * UN CONTENU PUBLIC S'INDEXE À SON ADRESSE, ET LÀ SEULEMENT (#22422, directive #21168).
 *
 * `GET /posts/:postId/og` est aussi la page que lisent les MOTEURS (routeur
 * `*-content-unfurl`). Quand la loi de lecture anonyme sert le contenu et que le
 * déploiement est indexable, la page le dit (`index, follow`), nomme son adresse
 * canonique, son auteur, ses deux images et porte ses données
 * structurées — jamais sa date (#22628, décision porteur du 2026-12-06). Tout le reste — contenu non servable, lien suivi `/l/<jeton>`,
 * invitation, déploiement non indexable — garde `noindex, nofollow`.
 *
 * Les témoins lisent la page RENDUE et ses EN-TÊTES (`app.inject`).
 */

import { describe, it, expect, jest } from '@jest/globals';
import Fastify, { type FastifyInstance } from 'fastify';
import rateLimit from '@fastify/rate-limit';

import { contentIndexingEnabled, registerLinkUnfurlRoute } from '../../../../routes/links/unfurl';
import { inlineJsonLd, renderLinkUnfurlPage, unfurlRobotsDirective, type LinkUnfurl } from '../../../../services/linkUnfurl/page';

const ORIGIN = 'https://meeshy.me';
const API = 'https://gate.meeshy.me';
const POST_ID = '66f0c0ffee0000000000c0de';
const TOKEN = 'Rl9xYz';
const INDEX = 'index, follow, max-image-preview:large';
const NOINDEX = 'noindex, nofollow';
const PUBLIE = new Date('2026-11-30T08:00:00.000Z');

const video = {
  mimeType: 'video/mp4',
  fileSize: 3_000_000,
  fileUrl: '2026/11/66f0c0ffee0000000000aaaa/danse.mp4',
  thumbnailUrl: '2026/11/66f0c0ffee0000000000aaaa/danse_thumb.jpg',
  width: 1080,
  height: 1920,
  duration: 42_000,
  imageVariants: null,
  renditions: null,
  videoCodec: 'h264',
};

const image = {
  mimeType: 'image/jpeg',
  fileSize: 4_200_000,
  fileUrl: '2026/11/66f0c0ffee0000000000aaaa/plage.jpg',
  thumbnailUrl: '2026/11/66f0c0ffee0000000000aaaa/plage_thumb.jpg',
  width: 3024,
  height: 4032,
  duration: null,
  imageVariants: null,
  renditions: null,
  videoCodec: null,
};

const contenu = (o: Record<string, unknown> = {}) => ({
  id: POST_ID,
  type: 'POST',
  visibility: 'PUBLIC',
  deletedAt: null,
  expiresAt: null,
  createdAt: PUBLIE,
  content: 'Coucher de soleil sur la Petite Côte.',
  originalLanguage: 'fr',
  translations: { en: { text: 'Coucher de soleil sur la Petite Côte.', translationModel: 'nllb' } },
  moodEmoji: null,
  repostOfId: null,
  repostOf: null,
  author: {
    username: 'amani',
    displayName: 'Amani Diallo',
    avatar: null,
    isActive: true,
    deletedAt: null,
    deactivatedAt: null,
    email: 'amani@example.org',
    phoneNumber: '+33600000000',
  },
  media: [image],
  viewCount: 1234,
  likeCount: 99,
  commentCount: 7,
  bookmarkCount: 56,
  ...o,
});

type Ligne = ReturnType<typeof contenu> | null;

const monter = async (params: { readonly ligne?: Ligne; readonly indexable?: boolean; readonly suivi?: Record<string, unknown> | null } = {}) => {
  const ligne = params.ligne === undefined ? contenu() : params.ligne;
  const suivi = params.suivi === undefined
    ? { token: TOKEN, targetType: 'POST', targetId: POST_ID, originalUrl: `${ORIGIN}/post/${POST_ID}`, isActive: true, expiresAt: null, createdBy: null, addressId: null }
    : params.suivi;
  const postFindFirst = jest.fn(async (args: { where: { id?: string } }) => (ligne && args.where.id === ligne.id ? ligne : null));
  const prisma = {
    post: { findFirst: postFindFirst },
    trackingLink: { findUnique: jest.fn(async () => suivi) },
    conversationShareLink: { findFirst: jest.fn(async () => null) },
  };
  const app: FastifyInstance = Fastify({ logger: false });
  await app.register(rateLimit, { global: false, skipOnError: true });
  registerLinkUnfurlRoute(app, {
    prisma: prisma as never,
    origin: ORIGIN,
    ...(params.indexable === undefined ? {} : { indexableContent: params.indexable }),
  });
  await app.ready();
  return { app, postFindFirst };
};

const lire = async (url: string, params: Parameters<typeof monter>[0] = {}, headers: Record<string, string> = {}) => {
  const { app, postFindFirst } = await monter(params);
  const reponse = await app.inject({ method: 'GET', url, headers });
  await app.close();
  return { reponse, html: reponse.body, postFindFirst };
};

const page = (params: Parameters<typeof monter>[0] = {}, headers: Record<string, string> = {}) =>
  lire(`/posts/${POST_ID}/og`, { indexable: true, ...params }, headers);

const meta = (html: string, cle: string): string | undefined =>
  html.match(new RegExp(`<meta (?:property|name)="${cle}" content="([^"]*)"`))?.[1];

const metas = (html: string, cle: string): readonly string[] =>
  [...html.matchAll(new RegExp(`<meta (?:property|name)="${cle}" content="([^"]*)"`, 'g'))].map((m) => m[1] as string);

const canonique = (html: string): string | undefined => html.match(/<link rel="canonical" href="([^"]*)">/)?.[1];

const blocsLd = (html: string): readonly string[] =>
  [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => m[1] as string);

const ld = (html: string): Record<string, any> => JSON.parse(blocsLd(html)[0] ?? 'null');

const desechappe = (valeur: string | undefined): string => (valeur ?? '').replace(/&amp;/g, '&');

describe('Un contenu public, à son adresse, sur un déploiement indexable', () => {
  it('dit aux moteurs de l’indexer, dans la balise ET dans l’en-tête, d’une même voix', async () => {
    const { reponse, html } = await page();
    expect(meta(html, 'robots')).toBe(INDEX);
    expect(reponse.headers['x-robots-tag']).toBe(INDEX);
    expect(html).not.toContain('noindex');
  });

  it('nomme son adresse canonique : celle de sa nature, celle d’og:url', async () => {
    const { html } = await page();
    expect(canonique(html)).toBe(`${ORIGIN}/post/${POST_ID}`);
    expect(canonique(html)).toBe(meta(html, 'og:url'));
    for (const [type, chemin] of [['REEL', 'reel'], ['STORY', 'story'], ['STATUS', 'mood']] as const) {
      const autre = await page({ ligne: contenu({ type }) });
      expect(canonique(autre.html)).toBe(`${ORIGIN}/${chemin}/${POST_ID}`);
    }
  });

  it('un article porte son auteur, jamais sa date ; aucun compte de marque n’est inventé (#22628)', async () => {
    const { html } = await page();
    expect(meta(html, 'og:type')).toBe('article');
    expect(meta(html, 'article:published_time')).toBeUndefined();
    expect(html).not.toContain('published_time');
    expect(html).not.toContain(PUBLIE.toISOString());
    expect(html).not.toContain('2026-11-30');
    expect(meta(html, 'article:author')).toBe(`${ORIGIN}/u/amani`);
    expect(meta(html, 'twitter:site')).toBeUndefined();
  });

  it('annonce l’image large PUIS la carrée, chacune avec ses dimensions, son type et son texte', async () => {
    const { html } = await page();
    const images = metas(html, 'og:image').map(desechappe);
    expect(images).toHaveLength(2);
    expect(images[0]).toMatch(new RegExp(`^${API}/api/v1/posts/${POST_ID}/og\\.png\\?l=fr&v=[0-9a-f]{16}$`));
    expect(images[1]).toBe(`${images[0]}&f=square`);
    expect(metas(html, 'og:image:width')).toEqual(['1200', '1200']);
    expect(metas(html, 'og:image:height')).toEqual(['630', '1200']);
    expect(metas(html, 'og:image:type')).toEqual(['image/png', 'image/png']);
    expect(metas(html, 'og:image:alt')).toEqual(['Amani Diallo', 'Amani Diallo']);
    const ordre = [...html.matchAll(/<meta property="(og:image(?::[a-z]+)?)"/g)].map((m) => m[1]);
    expect(ordre).toEqual([
      'og:image', 'og:image:type', 'og:image:width', 'og:image:height', 'og:image:alt',
      'og:image', 'og:image:type', 'og:image:width', 'og:image:height', 'og:image:alt',
    ]);
    expect(desechappe(meta(html, 'twitter:image'))).toBe(images[0]);
  });
});

describe('Les données structurées d’un contenu public', () => {
  it('un post est un SocialMediaPosting : titre, texte, auteur, images, adresse, langue, éditeur — sans date (#22628)', async () => {
    const { html } = await page();
    expect(blocsLd(html)).toHaveLength(1);
    const images = metas(html, 'og:image').map(desechappe);
    expect(ld(html)).toEqual({
      '@context': 'https://schema.org',
      '@type': 'SocialMediaPosting',
      headline: 'Publication de Amani Diallo',
      articleBody: 'Coucher de soleil sur la Petite Côte.',
      author: { '@type': 'Person', name: 'Amani Diallo', url: `${ORIGIN}/u/amani` },
      image: images,
      url: `${ORIGIN}/post/${POST_ID}`,
      mainEntityOfPage: { '@type': 'WebPage', '@id': `${ORIGIN}/post/${POST_ID}` },
      inLanguage: 'fr',
      publisher: {
        '@type': 'Organization',
        name: 'Meeshy',
        url: `${ORIGIN}/`,
        logo: { '@type': 'ImageObject', url: `${ORIGIN}/brand/logo.png` },
      },
    });
  });

  it.each([['STORY'], ['STATUS']] as const)('%s : un SocialMediaPosting aussi', async (type) => {
    const { html } = await page({ ligne: contenu({ type, moodEmoji: type === 'STATUS' ? '🌅' : null }) });
    expect(ld(html)['@type']).toBe('SocialMediaPosting');
    expect(ld(html).articleBody).toBe(meta(html, 'og:description'));
  });

  it('ne dit rien de plus que la carte : ni compteur, ni coordonnée, ni audience', async () => {
    const { html } = await page();
    expect(html).not.toMatch(/1234|"99"|interactionStatistic|commentCount|amani@example\.org|\+33600000000/);
    expect(html).not.toMatch(/viewCount|likeCount|bookmarkCount|shareCount|"56"|>56</);
    expect(Object.keys(ld(html)).sort()).toEqual([
      '@context', '@type', 'articleBody', 'author', 'headline', 'image', 'inLanguage', 'mainEntityOfPage', 'publisher', 'url',
    ]);
  });

  it('sert le texte que la carte sert, l’original, et dit sa langue', async () => {
    const { html } = await page({}, { 'accept-language': 'en' });
    expect(ld(html).articleBody).toBe('Coucher de soleil sur la Petite Côte.');
    expect(ld(html).articleBody).toBe(meta(html, 'og:description'));
    expect(ld(html).inLanguage).toBe('fr');
  });

  it('un média sans texte : la description de la carte, jamais un corps inventé', async () => {
    const { html } = await page({ ligne: contenu({ content: null, translations: null }) });
    expect(ld(html).articleBody).toBeUndefined();
    expect(ld(html).description).toBe(meta(html, 'og:description'));
  });

  it.each([['POST', []], ['REEL', [video]], ['STORY', []], ['STATUS', []]] as const)('%s : ni datePublished, ni uploadDate, ni aucune date — même lisible (#22628)', async (type, media) => {
    const { html } = await page({ ligne: contenu({ type, media: media as never, moodEmoji: type === 'STATUS' ? '🌅' : null }) });
    expect(ld(html).datePublished).toBeUndefined();
    expect(ld(html).uploadDate).toBeUndefined();
    expect(ld(html).dateCreated).toBeUndefined();
    expect(ld(html).dateModified).toBeUndefined();
    expect(meta(html, 'article:published_time')).toBeUndefined();
    expect(html).not.toContain(PUBLIE.toISOString());
  });

  it('un réel est un VideoObject : vignette, durée, et le fichier que og:video annonce déjà — sans uploadDate (#22628)', async () => {
    const { html } = await page({ ligne: contenu({ type: 'REEL', media: [video] }) });
    const images = metas(html, 'og:image').map(desechappe);
    expect(meta(html, 'og:type')).toBe('video.other');
    expect(meta(html, 'article:published_time')).toBeUndefined();
    expect(ld(html)).toEqual({
      '@context': 'https://schema.org',
      '@type': 'VideoObject',
      name: 'Réel de Amani Diallo',
      description: 'Coucher de soleil sur la Petite Côte.',
      thumbnailUrl: images,
      duration: 'PT42S',
      contentUrl: meta(html, 'og:video'),
      author: { '@type': 'Person', name: 'Amani Diallo', url: `${ORIGIN}/u/amani` },
      url: `${ORIGIN}/reel/${POST_ID}`,
      mainEntityOfPage: { '@type': 'WebPage', '@id': `${ORIGIN}/reel/${POST_ID}` },
      inLanguage: 'fr',
      publisher: {
        '@type': 'Organization',
        name: 'Meeshy',
        url: `${ORIGIN}/`,
        logo: { '@type': 'ImageObject', url: `${ORIGIN}/brand/logo.png` },
      },
    });
    expect(ld(html).contentUrl).toMatch(/^https:\/\/gate\.meeshy\.me\//);
  });

  it('une vidéo qu’un robot ne sait pas jouer n’annonce aucun fichier, ni en og:video ni en contentUrl', async () => {
    const { html } = await page({ ligne: contenu({ type: 'REEL', media: [{ ...video, videoCodec: 'hevc' }] }) });
    expect(meta(html, 'og:video')).toBeUndefined();
    expect(ld(html)['@type']).toBe('VideoObject');
    expect(ld(html).contentUrl).toBeUndefined();
    expect(html).not.toContain('danse.mp4');
  });

  it('un texte hostile ne referme pas le bloc et n’ouvre aucune balise', async () => {
    const hostile = '</script><script>alert(1)</script><!-- & \u2028 fin';
    const { html } = await page({ ligne: contenu({ content: hostile, translations: null, author: { ...contenu().author, displayName: '</script><b>x' } }) });
    expect(blocsLd(html)).toHaveLength(1);
    expect(html.match(/<script/g)).toHaveLength(1);
    expect(html.match(/<\/script>/g)).toHaveLength(1);
    expect(blocsLd(html)[0]).not.toMatch(/[<>&\u2028\u2029]/);
    expect(html).not.toContain('<!--');
    expect(ld(html).articleBody).toBe('</script><script>alert(1)</script><!-- & fin');
    expect(ld(html).author.name).toBe('</script><b>x');
  });
});

describe('inlineJsonLd — un JSON qui ne peut pas sortir de sa balise', () => {
  it('échappe <, >, & et les séparateurs de ligne, et se relit à l’identique', () => {
    const valeur = { a: '</script><!--', b: 'x & y', c: 'l\u2028p\u2029' };
    const texte = inlineJsonLd(valeur);
    expect(texte).not.toMatch(/[<>&\u2028\u2029]/);
    expect(JSON.parse(texte)).toEqual(valeur);
  });
});

describe('Fail-closed : sans décision explicite, rien ne s’indexe', () => {
  const carte: LinkUnfurl = {
    lang: 'fr', dir: 'ltr', locale: 'fr_FR', title: 't', description: 'd', url: `${ORIGIN}/post/x`, openUrl: `${ORIGIN}/post/x?open=1`,
    imageUrl: `${ORIGIN}/og/invitation-v1.png`, imageAlt: 'a', linkLabel: 'l',
  };

  it('une page dont le champ est absent porte noindex', () => {
    expect(unfurlRobotsDirective(carte)).toBe(NOINDEX);
    expect(renderLinkUnfurlPage(carte)).toContain(`<meta name="robots" content="${NOINDEX}">`);
    expect(unfurlRobotsDirective({ ...carte, indexable: false })).toBe(NOINDEX);
    expect(unfurlRobotsDirective({ ...carte, indexable: true })).toBe(INDEX);
  });

  it('un déploiement qui ne se déclare pas indexable garde noindex — et la carte entière', async () => {
    const { reponse, html } = await lire(`/posts/${POST_ID}/og`);
    expect(meta(html, 'robots')).toBe(NOINDEX);
    expect(reponse.headers['x-robots-tag']).toBe(NOINDEX);
    expect(meta(html, 'og:title')).toBe('Publication de Amani Diallo');
    expect(canonique(html)).toBe(`${ORIGIN}/post/${POST_ID}`);
  });

  it.each([
    ['réservé aux amis', contenu({ visibility: 'FRIENDS' })],
    ['expiré', contenu({ type: 'STORY', expiresAt: new Date('2020-01-01T00:00:00Z') })],
    ['d’un auteur désactivé', contenu({ author: { ...contenu().author, deactivatedAt: new Date('2026-01-01T00:00:00Z') } })],
    ['inconnu', null],
  ] as const)('un contenu %s : la page générique, noindex, sans canonique ni données structurées', async (_cas, ligne) => {
    const { reponse, html } = await page({ ligne: ligne as Ligne });
    expect(meta(html, 'robots')).toBe(NOINDEX);
    expect(reponse.headers['x-robots-tag']).toBe(NOINDEX);
    expect(canonique(html)).toBeUndefined();
    expect(blocsLd(html)).toEqual([]);
    expect(metas(html, 'og:image')).toHaveLength(1);
    expect(meta(html, 'article:published_time')).toBeUndefined();
    expect(html).not.toContain('Amani');
  });

  it('seul un déploiement public, en https et hors staging, est indexable', () => {
    expect(contentIndexingEnabled({ origin: 'https://meeshy.me', env: {} })).toBe(true);
    expect(contentIndexingEnabled({ origin: 'https://meeshy.me', env: { MEESHY_ENV: 'staging' } })).toBe(false);
    expect(contentIndexingEnabled({ origin: 'https://staging.meeshy.me', env: {} })).toBe(false);
    expect(contentIndexingEnabled({ origin: 'http://localhost:3100', env: {} })).toBe(false);
    expect(contentIndexingEnabled({ origin: 'https://localhost', env: {} })).toBe(false);
    expect(contentIndexingEnabled({ origin: 'https://192.168.1.171', env: {} })).toBe(false);
  });
});

describe('Le lien suivi /l/<jeton> d’un contenu public ne s’indexe jamais', () => {
  it('garde noindex, son adresse suivie en og:url, et désigne le contenu comme canonique', async () => {
    const { reponse, html } = await lire(`/tracking-links/${TOKEN}/og`, { indexable: true });
    expect(meta(html, 'og:title')).toBe('Publication de Amani Diallo');
    expect(meta(html, 'robots')).toBe(NOINDEX);
    expect(reponse.headers['x-robots-tag']).toBe(NOINDEX);
    expect(meta(html, 'og:url')).toBe(`${ORIGIN}/l/${TOKEN}`);
    expect(canonique(html)).toBe(`${ORIGIN}/post/${POST_ID}`);
    expect(metas(html, 'og:image')).toHaveLength(2);
  });

  it('un lien suivi sans contenu servable : le générique, noindex, sans canonique', async () => {
    const { reponse, html } = await lire(`/tracking-links/${TOKEN}/og`, { indexable: true, ligne: null });
    expect(meta(html, 'robots')).toBe(NOINDEX);
    expect(reponse.headers['x-robots-tag']).toBe(NOINDEX);
    expect(canonique(html)).toBeUndefined();
  });
});

describe('Les autres pages d’aperçu restent fermées aux moteurs, déploiement indexable ou non', () => {
  it('une invitation /chat/<lien>', async () => {
    const { reponse, html } = await lire('/links/mshy_abc/og', { indexable: true });
    expect(meta(html, 'robots')).toBe(NOINDEX);
    expect(reponse.headers['x-robots-tag']).toBe(NOINDEX);
    expect(canonique(html)).toBeUndefined();
    expect(blocsLd(html)).toEqual([]);
  });
});

describe('L’image composée suit la décision de la page', () => {
  const ogImages = () => ({ get: async () => Buffer.from('png') });

  const image = async (indexable: boolean | undefined) => {
    const prisma = { post: { findFirst: jest.fn(async () => contenu()) } };
    const app: FastifyInstance = Fastify({ logger: false });
    await app.register(rateLimit, { global: false, skipOnError: true });
    registerLinkUnfurlRoute(app, { prisma: prisma as never, origin: ORIGIN, ogImages: ogImages as never, ...(indexable === undefined ? {} : { indexableContent: indexable }) });
    await app.ready();
    const reponse = await app.inject({ method: 'GET', url: `/posts/${POST_ID}/og.png?l=fr` });
    await app.close();
    return reponse;
  };

  it('indexable : l’image ne porte pas noindex, sans quoi max-image-preview ne montrerait rien', async () => {
    const reponse = await image(true);
    expect(reponse.statusCode).toBe(200);
    expect(reponse.headers['x-robots-tag']).toBeUndefined();
  });

  it('sinon : noindex, comme avant', async () => {
    expect((await image(undefined)).headers['x-robots-tag']).toBe(NOINDEX);
    expect((await image(false)).headers['x-robots-tag']).toBe(NOINDEX);
  });
});

describe('Une story s’indexe, et dit aux moteurs quand elle cesse d’exister (#22435)', () => {
  const expireDemain = () => new Date(Date.now() + 24 * 60 * 60 * 1000);

  it('une story vivante s’indexe avec `unavailable_after` à son expiration, dans la balise ET dans l’en-tête', async () => {
    const expiresAt = expireDemain();
    const { reponse, html } = await page({ ligne: contenu({ type: 'STORY', expiresAt }) });
    const attendu = `${INDEX}, unavailable_after: ${expiresAt.toISOString()}`;
    expect(meta(html, 'robots')).toBe(attendu);
    expect(reponse.headers['x-robots-tag']).toBe(attendu);
  });

  it('un contenu sans expiration ne porte aucune `unavailable_after`', async () => {
    const { html } = await page();
    expect(meta(html, 'robots')).toBe(INDEX);
    expect(html).not.toContain('unavailable_after');
  });

  it('sur un déploiement non indexable, une story reste `noindex` sans date', async () => {
    const { reponse, html } = await page({ ligne: contenu({ type: 'STORY', expiresAt: expireDemain() }), indexable: false });
    expect(meta(html, 'robots')).toBe(NOINDEX);
    expect(reponse.headers['x-robots-tag']).toBe(NOINDEX);
  });

  it('aucun compte X de la marque n’est annoncé, pour une story comme pour un post', async () => {
    const { html } = await page({ ligne: contenu({ type: 'STORY', expiresAt: expireDemain() }) });
    expect(meta(html, 'twitter:site')).toBeUndefined();
    expect(meta(html, 'twitter:creator')).toBeUndefined();
  });
});
