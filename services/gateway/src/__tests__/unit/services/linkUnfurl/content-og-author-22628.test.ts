/**
 * @jest-environment node
 *
 * LA CARTE DE L'IMAGE D'APERÇU PORTE L'AUTEUR TEL QU'UN ANONYME LE VOIT DÉJÀ (#22628).
 *
 * Son avatar — par sa CLÉ de stockage, jamais une adresse tierce —, sa décoration
 * d'avatar résolue au registre des packs, et l'humeur qu'il a posée EN PUBLIC et qui
 * n'a pas expiré. Rien d'autre : ni humeur réservée aux amis, ni humeur échue.
 *
 * Et l'adresse de l'image (`v=`) change avec chacun des trois : un robot qui garde
 * l'image par son adresse ne ressert jamais l'ancien avatar, l'ancienne humeur, ni
 * l'ancienne décoration.
 */

import { describe, it, expect, jest } from '@jest/globals';
import {
  contentOgCard,
  contentOgImageUrl,
  loadContentUnfurlSource,
  type ContentUnfurlSource
} from '../../../../services/linkUnfurl/content';
import { ogAuthorRingOf } from '../../../../services/linkUnfurl/ogImage/authorRing';

const NOW = new Date('2026-12-07T10:00:00Z');
const AVATAR_KEY = '2026/10/66f0c0ffee0000000000aaaa/avatar.jpg';

type Auteur = NonNullable<ContentUnfurlSource['author']>;

const humeur = (o: Record<string, unknown> = {}) => ({
  moodEmoji: '😴',
  visibility: 'PUBLIC',
  deletedAt: null,
  expiresAt: new Date('2026-12-07T10:30:00Z'),
  ...o
});

const auteur = (o: Partial<Auteur> = {}): Auteur => ({
  username: 'amani',
  displayName: 'Amani Diallo',
  avatar: `https://gate.meeshy.me/api/v1/attachments/file/${encodeURIComponent(AVATAR_KEY)}`,
  isActive: true,
  deletedAt: null,
  deactivatedAt: null,
  equippedAvatarRing: null,
  posts: [],
  ...o
});

const contenu = (o: Partial<ContentUnfurlSource> = {}): ContentUnfurlSource => ({
  id: '66f0c0ffee0000000000c0de',
  type: 'POST',
  visibility: 'PUBLIC',
  deletedAt: null,
  expiresAt: null,
  content: 'Coucher de soleil.',
  originalLanguage: 'fr',
  translations: null,
  moodEmoji: null,
  repostOfId: null,
  repostOf: null,
  media: [],
  author: auteur(),
  ...o
});

const carte = (source: ContentUnfurlSource) => contentOgCard({ source, language: 'fr', now: NOW });
const adresse = (source: ContentUnfurlSource) => {
  const card = carte(source);
  if (card === null) throw new Error('carte attendue');
  return contentOgImageUrl({ postId: source.id, language: 'fr', card });
};

describe('L’avatar de l’auteur', () => {
  it('se désigne par sa clé de stockage', () => {
    expect(carte(contenu())?.authorAvatar).toEqual({ key: AVATAR_KEY, width: null, height: null });
  });

  it('une clé nue sert aussi ; une adresse tierce, une donnée ou rien ne servent pas', () => {
    expect(carte(contenu({ author: auteur({ avatar: AVATAR_KEY }) }))?.authorAvatar?.key).toBe(AVATAR_KEY);
    for (const avatar of ['https://evil.example/a.jpg', 'http://169.254.169.254/latest', '../../etc/passwd', 'data:image/png;base64,AAAA', null]) {
      expect(carte(contenu({ author: auteur({ avatar }) }))?.authorAvatar).toBeNull();
    }
  });
});

describe('L’humeur de l’auteur', () => {
  it('celle qu’il a posée en public et qui n’a pas expiré', () => {
    expect(carte(contenu({ author: auteur({ posts: [humeur()] }) }))?.authorMood).toBe('😴');
  });

  it.each([
    ['réservée aux amis', humeur({ visibility: 'FRIENDS' })],
    ['expirée', humeur({ expiresAt: new Date('2026-12-07T09:00:00Z') })],
    ['supprimée', humeur({ deletedAt: new Date('2026-12-07T09:30:00Z') })],
    ['sans emoji', humeur({ moodEmoji: null })],
    ['qui n’est pas un emoji', humeur({ moodEmoji: 'salut' })]
  ])('une humeur %s ne se montre pas', (_cas, ligne) => {
    expect(carte(contenu({ author: auteur({ posts: [ligne] }) }))?.authorMood).toBeNull();
  });

  it('une humeur publiée en lien direct montre la sienne quand l’auteur n’en a pas d’autre', () => {
    expect(carte(contenu({ type: 'STATUS', moodEmoji: '🎉', expiresAt: new Date('2026-12-07T10:20:00Z') }))?.authorMood).toBe('🎉');
  });
});

describe('La décoration d’avatar', () => {
  it('se résout au registre des packs : le contour builtin « filet » est un trait indigo', () => {
    const ring = ogAuthorRingOf('contours-essentiels/filet');
    expect(ring?.key).toBe('filet');
    expect(ring?.stroke.colors[0]).toBe('#6366F1');
  });

  it('un contour inconnu, mal formé, ou d’un autre domaine ne se dessine pas', () => {
    expect(ogAuthorRingOf('contours-essentiels/inexistant')).toBeNull();
    expect(ogAuthorRingOf('pack-inconnu/filet')).toBeNull();
    expect(ogAuthorRingOf('../../etc/passwd')).toBeNull();
    expect(ogAuthorRingOf(null)).toBeNull();
  });

  it('voyage dans la carte', () => {
    expect(carte(contenu({ author: auteur({ equippedAvatarRing: 'contours-essentiels/filet' }) }))?.authorRing?.key).toBe('filet');
    expect(carte(contenu())?.authorRing).toBeNull();
  });
});

describe('L’adresse de l’image change avec ce que la zone auteur montre', () => {
  it('nouvel avatar, nouvelle humeur, nouvelle décoration : trois adresses neuves', () => {
    const base = adresse(contenu());
    const autreAvatar = adresse(contenu({ author: auteur({ avatar: '2026/12/66f0c0ffee0000000000aaaa/neuf.jpg' }) }));
    const avecHumeur = adresse(contenu({ author: auteur({ posts: [humeur()] }) }));
    const autreHumeur = adresse(contenu({ author: auteur({ posts: [humeur({ moodEmoji: '🎉' })] }) }));
    const avecContour = adresse(contenu({ author: auteur({ equippedAvatarRing: 'contours-essentiels/filet' }) }));
    const autreContour = adresse(contenu({ author: auteur({ equippedAvatarRing: 'contours-essentiels/perle' }) }));
    expect(new Set([base, autreAvatar, avecHumeur, autreHumeur, avecContour, autreContour]).size).toBe(6);
  });

  it('une humeur qui expire rend l’ancienne adresse', () => {
    const vivante = contenu({ author: auteur({ posts: [humeur()] }) });
    const apres = contentOgCard({ source: vivante, language: 'fr', now: new Date('2026-12-07T11:00:00Z') });
    expect(apres?.authorMood).toBeNull();
    expect(contentOgImageUrl({ postId: vivante.id, language: 'fr', card: apres! })).toBe(adresse(contenu()));
  });
});

describe('La lecture ne demande à la base que ce qu’un anonyme peut voir', () => {
  it('le contour équipé, et la seule humeur PUBLIQUE, vivante, la plus récente', async () => {
    const findFirst = jest.fn(async (_args: unknown) => null);
    await loadContentUnfurlSource({ post: { findFirst } } as never, '66f0c0ffee0000000000c0de', NOW);
    const args = findFirst.mock.calls[0]?.[0] as unknown as { select: { createdAt?: unknown; author: { select: Record<string, unknown> } } };
    const author = args.select.author.select;
    expect(author.equippedAvatarRing).toBe(true);
    expect(author.posts).toEqual({
      where: expect.objectContaining({ type: 'STATUS', visibility: 'PUBLIC', moodEmoji: { not: null }, expiresAt: { gt: NOW } }),
      orderBy: { createdAt: 'desc' },
      take: 1,
      select: { moodEmoji: true, visibility: true, deletedAt: true, expiresAt: true }
    });
    expect(author.email).toBeUndefined();
    expect(author.isOnline).toBeUndefined();
    expect(author.lastActiveAt).toBeUndefined();
    expect(args.select.createdAt).toBeUndefined();
  });
});
