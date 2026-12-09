/**
 * `GET /api/v1/me/media-library` — écran P4 du panneau d'ajout : l'onglet
 * Meeshy cherche « dans mes publications ». Chaque média porte l'EXTRAIT du
 * texte de sa publication (le titre de sa section), et `q` ne garde que les
 * publications dont le texte le contient. Ajout rétrocompatible : sans `q`,
 * la réponse d'avant, plus un champ optionnel.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import mediaLibraryMeRoutes, { mediaLibraryExcerpt } from '../../../../routes/me/media-library';

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ error: jest.fn(), info: jest.fn(), warn: jest.fn() }) },
}));

const USER_ID = '68a000000000000000000001';

type Row = {
  id: string;
  authorId: string;
  type: 'STORY' | 'REEL' | 'POST';
  createdAt: Date;
  content: string | null;
  snapshotAuthorId?: string | null;
  media: { id: string; mimeType: string; fileUrl: string }[];
};

type ContentClause = { contains: string; mode: 'insensitive' } | undefined;
type OwnWorkClause = { OR: { snapshotAuthorId: unknown }[] } | undefined;

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Le `contains` insensible de Prisma sur MongoDB est un `$regex` avec l'option
 * `i` : sans casse, SENSIBLE aux accents. Le faux le reproduit tel quel —
 * un `toLowerCase().includes` ne pouvait pas voir l'écart avec un filtre
 * client insensible aux accents.
 */
const mongoInsensitiveContains = (content: string | null, needle: string): boolean =>
  new RegExp(escapeRegExp(needle), 'i').test(content ?? '');

const isOwnWork = (row: Row, clause: OwnWorkClause): boolean =>
  clause === undefined || !row.snapshotAuthorId || row.snapshotAuthorId === row.authorId;

const post = (overrides: Partial<Row> = {}): Row => ({
  id: '6b1644909fd87cfd63065160',
  authorId: USER_ID,
  type: 'POST',
  createdAt: new Date('2026-12-07T05:30:56.855Z'),
  content: 'Soirée chez Inès',
  media: [{ id: 'm1', mimeType: 'image/jpeg', fileUrl: '/api/v1/attachments/file/a.jpg' }],
  ...overrides,
});

async function buildApp(rows: Row[], seen: { where?: Record<string, unknown> } = {}): Promise<FastifyInstance> {
  const app = Fastify();
  const findMany = async (args: { where: { authorId: string; type: string; content?: ContentClause; AND?: OwnWorkClause[] } }) => {
    seen.where = args.where;
    const needle = args.where.content?.contains;
    const ownWork = args.where.AND?.[0];
    return rows.filter((row) => row.authorId === args.where.authorId && row.type === args.where.type
      && (needle === undefined || mongoInsensitiveContains(row.content, needle)) && isOwnWork(row, ownWork));
  };
  app.decorate('prisma', { post: { findMany } } as never);
  app.decorate('authenticate', async (request: FastifyRequest) => {
    (request as unknown as { authContext: unknown }).authContext = { isAuthenticated: true, registeredUser: { id: USER_ID } };
  });
  await app.register(mediaLibraryMeRoutes);
  await app.ready();
  return app;
}

type Body = { data: { id: string; origin: { postId: string; excerpt?: string; copiesEphemeralSource?: boolean } }[] };

describe('GET /me/media-library — chercher dans mes publications (P4)', () => {
  it('porte l’extrait du texte de la publication dans l’origine de chaque média', async () => {
    const app = await buildApp([post()]);
    const body = (await app.inject({ method: 'GET', url: '/media-library?kind=post' })).json() as Body;
    expect(body.data[0]?.origin.excerpt).toBe('Soirée chez Inès');
    await app.close();
  });

  it('n’envoie aucun extrait pour une publication sans texte', async () => {
    const app = await buildApp([post({ content: '   ' })]);
    const body = (await app.inject({ method: 'GET', url: '/media-library?kind=post' })).json() as Body;
    expect(body.data[0]?.origin).not.toHaveProperty('excerpt');
    await app.close();
  });

  it('ne garde, avec q, que les publications dont le texte le contient, sans casse', async () => {
    const seen: { where?: Record<string, unknown> } = {};
    const app = await buildApp([post(), post({ id: '6b1644909fd87cfd63065161', content: 'Marché de Dakar',
      media: [{ id: 'm2', mimeType: 'image/jpeg', fileUrl: '/f/b.jpg' }] })], seen);
    const body = (await app.inject({ method: 'GET', url: '/media-library?kind=post&q=%20dakar%20' })).json() as Body;
    expect(body.data.map((item) => item.id)).toEqual(['m2']);
    expect(seen.where?.content).toEqual({ contains: 'dakar', mode: 'insensitive' });
    await app.close();
  });

  it('ignore un q vide et borne un q trop long', async () => {
    const seen: { where?: Record<string, unknown> } = {};
    const app = await buildApp([post()], seen);
    await app.inject({ method: 'GET', url: '/media-library?kind=post&q=%20%20' });
    expect(seen.where).not.toHaveProperty('content');
    await app.inject({ method: 'GET', url: `/media-library?kind=post&q=${'a'.repeat(300)}` });
    expect((seen.where?.content as { contains: string }).contains).toHaveLength(80);
    await app.close();
  });

  it('trouve une publication dont le texte correspond HORS de la première ligne, que l’extrait ne porte pas', async () => {
    const app = await buildApp([post({ content: 'Vacances\nà Dakar avec Inès' })]);
    const body = (await app.inject({ method: 'GET', url: '/media-library?kind=post&q=dakar' })).json() as Body;
    expect(body.data.map((item) => item.origin.excerpt)).toEqual(['Vacances']);
    await app.close();
  });

  it('cherche sans casse mais avec les accents, comme le regex /i de MongoDB (le client suit la même règle)', async () => {
    const app = await buildApp([post()]);
    const sansAccent = (await app.inject({ method: 'GET', url: '/media-library?kind=post&q=soiree' })).json() as Body;
    expect(sansAccent.data).toEqual([]);
    const avecAccent = (await app.inject({ method: 'GET', url: `/media-library?kind=post&q=${encodeURIComponent('SOIRÉE')}` })).json() as Body;
    expect(avecAccent.data.map((item) => item.id)).toEqual(['m1']);
    await app.close();
  });

  it('n’expose pas le texte d’une COPIE de la story d’un autre : ni extrait, ni résultat de recherche', async () => {
    const copy = post({ id: '6b1644909fd87cfd63065162', type: 'STORY', content: 'Le secret de Bob', snapshotAuthorId: '68a000000000000000000099',
      media: [{ id: 'm3', mimeType: 'image/jpeg', fileUrl: '/f/c.jpg' }] });
    const seen: { where?: Record<string, unknown> } = {};
    const app = await buildApp([copy], seen);
    const listed = (await app.inject({ method: 'GET', url: '/media-library?kind=story' })).json() as Body;
    expect(listed.data[0]?.origin.copiesEphemeralSource).toBe(true);
    expect(listed.data[0]?.origin).not.toHaveProperty('excerpt');
    const searched = (await app.inject({ method: 'GET', url: '/media-library?kind=story&q=secret' })).json() as Body;
    expect(searched.data).toEqual([]);
    expect(seen.where?.AND).toEqual([{ OR: [{ snapshotAuthorId: null }, { snapshotAuthorId: { isSet: false } }, { snapshotAuthorId: USER_ID }] }]);
    await app.close();
  });

  it('coupe l’extrait sur une ligne et à 80 caractères', () => {
    expect(mediaLibraryExcerpt('  Première ligne\nseconde  ')).toBe('Première ligne');
    expect(mediaLibraryExcerpt('x'.repeat(200))).toHaveLength(80);
    expect(mediaLibraryExcerpt(null)).toBeUndefined();
  });
});
