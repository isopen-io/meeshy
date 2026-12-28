/**
 * **UNE PAGE DE COMMENTAIRES ET UN FIL DE RÉPONSES TELS QUE LA PASSERELLE LES SERT** (#26655) — relevés
 * de `GET /posts/:postId/comments?limit=20&replies=2` et de `GET …/comments/:commentId/replies?limit=20`, joués sur la
 * route réelle dans le monde de `comments-replies-preview-26655.test.ts` (services/gateway). Comptes et textes fictifs.
 *
 * Une racine sans réponse ne porte pas `repliesPreview` ; une passerelle d'avant n'en pose aucun, le reste de `data`
 * étant identique (`withoutReplyPreviews`, comparé à sa charge relevée sans `replies`).
 */
export const SERVED_POST = '00000000000000000000000a';

/** La racine aux quatre réponses : deux dans l'aperçu, un curseur pour la suite. */
export const LONG_ROOT = '000000000000000000000065';
/** Une racine dont l'aperçu porte l'unique réponse. */
export const SHORT_ROOT = '000000000000000000000068';
/** Une racine sans réponse. */
export const BARE_ROOT = '000000000000000000000067';

export const SERVED_COMMENTS_PAGE = {
  success: true,
  data: [
    {
      id: '000000000000000000000068',
      content: 'texte 104',
      originalLanguage: 'fr',
      translations: null,
      likeCount: 0,
      reactionSummary: null,
      reactionCount: 0,
      effectFlags: 0,
      replyCount: 1,
      parentId: null,
      createdAt: '2026-12-27T09:44:00.000Z',
      metadata: null,
      postId: '00000000000000000000000a',
      author: {
        id: '000000000000000000000003',
        username: 'bob',
        displayName: 'bob',
        avatar: null,
        identityVersion: 'a4598365495a5d20'
      },
      media: [],
      currentUserReactions: [],
      isLikedByMe: false,
      repliesPreview: {
        items: [
          {
            id: '0000000000000000000000dd',
            content: 'texte 221',
            originalLanguage: 'fr',
            translations: null,
            likeCount: 0,
            reactionSummary: null,
            reactionCount: 0,
            effectFlags: 0,
            replyCount: 0,
            parentId: '000000000000000000000068',
            createdAt: '2026-12-27T09:41:00.000Z',
            metadata: null,
            postId: '00000000000000000000000a',
            author: {
              id: '000000000000000000000002',
              username: 'alice',
              displayName: 'alice',
              avatar: null,
              identityVersion: 'ed22ede3b9af0c21'
            },
            media: [],
            currentUserReactions: [],
            isLikedByMe: false
          }
        ],
        hasMore: false,
        nextCursor: null
      }
    },
    {
      id: '000000000000000000000067',
      content: 'texte 103',
      originalLanguage: 'fr',
      translations: null,
      likeCount: 0,
      reactionSummary: null,
      reactionCount: 0,
      effectFlags: 0,
      replyCount: 0,
      parentId: null,
      createdAt: '2026-12-27T09:43:00.000Z',
      metadata: null,
      postId: '00000000000000000000000a',
      author: {
        id: '000000000000000000000002',
        username: 'alice',
        displayName: 'alice',
        avatar: null,
        identityVersion: 'ed22ede3b9af0c21'
      },
      media: [],
      currentUserReactions: [],
      isLikedByMe: false
    },
    {
      id: '000000000000000000000066',
      content: 'texte 102',
      originalLanguage: 'fr',
      translations: null,
      likeCount: 0,
      reactionSummary: null,
      reactionCount: 0,
      effectFlags: 0,
      replyCount: 1,
      parentId: null,
      createdAt: '2026-12-27T09:42:00.000Z',
      metadata: null,
      postId: '00000000000000000000000a',
      author: {
        id: '000000000000000000000002',
        username: 'alice',
        displayName: 'alice',
        avatar: null,
        identityVersion: 'ed22ede3b9af0c21'
      },
      media: [],
      currentUserReactions: [],
      isLikedByMe: false,
      repliesPreview: {
        items: [
          {
            id: '0000000000000000000000d3',
            content: 'texte 211',
            originalLanguage: 'fr',
            translations: null,
            likeCount: 0,
            reactionSummary: null,
            reactionCount: 0,
            effectFlags: 0,
            replyCount: 0,
            parentId: '000000000000000000000066',
            createdAt: '2026-12-27T09:31:00.000Z',
            metadata: null,
            postId: '00000000000000000000000a',
            author: {
              id: '000000000000000000000003',
              username: 'bob',
              displayName: 'bob',
              avatar: null,
              identityVersion: 'a4598365495a5d20'
            },
            media: [],
            currentUserReactions: [],
            isLikedByMe: false
          }
        ],
        hasMore: false,
        nextCursor: null
      }
    },
    {
      id: '000000000000000000000065',
      content: 'texte 101',
      originalLanguage: 'fr',
      translations: null,
      likeCount: 0,
      reactionSummary: null,
      reactionCount: 0,
      effectFlags: 0,
      replyCount: 4,
      parentId: null,
      createdAt: '2026-12-27T09:41:00.000Z',
      metadata: null,
      postId: '00000000000000000000000a',
      author: {
        id: '000000000000000000000002',
        username: 'alice',
        displayName: 'alice',
        avatar: null,
        identityVersion: 'ed22ede3b9af0c21'
      },
      media: [],
      currentUserReactions: [],
      isLikedByMe: false,
      repliesPreview: {
        items: [
          {
            id: '0000000000000000000000c9',
            content: 'salut @bob',
            originalLanguage: 'fr',
            translations: null,
            likeCount: 0,
            reactionSummary: null,
            reactionCount: 0,
            effectFlags: 0,
            replyCount: 0,
            parentId: '000000000000000000000065',
            createdAt: '2026-12-27T09:21:00.000Z',
            metadata: null,
            postId: '00000000000000000000000a',
            author: {
              id: '000000000000000000000002',
              username: 'alice',
              displayName: 'alice',
              avatar: null,
              identityVersion: 'ed22ede3b9af0c21'
            },
            media: [],
            currentUserReactions: [],
            isLikedByMe: false
          },
          {
            id: '0000000000000000000000ca',
            content: 'texte 202',
            originalLanguage: 'fr',
            translations: null,
            likeCount: 0,
            reactionSummary: null,
            reactionCount: 0,
            effectFlags: 0,
            replyCount: 0,
            parentId: '000000000000000000000065',
            createdAt: '2026-12-27T09:22:00.000Z',
            metadata: null,
            postId: '00000000000000000000000a',
            author: {
              id: '000000000000000000000003',
              username: 'bob',
              displayName: 'bob',
              avatar: null,
              identityVersion: 'a4598365495a5d20'
            },
            media: [],
            currentUserReactions: [
              '🔥'
            ],
            isLikedByMe: true
          }
        ],
        hasMore: true,
        nextCursor: 'eyJjcmVhdGVkQXQiOiIyMDI2LTEyLTI3VDA5OjIyOjAwLjAwMFoiLCJpZCI6IjAwMDAwMDAwMDAwMDAwMDAwMDAwMDBjYSJ9'
      }
    }
  ],
  pagination: {
    limit: 20,
    hasMore: false,
    nextCursor: null
  },
  meta: {
    mentionedUsers: [
      {
        userId: '000000000000000000000003',
        username: 'bob',
        displayName: 'Bob',
        avatar: null
      }
    ]
  }
};

export const SERVED_REPLIES_PAGE = {
  success: true,
  data: [
    {
      id: '0000000000000000000000c9',
      content: 'salut @bob',
      originalLanguage: 'fr',
      translations: null,
      likeCount: 0,
      reactionSummary: null,
      reactionCount: 0,
      effectFlags: 0,
      replyCount: 0,
      parentId: '000000000000000000000065',
      createdAt: '2026-12-27T09:21:00.000Z',
      metadata: null,
      postId: '00000000000000000000000a',
      author: {
        id: '000000000000000000000002',
        username: 'alice',
        displayName: 'alice',
        avatar: null,
        identityVersion: 'ed22ede3b9af0c21'
      },
      media: [],
      currentUserReactions: [],
      isLikedByMe: false
    },
    {
      id: '0000000000000000000000ca',
      content: 'texte 202',
      originalLanguage: 'fr',
      translations: null,
      likeCount: 0,
      reactionSummary: null,
      reactionCount: 0,
      effectFlags: 0,
      replyCount: 0,
      parentId: '000000000000000000000065',
      createdAt: '2026-12-27T09:22:00.000Z',
      metadata: null,
      postId: '00000000000000000000000a',
      author: {
        id: '000000000000000000000003',
        username: 'bob',
        displayName: 'bob',
        avatar: null,
        identityVersion: 'a4598365495a5d20'
      },
      media: [],
      currentUserReactions: [
        '🔥'
      ],
      isLikedByMe: true
    },
    {
      id: '0000000000000000000000cb',
      content: 'ici',
      originalLanguage: 'fr',
      translations: null,
      likeCount: 0,
      reactionSummary: null,
      reactionCount: 0,
      effectFlags: 0,
      replyCount: 0,
      parentId: '000000000000000000000065',
      createdAt: '2026-12-27T09:23:00.000Z',
      metadata: {
        location: {
          latitude: 48.85,
          longitude: 2.35
        }
      },
      postId: '00000000000000000000000a',
      author: {
        id: '000000000000000000000002',
        username: 'alice',
        displayName: 'alice',
        avatar: null,
        identityVersion: 'ed22ede3b9af0c21'
      },
      media: [],
      currentUserReactions: [],
      isLikedByMe: false,
      location: {
        latitude: 48.85,
        longitude: 2.35,
        name: null,
        address: null,
        category: null
      }
    },
    {
      id: '0000000000000000000000cc',
      content: 'texte 204',
      originalLanguage: 'fr',
      translations: null,
      likeCount: 0,
      reactionSummary: null,
      reactionCount: 0,
      effectFlags: 0,
      replyCount: 0,
      parentId: '000000000000000000000065',
      createdAt: '2026-12-27T09:24:00.000Z',
      metadata: null,
      postId: '00000000000000000000000a',
      author: {
        id: '000000000000000000000002',
        username: 'alice',
        displayName: 'alice',
        avatar: null,
        identityVersion: 'ed22ede3b9af0c21'
      },
      media: [],
      currentUserReactions: [],
      isLikedByMe: false
    }
  ],
  pagination: {
    limit: 20,
    hasMore: false,
    nextCursor: null
  },
  meta: {
    mentionedUsers: [
      {
        userId: '000000000000000000000003',
        username: 'bob',
        displayName: 'Bob',
        avatar: null
      }
    ]
  }
};

export const withoutReplyPreviews = <TRoot extends object>({ data, ...envelope }: { readonly data: readonly TRoot[] }) => ({
  ...envelope,
  data: data.map((root) => Object.fromEntries(Object.entries(root).filter(([key]) => key !== 'repliesPreview'))),
});
