/**
 * postReplySnapshot — helpers purs du snapshot figé d'une réponse à un post.
 *
 * Quand on répond à un post (STATUS mood / STORY / REEL / POST), les détails du
 * post cité (mood emoji, contenu, date, vignette, compteurs like/commentaire/
 * partage) sont GELÉS au moment de la réponse dans `metadata.postReplyTo`. Ces
 * tests verrouillent la capture, la normalisation et la lecture depuis
 * metadata — c'est ce qui fait survivre la citation à l'expiration du post.
 *
 * @jest-environment node
 */
import {
  buildPostReplyTo,
  normalizePostReplyTo,
  postReplyToFromMetadata,
  POST_REPLY_SNAPSHOT_SELECT,
  type PostReplySnapshotablePost,
} from '../../../../services/messaging/postReplySnapshot';

function makePost(overrides: Partial<PostReplySnapshotablePost> = {}): PostReplySnapshotablePost {
  return {
    id: 'post-1',
    type: 'STORY',
    content: 'Coucher de soleil à Douala',
    moodEmoji: null,
    reactionCount: 5,
    commentCount: 2,
    shareCount: 1,
    createdAt: new Date('2026-06-14T10:00:00.000Z'),
    media: [{ thumbnailUrl: 'https://cdn/thumb.jpg' }],
    author: { id: 'user-1', username: 'btano', displayName: 'Belva Tano' },
    ...overrides,
  };
}

describe('buildPostReplyTo — STATUS (mood)', () => {
  it('gèle emoji, contenu et date du mood', () => {
    const snap = buildPostReplyTo(
      makePost({ type: 'STATUS', moodEmoji: '😴', content: 'en forme', media: [], reactionCount: 0, commentCount: 0, shareCount: 0 })
    );
    expect(snap.type).toBe('STATUS');
    expect(snap.moodEmoji).toBe('😴');
    expect(snap.previewText).toBe('en forme');
    expect(snap.createdAt).toBe('2026-06-14T10:00:00.000Z');
    expect(snap.thumbnailUrl).toBeNull();
  });
});

describe('buildPostReplyTo — STORY', () => {
  it('gèle vignette, date et compteurs like/commentaire/partage capturés', () => {
    const snap = buildPostReplyTo(makePost());
    expect(snap.type).toBe('STORY');
    expect(snap.moodEmoji).toBeNull();
    expect(snap.thumbnailUrl).toBe('https://cdn/thumb.jpg');
    expect(snap.reactionCount).toBe(5);
    expect(snap.commentCount).toBe(2);
    expect(snap.shareCount).toBe(1);
    expect(snap.previewText).toBe('Coucher de soleil à Douala');
    // Forme wire directe : clé `id`, pas `postId`.
    expect(snap).toHaveProperty('id', 'post-1');
    expect(snap).not.toHaveProperty('postId');
  });

  it('tronque le previewText à 80 caractères', () => {
    expect(buildPostReplyTo(makePost({ content: 'x'.repeat(200) })).previewText).toHaveLength(80);
  });

  it('retire les espaces du bord avant de tronquer', () => {
    expect(buildPostReplyTo(makePost({ content: '  bonjour  ' })).previewText).toBe('bonjour');
  });

  it('n’a pas de vignette quand le premier média n’en a pas', () => {
    expect(buildPostReplyTo(makePost({ media: [{ thumbnailUrl: null }] })).thumbnailUrl).toBeNull();
  });

  it('tolère compteurs/contenu/média absents (defaults sûrs)', () => {
    const snap = buildPostReplyTo(
      makePost({ content: null, reactionCount: null, commentCount: null, shareCount: null, media: [] })
    );
    expect(snap.previewText).toBe('');
    expect(snap.reactionCount).toBe(0);
    expect(snap.commentCount).toBe(0);
    expect(snap.shareCount).toBe(0);
    expect(snap.thumbnailUrl).toBeNull();
  });
});

describe('normalizePostReplyTo — relecture depuis le Json persisté', () => {
  it('survie à l\'expiration : le snapshot suffit, sans relire le post', () => {
    // Forme telle qu'elle sort de metadata.postReplyTo (JSON désérialisé) —
    // aucune dépendance au post live, qui peut avoir expiré/été supprimé.
    const persisted = {
      id: 'gone-post',
      type: 'STATUS',
      moodEmoji: '😴',
      previewText: 'message du status',
      thumbnailUrl: null,
      reactionCount: 0,
      commentCount: 0,
      shareCount: 0,
      createdAt: '2026-06-14T09:00:00.000Z',
    };
    const wire = normalizePostReplyTo(persisted);
    expect(wire?.id).toBe('gone-post');
    expect(wire?.moodEmoji).toBe('😴');
    expect(wire?.previewText).toBe('message du status');
  });

  it('retourne null pour un snapshot absent ou malformé (→ fallback live)', () => {
    expect(normalizePostReplyTo(null)).toBeNull();
    expect(normalizePostReplyTo(undefined)).toBeNull();
    expect(normalizePostReplyTo('nope')).toBeNull();
    expect(normalizePostReplyTo({})).toBeNull();
    expect(normalizePostReplyTo({ type: 'STORY' })).toBeNull(); // pas d'id
    expect(normalizePostReplyTo({ id: 123, type: 'STORY' })).toBeNull();
  });

  it('complète un snapshot réduit à son identifiant', () => {
    expect(normalizePostReplyTo({ id: 'post-1' })).toEqual({
      id: 'post-1',
      type: 'POST',
      moodEmoji: null,
      previewText: '',
      thumbnailUrl: null,
      reactionCount: 0,
      commentCount: 0,
      shareCount: 0,
      createdAt: new Date(0).toISOString(),
      authorId: null,
      authorName: '',
    });
  });

  it('rend la date et les compteurs persistés tels quels', () => {
    const persisted = { id: 'post-1', createdAt: '2024-05-01T00:00:00.000Z', reactionCount: 10, commentCount: 2, shareCount: 1 };
    expect(normalizePostReplyTo(persisted)).toMatchObject(persisted);
  });
});

describe('postReplyToFromMetadata — lecture depuis le blob metadata', () => {
  it('extrait metadata.postReplyTo', () => {
    const metadata = { postReplyTo: buildPostReplyTo(makePost({ type: 'STATUS', moodEmoji: '🔥' })) };
    expect(postReplyToFromMetadata(metadata)?.moodEmoji).toBe('🔥');
  });

  it('retourne null quand metadata ne porte pas de postReplyTo (ex: call-summary)', () => {
    expect(postReplyToFromMetadata({ callSummary: { direction: 'incoming' } })).toBeNull();
    expect(postReplyToFromMetadata(null)).toBeNull();
    expect(postReplyToFromMetadata({})).toBeNull();
    expect(postReplyToFromMetadata('illisible')).toBeNull();
    expect(postReplyToFromMetadata({ postReplyTo: null })).toBeNull();
    expect(postReplyToFromMetadata({ postReplyTo: { type: 'POST' } })).toBeNull();
  });
});

describe('POST_REPLY_SNAPSHOT_SELECT', () => {
  it('charge tout ce que le snapshot gèle, et ne se modifie pas', () => {
    expect(Object.isFrozen(POST_REPLY_SNAPSHOT_SELECT)).toBe(true);
    expect(POST_REPLY_SNAPSHOT_SELECT).toMatchObject({
      id: true,
      type: true,
      content: true,
      moodEmoji: true,
      reactionCount: true,
      commentCount: true,
      shareCount: true,
      createdAt: true,
      media: { select: { thumbnailUrl: true } },
      author: { select: { id: true, username: true, displayName: true } },
    });
  });
});

describe('buildPostReplyTo — auteur du post cité', () => {
  it('gèle le nom d’affichage de l’auteur', () => {
    const snap = buildPostReplyTo(makePost({ type: 'STATUS', moodEmoji: '❤️' }));
    expect(snap.authorId).toBe('user-1');
    expect(snap.authorName).toBe('Belva Tano');
  });

  it('retombe sur le username quand displayName est absent', () => {
    const snap = buildPostReplyTo(
      makePost({ author: { id: 'user-2', username: 'wnh', displayName: null } })
    );
    expect(snap.authorName).toBe('wnh');
  });

  it('retombe sur le username quand displayName est vide', () => {
    const snap = buildPostReplyTo(
      makePost({ author: { id: 'user-3', username: 'jdoe', displayName: '   ' } })
    );
    expect(snap.authorName).toBe('jdoe');
  });

  it('tolère un post sans auteur chargé', () => {
    const snap = buildPostReplyTo(makePost({ author: null }));
    expect(snap.authorId).toBeNull();
    expect(snap.authorName).toBe('');
  });
});

describe('normalizePostReplyTo — rétro-compatibilité de l’auteur', () => {
  it('accepte un snapshot ANCIEN sans champ auteur sans l’invalider', () => {
    // Les messages déjà en base n'ont pas ces champs. Les rejeter ferait
    // disparaître toutes les citations existantes.
    const legacy = normalizePostReplyTo({
      id: 'post-9',
      type: 'STATUS',
      moodEmoji: '😴',
      previewText: 'en forme',
      thumbnailUrl: null,
      reactionCount: 0,
      commentCount: 0,
      shareCount: 0,
      createdAt: '2026-06-14T10:00:00.000Z',
    });
    expect(legacy).not.toBeNull();
    expect(legacy!.id).toBe('post-9');
    expect(legacy!.authorId).toBeNull();
    expect(legacy!.authorName).toBe('');
  });

  it('relit l’auteur d’un snapshot récent', () => {
    const fresh = normalizePostReplyTo({
      id: 'post-10',
      authorId: 'user-1',
      authorName: 'Belva Tano',
    });
    expect(fresh!.authorId).toBe('user-1');
    expect(fresh!.authorName).toBe('Belva Tano');
  });
});
