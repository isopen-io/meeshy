import {
  authorSelect,
  postAuthorSelect,
  storyAuthorSelect,
  mediaSelect,
  mediaInclude,
  commentMediaInclude,
  commentsPreviewInclude,
  repostOfInclude,
  postInclude,
  postMentionInclude,
  postScalarSelect,
  storyPostInclude,
} from '../postIncludes';

describe('posts/postIncludes — canonical shared selects', () => {
  describe('authorSelect', () => {
    it('exposes exactly the public author identity fields', () => {
      expect(Object.keys(authorSelect).sort()).toEqual(
        ['avatar', 'displayName', 'id', 'username'].sort(),
      );
      expect(authorSelect).toEqual({
        id: true,
        username: true,
        displayName: true,
        avatar: true,
      });
    });
  });

  describe('storyAuthorSelect', () => {
    it("inclut banner pour que l'interstitiel d'identité soit complet sans résolution paresseuse", () => {
      expect(storyAuthorSelect).toHaveProperty('banner', true);
    });

    it('reste un sur-ensemble de authorSelect', () => {
      for (const key of Object.keys(authorSelect)) {
        expect(storyAuthorSelect).toHaveProperty(key);
      }
    });

    it('conserve la présence déjà embarquée', () => {
      expect(storyAuthorSelect).toHaveProperty('isOnline', true);
      expect(storyAuthorSelect).toHaveProperty('lastActiveAt', true);
    });
  });

  describe('mediaSelect — Prisme Linguistique guarantees', () => {
    it('includes the four Prisme Linguistique fields', () => {
      // These MUST be present on every Post media response; their absence
      // is the bug R1 fixed in PostFeedService — covering it here prevents
      // a future contributor from silently re-introducing the drift.
      expect(mediaSelect).toEqual(
        expect.objectContaining({
          language: true,
          variantOf: true,
          transcription: true,
          translations: true,
        }),
      );
    });

    it('keeps the canonical file + display fields', () => {
      expect(mediaSelect).toEqual(
        expect.objectContaining({
          id: true,
          fileName: true,
          originalName: true,
          mimeType: true,
          fileSize: true,
          fileUrl: true,
          width: true,
          height: true,
          thumbnailUrl: true,
          thumbHash: true,
          duration: true,
          order: true,
          caption: true,
          alt: true,
        }),
      );
    });

    it('selects every documented field — guards against silent omission', () => {
      const expectedKeys = [
        'id',
        'fileName',
        'originalName',
        'mimeType',
        'fileSize',
        'fileUrl',
        'width',
        'height',
        'thumbnailUrl',
        'thumbHash',
        'imageVariants',
        'avifVariants',
        'renditions',
        'processingState',
        'lensSlug',
        'duration',
        'order',
        'caption',
        'alt',
        'captionLanguage',
        'captionTranslations',
        'altLanguage',
        'altTranslations',
        'language',
        'variantOf',
        'transcription',
        'translations',
        // #21810 — la nature d'un son voyage avec le média de publication,
        // de commentaire, de réel et de repartage.
        'audioKind',
      ];
      expect(Object.keys(mediaSelect).sort()).toEqual(expectedKeys.sort());
    });

    it('exposes audioKind (#21810) — un fichier son posté garde sa forme, comme en conversation', () => {
      expect(mediaSelect).toEqual(expect.objectContaining({ audioKind: true }));
    });

    it('exposes lensSlug (#11327) — le crédit « Lens par X » voyage avec le média de story/post', () => {
      expect(mediaSelect).toEqual(expect.objectContaining({ lensSlug: true }));
    });

    it('exposes the caption translation fields (#6280) — distinct from the audio-track translations', () => {
      expect(mediaSelect).toEqual(
        expect.objectContaining({
          captionLanguage: true,
          captionTranslations: true,
        }),
      );
    });

    it('exposes the alt-text translation fields (#6737) — distinct from the caption translations', () => {
      expect(mediaSelect).toEqual(
        expect.objectContaining({
          altLanguage: true,
          altTranslations: true,
        }),
      );
    });
  });

  describe('mediaInclude', () => {
    it('binds mediaSelect with ascending order', () => {
      expect(mediaInclude).toEqual({
        select: mediaSelect,
        orderBy: { order: 'asc' },
      });
    });
  });

  describe('commentsPreviewInclude — legacy MongoDB compat', () => {
    it('uses OR isSet:false to surface comments missing the parentId field', () => {
      // MongoDB documents created before parentId was added to the schema have
      // no parentId field at all — a bare `parentId: null` filter excludes them.
      // PostAudioService used to drop the OR clause, silently filtering them
      // out of the `post:updated` broadcast. The shared shape MUST keep both.
      expect(commentsPreviewInclude.where).toEqual({
        // Live comments have NO `deletedAt` key on MongoDB — match on isSet,
        // not a bare null (which silently drops every undeleted comment).
        deletedAt: { isSet: false },
        OR: [{ parentId: null }, { parentId: { isSet: false } }],
      });
    });

    it('takes 3 top-liked comments per post', () => {
      expect(commentsPreviewInclude.take).toBe(3);
      expect(commentsPreviewInclude.orderBy).toEqual({ likeCount: 'desc' });
    });

    it('includes author identity on every comment preview', () => {
      expect(commentsPreviewInclude.select.author).toEqual({ select: postAuthorSelect });
    });

    it('surfaces translations + originalLanguage so the Prisme resolver can render', () => {
      expect(commentsPreviewInclude.select).toEqual(
        expect.objectContaining({
          originalLanguage: true,
          translations: true,
        }),
      );
    });

    it('selects metadata so a geotagged comment keeps its location in the embedded preview', () => {
      // Sans `metadata` ici, un commentaire portant `metadata.location` montre sa
      // position dans la liste complète (GET .../comments) mais PAS dans l'aperçu
      // des 3 commentaires embarqué sur le post lui-même — la position "disparaît"
      // selon la surface consultée.
      expect(commentsPreviewInclude.select.metadata).toBe(true);
    });

    it('embeds the comment media preview so a comment attachment survives reload', () => {
      // The comments-with-media bug: a comment attachment (image/video/audio,
      // incl. its transcription + per-language TTS variants) showed live (via
      // the comment:added / comment:media-updated socket payloads, which DO
      // carry media) but vanished on reload, because the post-embedded comment
      // preview — the ONLY source the feed/reels comments sheet reads for
      // top-level comments — dropped the media relation. It also stripped media
      // from the post:updated broadcast contacts receive. Reuse the canonical
      // commentMediaInclude so the preview decodes identically to getComments.
      expect(commentsPreviewInclude.select.media).toBe(commentMediaInclude);
    });
  });

  describe('repostOfInclude — Prisme on reposts', () => {
    it('includes originalLanguage + translations on the reposted post', () => {
      // PostAudioService used to drop these — see R3. Reposts then rendered
      // only in the source language, breaking translation for every user
      // whose preferred language differed from the original.
      expect(repostOfInclude.select).toEqual(
        expect.objectContaining({
          originalLanguage: true,
          translations: true,
        }),
      );
    });

    it('embeds the canonical mediaInclude (Prisme on attached media too)', () => {
      expect(repostOfInclude.select.media).toBe(mediaInclude);
    });

    it('selects metadata so a geotagged original keeps its location on the repost', () => {
      // Sans `metadata` ici, `hoistLocationDeep` n'a rien à hisser sur
      // `repostOf` : le repost perd la position de l'original (lot 2,
      // clos 2026-07-30). Même porte que `commentsPreviewInclude.metadata`.
      expect(repostOfInclude.select.metadata).toBe(true);
    });

    it('exposes the full set of repost preview fields', () => {
      expect(Object.keys(repostOfInclude.select).sort()).toEqual(
        [
          'id',
          'type',
          'content',
          'originalLanguage',
          'translations',
          'storyEffects',
          'audioUrl',
          'moodEmoji',
          'originalRepostOfId',
          'author',
          'media',
          'createdAt',
          'likeCount',
          'commentCount',
          // #16541 — un original fermé ferme ses republications : le client le lit ici.
          'commentsDisabled',
          'allowKeeping',
          'metadata',
          'viewCount',
          'repostCount',
          'shareCount',
          'bookmarkCount',
          'impressionCount',
          // Les références du post ORIGINAL. Sans elles, `repostOf.mentions`
          // valait toujours `undefined` et le client retombait sur sa regex
          // locale pour linkifier le texte CITÉ — le lien mort vers un profil
          // inexistant que la validation serveur existe pour supprimer.
          // La forme partagée est verrouillée par `repostReferenceInclude.test.ts`.
          'postMentions',
          // #10315 — lus pour décider si l'original se sert encore, retirés par la projection.
          'visibility',
          'moderationHiddenAt',
          'deletedAt',
          // #16894 — l'auteur d'ORIGINE d'une copie décide du blocage, retiré par la projection.
          'snapshotAuthorId',
        ].sort(),
      );
    });

    it("selects the original's reach counters — sans eux, aucune UI ne peut afficher les vues/reposts/partages/favoris de l'original (chantier reposts cohérents, tâche 1)", () => {
      expect(repostOfInclude.select).toEqual(
        expect.objectContaining({
          viewCount: true,
          repostCount: true,
          shareCount: true,
          bookmarkCount: true,
          impressionCount: true,
        }),
      );
    });
  });

  describe('postMentionInclude — références visibles seulement', () => {
    // Piège Prisma-Mongo : `{ display: { not: 'SILENT' } }` ne matche PAS une
    // ligne où le champ est ABSENT — soit toutes celles écrites avant le
    // discriminant, qui se lisent pourtant INLINE et doivent apparaître.
    it('retient les trois modes visibles ET les lignes sans mode', () => {
      expect(postMentionInclude.where).toEqual({
        OR: [
          { display: { in: ['INLINE', 'PINNED', 'NOTE'] } },
          { display: { isSet: false } },
          { display: null },
        ],
      });
    });

    it('charge le mode et le profil de la personne référencée', () => {
      expect(postMentionInclude.select).toEqual({
        display: true,
        mentionedUser: { select: authorSelect },
      });
    });
  });

  describe('postScalarSelect — every Post scalar EXCEPT storyViews (#4791)', () => {
    // `GET /posts/:id/views` (routes/posts/interactions.ts) reserves the
    // embedded viewer list to the post's author, 403-ing every other reader.
    // Before this select existed, `postInclude` was a `Prisma.PostInclude` —
    // and Prisma returns EVERY scalar of a model under `include`, so
    // `storyViews` travelled to every reader of a post through the feed,
    // hashtag search, nearby, reposts, comments-attached posts — anywhere
    // `postInclude` was used — regardless of the dedicated route's 403.
    it('never selects storyViews', () => {
      expect(postScalarSelect).not.toHaveProperty('storyViews');
      expect(Object.keys(postScalarSelect)).not.toContain('storyViews');
    });

    it('selects the documented reach counters and content fields', () => {
      expect(postScalarSelect).toEqual(
        expect.objectContaining({
          id: true,
          content: true,
          type: true,
          visibility: true,
          originalLanguage: true,
          translations: true,
          likeCount: true,
          commentCount: true,
          viewCount: true,
          createdAt: true,
          updatedAt: true,
        }),
      );
    });
  });

  describe('postInclude — canonical hydration', () => {
    // La relation s'appelle `postMentions` (le schéma nomme
    // `Post.postMentions`) ; la clé EXPOSÉE au client reste `mentions`, via le
    // remappage `withMentions`.
    it('composes every Post scalar (minus storyViews) with the five shared relation blocks', () => {
      expect(postInclude).toEqual({
        ...postScalarSelect,
        author: { select: postAuthorSelect },
        media: mediaInclude,
        comments: commentsPreviewInclude,
        repostOf: repostOfInclude,
        postMentions: postMentionInclude,
      });
    });

    // The confidentiality guard itself: it's this shape — passed as `select:`,
    // never `include:` — that every consumer (PostService, PostFeedService,
    // PostAudioService, the feed/hashtag/nearby routes...) sends to Prisma.
    // A `select` is the only Prisma shape that CAN express "every scalar
    // except one" — an `include` cannot, it always returns every scalar of
    // the model regardless of what relations it names.
    it('never serves storyViews to a generic post reader', () => {
      expect(postInclude).not.toHaveProperty('storyViews');
    });
  });

  describe('storyPostInclude — story-scoped hydration', () => {
    it('inherits the storyViews omission from postInclude', () => {
      expect(storyPostInclude).not.toHaveProperty('storyViews');
    });

    it('swaps in the presence-carrying author shape only', () => {
      expect(storyPostInclude).toEqual({
        ...postInclude,
        author: { select: storyAuthorSelect },
      });
    });
  });
});
