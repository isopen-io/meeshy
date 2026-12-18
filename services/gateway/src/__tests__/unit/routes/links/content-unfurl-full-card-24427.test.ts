/**
 * @jest-environment node
 *
 * UN LIEN MEESHY PARTAGÉ SUR WHATSAPP LIVRE UNE CARTE COMPLÈTE (#24427).
 *
 * Par l'adresse exacte (`GET /posts/:postId/og`, ce que Traefik sert pour `/post|reel|story|mood/<id>`)
 * ET par le lien suivi (`GET /tracking-links/:token/og`, pour `/l/<jeton>`) : le même jeu de balises,
 * la même image — seule l'adresse `og:url` diffère. Une vidéo annonce son poster, sa durée et son
 * fichier jouable ; un son s'embarque (`og:audio`) par la porte de la passerelle, jamais par son
 * fichier nu ; une story ou un réel à plusieurs médias montrent ceux de leur PREMIÈRE scène. Aucun
 * compteur, nulle part. Les témoins lisent la page RENDUE (`app.inject`), puis le son servi.
 */

import { describe, it, expect, jest } from '@jest/globals';
import { Readable } from 'node:stream';
import Fastify, { type FastifyInstance } from 'fastify';
import rateLimit from '@fastify/rate-limit';

import { registerLinkUnfurlRoute } from '../../../../routes/links/unfurl';
import { contentOgCard, type ContentUnfurlSource } from '../../../../services/linkUnfurl/content';
import { ogTextRuns } from '../../../../services/linkUnfurl/ogImage/faces';

const ORIGIN = 'https://meeshy.me';
const POST_ID = '66f0c0ffee0000000000c0de';
const TOKEN = 'Rl9xYz';
const API = 'https://gate.meeshy.me';
const NOW = new Date();

const IMAGE_ID = '66f0c0ffee0000000000a001';
const VIDEO_ID = '66f0c0ffee0000000000a002';
const SOUND_ID = '66f0c0ffee0000000000a003';
const SECOND_IMAGE_ID = '66f0c0ffee0000000000a004';

const image = (o: Record<string, unknown> = {}) => ({
  id: IMAGE_ID,
  mimeType: 'image/jpeg',
  fileSize: 4_200_000,
  fileUrl: '2026/12/66f0c0ffee0000000000aaaa/plage.jpg',
  thumbnailUrl: '2026/12/66f0c0ffee0000000000aaaa/plage_thumb.jpg',
  width: 3024,
  height: 4032,
  duration: null,
  imageVariants: null,
  renditions: null,
  videoCodec: null,
  variantOf: null,
  ...o
});

const video = (o: Record<string, unknown> = {}) => image({
  id: VIDEO_ID,
  mimeType: 'video/mp4',
  fileSize: 9_000_000,
  fileUrl: '2026/12/66f0c0ffee0000000000aaaa/danse.mp4',
  thumbnailUrl: '2026/12/66f0c0ffee0000000000aaaa/danse_thumb.jpg',
  width: 1080,
  height: 1920,
  duration: 42_000,
  videoCodec: 'h264',
  ...o
});

const son = (o: Record<string, unknown> = {}) => image({
  id: SOUND_ID,
  mimeType: 'audio/mp4',
  fileSize: 600_000,
  fileUrl: '2026/12/66f0c0ffee0000000000aaaa/voix.m4a',
  thumbnailUrl: null,
  width: null,
  height: null,
  duration: 65_000,
  ...o
});

const auteur = {
  username: 'amani',
  displayName: 'Amani Diallo',
  avatar: null,
  isActive: true,
  deletedAt: null,
  deactivatedAt: null,
  equippedAvatarRing: null,
  posts: []
};

/** Des compteurs aux valeurs reconnaissables : aucun ne doit atteindre la page. */
const COMPTEURS = {
  viewCount: 987_651,
  likeCount: 876_542,
  shareCount: 765_433,
  bookmarkCount: 654_324,
  repostCount: 543_215,
  commentCount: 432_106,
  reactionCount: 321_097
};

const contenu = (o: Record<string, unknown> = {}) => ({
  id: POST_ID,
  type: 'POST',
  visibility: 'PUBLIC',
  deletedAt: null,
  expiresAt: null,
  content: 'Coucher de soleil sur la Petite Côte.',
  originalLanguage: 'fr',
  translations: null,
  moodEmoji: null,
  repostOfId: null,
  repostOf: null,
  storyEffects: null,
  author: auteur,
  media: [] as unknown[],
  ...COMPTEURS,
  ...o
});

/** Un canvas v3 : la première scène pose `premier` au fond, la seconde `second`. */
const deuxScenes = (premier: string, second: string) => ({
  v: 3,
  scenes: [
    {
      id: 's1',
      objects: [
        { id: 'o-texte', kind: 'text', plane: 'fg', z: 2, anchor: { t: 'free', x: 0.5, y: 0.5 }, transform: { scale: 1, rotation: 0, opacity: 1 }, payload: { text: 'Bonjour' } },
        { id: 'o-fond', kind: 'media', plane: 'bg', z: 0, anchor: { t: 'free', x: 0.5, y: 0.5 }, transform: { scale: 1, rotation: 0, opacity: 1 }, payload: { postMediaId: premier } }
      ]
    },
    {
      id: 's2',
      objects: [
        { id: 'o-2', kind: 'media', plane: 'bg', z: 0, anchor: { t: 'free', x: 0.5, y: 0.5 }, transform: { scale: 1, rotation: 0, opacity: 1 }, payload: { mediaId: second } }
      ]
    }
  ]
});

const VIVANTE = new Date(Date.now() + 10 * 3_600_000);

const CAS = {
  texte: contenu({ media: [] }),
  image: contenu({ media: [image()] }),
  video: contenu({ type: 'REEL', content: null, media: [video()] }),
  audio: contenu({ content: null, media: [son()] }),
  story: contenu({
    type: 'STORY',
    content: null,
    expiresAt: VIVANTE,
    media: [image(), video()],
    storyEffects: deuxScenes(VIDEO_ID, IMAGE_ID)
  }),
  reel: contenu({
    type: 'REEL',
    content: null,
    media: [son(), image({ id: SECOND_IMAGE_ID }), video()],
    storyEffects: deuxScenes(VIDEO_ID, SECOND_IMAGE_ID)
  })
} as const;

type Cas = keyof typeof CAS;

const suivi = () => ({
  token: TOKEN,
  targetType: 'POST',
  targetId: POST_ID,
  originalUrl: `${ORIGIN}/post/${POST_ID}`,
  isActive: true,
  expiresAt: null,
  createdBy: '66f0c0ffee0000000000eeee',
  addressId: null
});

type Monde = { readonly ligne: ReturnType<typeof contenu> | null; readonly octets?: Buffer | null };

const monter = async (monde: Monde) => {
  const prisma = {
    post: { findFirst: jest.fn(async (args: { where: { id?: string } }) => (monde.ligne && args.where.id === monde.ligne.id ? monde.ligne : null)) },
    trackingLink: { findUnique: jest.fn(async () => suivi()) }
  };
  const lectures: string[] = [];
  const app: FastifyInstance = Fastify({ logger: false });
  await app.register(rateLimit, { global: false, skipOnError: true });
  registerLinkUnfurlRoute(app, {
    prisma: prisma as never,
    origin: ORIGIN,
    ogAudioStream: async (key: string) => {
      lectures.push(key);
      const octets = monde.octets === undefined ? Buffer.from('ID3-son') : monde.octets;
      return octets === null ? null : { stream: Readable.from([octets]), size: octets.length };
    }
  });
  await app.ready();
  return { app, lectures };
};

const lire = async (url: string, monde: Monde, userAgent = 'WhatsApp/2.24.10.80 i', entetes: Readonly<Record<string, string>> = {}) => {
  const { app, lectures } = await monter(monde);
  const reponse = await app.inject({ method: 'GET', url, headers: { 'user-agent': userAgent, ...entetes } });
  await app.close();
  return { reponse, html: reponse.body, lectures };
};

const exacte = (cas: Cas) => lire(`/posts/${POST_ID}/og`, { ligne: CAS[cas] });
const suivie = (cas: Cas) => lire(`/tracking-links/${TOKEN}/og`, { ligne: CAS[cas] });

const meta = (html: string, cle: string): string | undefined =>
  html.match(new RegExp(`<meta (?:property|name)="${cle}" content="([^"]*)"`))?.[1];

const balises = (html: string): readonly (readonly [string, string])[] =>
  [...html.matchAll(/<meta (?:property|name)="([^"]+)" content="([^"]*)"/g)].map((m) => [m[1] as string, m[2] as string] as const);

const decode = (value: string | undefined): string => (value ?? '').replace(/&amp;/g, '&');

const TYPES: readonly Cas[] = ['texte', 'image', 'video', 'audio', 'story', 'reel'];

describe('L’adresse exacte et le lien suivi livrent la MÊME carte, par type (#24427)', () => {
  it.each(TYPES)('%s : même jeu de balises, mêmes valeurs, même image — seule og:url diffère', async (cas) => {
    const a = await exacte(cas);
    const b = await suivie(cas);
    expect(a.reponse.statusCode).toBe(200);
    expect(b.reponse.statusCode).toBe(200);
    const sansAdresse = (html: string) => balises(html).filter(([cle]) => cle !== 'og:url');
    expect(sansAdresse(b.html)).toEqual(sansAdresse(a.html));
    expect(meta(a.html, 'og:url')).toBe(`${ORIGIN}/${cas === 'story' ? 'story' : cas === 'video' || cas === 'reel' ? 'reel' : 'post'}/${POST_ID}`);
    expect(meta(b.html, 'og:url')).toBe(`${ORIGIN}/l/${TOKEN}`);
    expect(meta(a.html, 'og:image')).toMatch(new RegExp(`^${API}/api/v1/posts/${POST_ID}/og\\.png\\?`));
  });
});

describe('Chaque robot d’aperçu reçoit la carte', () => {
  it.each([
    'WhatsApp/2.24.10.80 i',
    'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)',
    'Twitterbot/1.0',
    'TelegramBot (like TwitterBot)',
    'LinkedInBot/1.0 (compatible; Mozilla/5.0; Apache-HttpClient +http://www.linkedin.com)',
    'Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)',
    'Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)'
  ])('%s', async (agent) => {
    const { reponse, html } = await lire(`/posts/${POST_ID}/og`, { ligne: CAS.video }, agent);
    expect(reponse.statusCode).toBe(200);
    expect(meta(html, 'og:title')).toBe('Réel de Amani Diallo');
    expect(meta(html, 'og:video')).toBeDefined();
  });
});

describe('Une vidéo : son poster en image, ▶ et durée, son fichier jouable et sa durée en balise', () => {
  it('annonce og:video:duration et video:duration en secondes, après og:video', async () => {
    const { html } = await exacte('video');
    expect(meta(html, 'og:type')).toBe('video.other');
    expect(meta(html, 'og:video:duration')).toBe('42');
    expect(meta(html, 'video:duration')).toBe('42');
    const cles = balises(html).map(([cle]) => cle);
    expect(cles.indexOf('og:video:duration')).toBeGreaterThan(cles.indexOf('og:video'));
  });

  it('une vidéo sans durée connue n’annonce aucune durée', async () => {
    const { html } = await lire(`/posts/${POST_ID}/og`, { ligne: contenu({ type: 'REEL', media: [video({ duration: null })] }) });
    expect(meta(html, 'og:video')).toBeDefined();
    expect(meta(html, 'og:video:duration')).toBeUndefined();
    expect(meta(html, 'video:duration')).toBeUndefined();
  });

  it('l’image composée pose le poster de la vidéo, ▶ et sa durée', () => {
    const card = contentOgCard({ source: CAS.video as unknown as ContentUnfurlSource, language: 'fr', now: NOW });
    expect(card?.face).toEqual({ kind: 'video', poster: { key: '2026/12/66f0c0ffee0000000000aaaa/danse_thumb.jpg', width: null, height: null }, durationMs: 42_000 });
    expect(ogTextRuns(card!).filter((run) => run.role === 'duration').map((run) => run.text)).toEqual(['0:42']);
  });
});

describe('Un son s’embarque par la porte de la passerelle, jamais par son fichier nu', () => {
  it('annonce og:audio, og:audio:secure_url et og:audio:type sur une adresse https de la passerelle', async () => {
    const { html } = await exacte('audio');
    const audio = decode(meta(html, 'og:audio'));
    expect(audio).toMatch(new RegExp(`^${API}/api/v1/posts/${POST_ID}/og\\.audio\\?v=[0-9a-f]+$`));
    expect(decode(meta(html, 'og:audio:secure_url'))).toBe(audio);
    expect(meta(html, 'og:audio:type')).toBe('audio/mp4');
    expect(html).not.toContain('voix.m4a');
  });

  it('un son trop lourd pour un aperçu n’est pas annoncé', async () => {
    const { html } = await lire(`/posts/${POST_ID}/og`, { ligne: contenu({ content: null, media: [son({ fileSize: 80_000_000 })] }) });
    expect(meta(html, 'og:audio')).toBeUndefined();
  });

  it('un contenu qui se montre par une image ou une vidéo n’annonce aucun son, même s’il en porte un', async () => {
    const { html } = await exacte('reel');
    expect(meta(html, 'og:audio')).toBeUndefined();
  });

  it('la porte sert les octets du son, au type annoncé, sous la loi de lecture anonyme', async () => {
    const page = await exacte('audio');
    const chemin = decode(meta(page.html, 'og:audio')).replace(API, '').replace('/api/v1', '');
    const { reponse, lectures } = await lire(chemin, { ligne: CAS.audio });
    expect(reponse.statusCode).toBe(200);
    expect(reponse.headers['content-type']).toBe('audio/mp4');
    expect(reponse.headers['x-content-type-options']).toBe('nosniff');
    expect(reponse.headers['cache-control']).toBe('public, max-age=60');
    expect(reponse.body).toBe('ID3-son');
    expect(lectures).toEqual(['2026/12/66f0c0ffee0000000000aaaa/voix.m4a']);
  });

  it.each([
    ['un contenu réservé', contenu({ visibility: 'FRIENDS', content: null, media: [son()] })],
    ['un contenu sans son', CAS.image],
    ['un contenu inconnu', null]
  ])('%s : le MÊME 404, sans rien lire du stockage', async (_cas, ligne) => {
    const { reponse, lectures } = await lire(`/posts/${POST_ID}/og.audio`, { ligne });
    expect(reponse.statusCode).toBe(404);
    expect(lectures).toEqual([]);
  });

  it('un stockage qui ne rend rien : 404', async () => {
    const { reponse } = await lire(`/posts/${POST_ID}/og.audio`, { ligne: CAS.audio, octets: null });
    expect(reponse.statusCode).toBe(404);
  });
});

describe('Une story ou un réel à plusieurs médias se montrent par leur PREMIÈRE scène', () => {
  it('la story annonce la vidéo de sa première scène, pas l’image rangée avant elle', async () => {
    const { html } = await exacte('story');
    expect(meta(html, 'og:video')).toContain(encodeURIComponent('danse.mp4'));
    expect(meta(html, 'og:description')).toBe('🎬 Vidéo · 0:42');
    const card = contentOgCard({ source: CAS.story as unknown as ContentUnfurlSource, language: 'fr', now: NOW });
    expect(card?.face.kind).toBe('video');
  });

  it('le réel se montre par sa première scène, jamais par la piste son rangée en tête', async () => {
    const card = contentOgCard({ source: CAS.reel as unknown as ContentUnfurlSource, language: 'fr', now: NOW });
    expect(card?.face.kind).toBe('video');
    const { html } = await exacte('reel');
    expect(meta(html, 'og:video')).toContain(encodeURIComponent('danse.mp4'));
  });

  it('sans canvas, un contenu qui porte un son ET une image se montre par l’image', () => {
    const card = contentOgCard({ source: contenu({ content: null, media: [son(), image()] }) as unknown as ContentUnfurlSource, language: 'fr', now: NOW });
    expect(card?.face.kind).toBe('image');
  });

  it('un canvas qui désigne un média absent retombe sur l’ordre des médias', () => {
    const card = contentOgCard({
      source: contenu({ type: 'STORY', expiresAt: VIVANTE, media: [image()], storyEffects: deuxScenes('66f0c0ffee0000000000ffff', IMAGE_ID) }) as unknown as ContentUnfurlSource,
      language: 'fr',
      now: NOW
    });
    expect(card?.face.kind).toBe('image');
  });
});

describe('Aucun compteur ne part — ni balise, ni texte, ni pixel', () => {
  const valeurs = Object.values(COMPTEURS).map(String);

  it.each(TYPES)('%s, aux deux adresses', async (cas) => {
    for (const { html } of [await exacte(cas), await suivie(cas)]) {
      expect(valeurs.filter((v) => html.includes(v))).toEqual([]);
      expect(balises(html).map(([cle]) => cle).filter((cle) => /count|views?$|likes?$|shares?$|bookmark|interaction|statistic/i.test(cle))).toEqual([]);
    }
  });

  it.each(TYPES)('%s : l’image ne dessine aucun compteur', (cas) => {
    const card = contentOgCard({ source: CAS[cas] as unknown as ContentUnfurlSource, language: 'fr', now: NOW });
    expect(card).not.toBeNull();
    const textes = ogTextRuns(card!).map((run) => run.text).join(' ');
    expect(valeurs.filter((v) => textes.includes(v))).toEqual([]);
    expect(JSON.stringify(card)).not.toMatch(/viewCount|likeCount|shareCount|bookmarkCount|views|likes|shares|bookmarks/i);
  });
});

describe('La porte og.audio relit la loi à CHAQUE requête, et ne lit le stockage qu’en dernier', () => {
  const PASSEE = new Date(Date.now() - 3_600_000);
  const original = (o: Record<string, unknown> = {}) => ({
    visibility: 'PUBLIC',
    deletedAt: null,
    expiresAt: null,
    author: { isActive: true, deletedAt: null, deactivatedAt: null },
    content: null,
    originalLanguage: 'fr',
    translations: null,
    storyEffects: null,
    media: [son({ fileUrl: '2026/12/66f0c0ffee0000000000bbbb/original.m4a' })],
    ...o
  });
  const republication = (o: Record<string, unknown> = {}) =>
    contenu({ content: null, media: [], repostOfId: '66f0c0ffee0000000000b0b0', repostOf: original(o) });

  it.each([
    ['un contenu qui se montre par une image, même s’il porte un son', contenu({ content: null, media: [son(), image()] })],
    ['une story échue qui ne porte qu’un son', contenu({ type: 'STORY', content: null, expiresAt: PASSEE, media: [son()] })],
    ['une republication dont l’original est passé aux amis', republication({ visibility: 'FRIENDS' })],
    ['une republication dont l’auteur de l’original est désactivé', republication({ author: { isActive: true, deletedAt: null, deactivatedAt: PASSEE } })]
  ])('%s : 404, sans rien lire du stockage', async (_cas, ligne) => {
    const { reponse, lectures } = await lire(`/posts/${POST_ID}/og.audio`, { ligne });
    expect(reponse.statusCode).toBe(404);
    expect(lectures).toEqual([]);
  });

  it('une republication nue sert le son de l’ORIGINAL, celui que sa page annonce', async () => {
    const ligne = republication();
    const page = await lire(`/posts/${POST_ID}/og`, { ligne });
    const chemin = decode(meta(page.html, 'og:audio')).replace(API, '').replace('/api/v1', '');
    const { reponse, lectures } = await lire(chemin, { ligne });
    expect(reponse.statusCode).toBe(200);
    expect(lectures).toEqual(['2026/12/66f0c0ffee0000000000bbbb/original.m4a']);
  });

  it('un robot qui revient avec l’empreinte reçoit 304 sans lecture du stockage ; une empreinte périmée relit', async () => {
    const premier = await lire(`/posts/${POST_ID}/og.audio`, { ligne: CAS.audio });
    const etag = String(premier.reponse.headers.etag);
    const page = await exacte('audio');
    expect(decode(meta(page.html, 'og:audio'))).toContain(`v=${etag.replace(/"/g, '')}`);

    const revenu = await lire(`/posts/${POST_ID}/og.audio`, { ligne: CAS.audio }, undefined, { 'if-none-match': etag });
    expect(revenu.reponse.statusCode).toBe(304);
    expect(revenu.lectures).toEqual([]);

    const perime = await lire(`/posts/${POST_ID}/og.audio`, { ligne: CAS.audio }, undefined, { 'if-none-match': '"0"' });
    expect(perime.reponse.statusCode).toBe(200);
    expect(perime.lectures).toHaveLength(1);
  });

  it('un contenu devenu réservé ne rend PAS 304 à un robot qui détient l’empreinte', async () => {
    const premier = await lire(`/posts/${POST_ID}/og.audio`, { ligne: CAS.audio });
    const etag = String(premier.reponse.headers.etag);
    const reserve = contenu({ visibility: 'FRIENDS', content: null, media: [son()] });
    const { reponse, lectures } = await lire(`/posts/${POST_ID}/og.audio`, { ligne: reserve }, undefined, { 'if-none-match': etag });
    expect(reponse.statusCode).toBe(404);
    expect(lectures).toEqual([]);
  });
});

describe('Dans la première scène, le fond passe devant ce qui se pose dessus', () => {
  const objet = (id: string, plane: string, postMediaId: string, start?: number) => ({
    id,
    kind: 'media',
    plane,
    z: 0,
    anchor: { t: 'free', x: 0.5, y: 0.5 },
    transform: { scale: 1, rotation: 0, opacity: 1 },
    ...(start === undefined ? {} : { timing: { start } }),
    payload: { postMediaId }
  });
  const scene = (...objects: unknown[]) => ({ v: 3, scenes: [{ id: 's1', objects }] });
  const story = (storyEffects: unknown) =>
    contenu({ type: 'STORY', content: null, expiresAt: VIVANTE, media: [image(), video()], storyEffects }) as unknown as ContentUnfurlSource;

  it('une image posée au premier plan ne passe pas devant la vidéo du fond', () => {
    const card = contentOgCard({ source: story(scene(objet('o-sticker', 'fg', IMAGE_ID), objet('o-fond', 'bg', VIDEO_ID))), language: 'fr', now: NOW });
    expect(card?.face.kind).toBe('video');
  });

  it('sur un même plan, ce qui entre en premier passe devant', () => {
    const card = contentOgCard({ source: story(scene(objet('o-tard', 'content', IMAGE_ID, 4), objet('o-tot', 'content', VIDEO_ID, 0))), language: 'fr', now: NOW });
    expect(card?.face.kind).toBe('video');
  });
});
