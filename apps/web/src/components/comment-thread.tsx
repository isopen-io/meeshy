import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useStore } from 'zustand/react';

import { CommentComposer, type CommentComposerResult, type CommentSendScale, type CommentUploadReport } from '@/components/comment-composer';
import { CommentImagePortal } from '@/components/comment-image-sheet-lazy';
import { quickExportOffered } from '@/lib/export/quick-export';
import { CommentList } from '@/components/comment-list';
import { LiveAnnouncement } from '@/components/live-announcement';
import { useLiveAnnouncer } from '@/lib/view/use-live-announcer';
import { CommentReplies } from '@/components/comment-replies';
import type { CommentGestureHandlers } from '@/components/comment-row';
import { findCardPost } from '@/lib/api/card-caches';
import type { CommentGestureFailure, CommentGestureRequest } from '@/lib/api/comment-gestures';
import type { FeedPost } from '@/lib/api/feed-pages';
import { commentAction, commentGestureAction, loadCommentRepliesAction, replayCommentsAction, reportCommentAction, transcribeCommentVoiceAction, useComments } from '@/lib/api/query';
import type { PickedSticker } from '@/components/composer-sticker-sheet';
import type { PostMediaUploadResult } from '@/lib/api/post-media-upload';
import { flattenCommentPages, type CommentInfiniteData, type CommentStickerSend, type PostComment } from '@/lib/api/publication-comments';
import { appQueryClient } from '@/lib/api/query-client';
import { commentDrafts, type CommentDraft } from '@/lib/comments/comment-draft';
import { browserCommentUploadFor, forgetUploadedCommentMedia, uploadCommentMedia, type CommentMediaUpload } from '@/lib/comments/comment-media';
import { unsentComments, unsentOf } from '@/lib/comments/unsent-comments';
import { composingPostOf, postCommentImagingOf, storyCommentSupportOf } from '@/lib/export/composed-comment-card';
import { commentInteractionOf, commentNegativeOf, interactionOf } from '@/lib/telemetry/card-context';
import { commentTapOf } from '@/lib/telemetry/content-taps';
import { readingTelemetry } from '@/lib/view/reading-telemetry';
import { chosenLanguages } from '@/lib/feed/content-translation';
import { resolveFeedText } from '@/lib/feed/text';
import { translationChoiceStore } from '@/lib/translation/choices';
import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { useOnline } from '@/lib/net/online';
import type { PendingAttachment } from '@/lib/send/attachments';
import type { StoryPlaybackStory } from '@/lib/stories/playback';
import type { CommentsComposerPresence } from '@/lib/view/comments-zone';
import { copyPlainText } from '@/lib/view/copy-text';
import type { CommentReplyTarget } from '@/lib/view/comment-reply-target';
import { moderatesPlatformContent } from '@/lib/view/content-removal';
import { useMentionSource } from '@/lib/view/mention-source';
import { useMinute } from '@/lib/view/use-minute';
import { useServedGlobalRole } from '@/lib/view/use-admin-access';
import { commentScaleFlagsOf } from '@/lib/view/comment-text-scale';
import { useCommentsClosed } from '@/lib/view/use-comments-closed';
import { useDisplayLanguages } from '@/lib/view/use-display-languages';
import { useViewer } from '@/lib/view/use-viewer';
import type { CommentImageRequest } from '@/routes/comment-image-sheet';

/**
 * **LE FIL DE COMMENTAIRES, MONTÉ** — la liste (`comment-list.tsx`), son
 * composeur (`comment-composer.tsx`) et la requête, réunis en UNE surface que
 * ses DEUX hôtes partagent : le détail d'une publication (`routes/post.tsx`)
 * et le lecteur de stories. Une story EST une publication éphémère : elle
 * porte le même fil, sur la même route, avec le même cache — deux
 * implémentations auraient divergé au premier ajustement (la leçon des trois
 * familles de résolveurs, CLAUDE.md § Prisme).
 *
 * `tone` ne change QUE l'encre : la scène d'une story est peinte par son
 * contenu, jamais par le thème, donc le fil qui s'y pose vit sur du blanc
 * franc. La DISPOSITION, la hiérarchie et les gestes sont identiques des deux
 * côtés — c'est le sens de D-1.
 */
export type CommentThreadProps = {
  readonly postId: string;
  /** `false` tant que l'hôte n'a pas ouvert le fil — une story qui se lit ne
   * charge pas les commentaires qu'on ne regarde pas. */
  readonly enabled?: boolean;
  readonly tone?: 'onLight' | 'onDark';
  /**
   * **LE FIL MONTÉ EN FEUILLE SUR UN LECTEUR** (#8643) — la feuille veut
   * savoir quand on écrit (`onWritingChange`), replier la saisie après un
   * envoi réussi (`foldOnSend`), et retirer la liste pendant qu'on écrit
   * (`listHidden`) : la scène réduite prend sa place au-dessus du composeur.
   */
  readonly onWritingChange?: (writing: boolean) => void;
  readonly foldOnSend?: boolean;
  readonly listHidden?: boolean;
  /**
   * **LA PRÉSENCE DU COMPOSEUR** (#9894) — absent (visiteur anonyme), replié
   * en bulle, ou visible : le lecteur de stories en fait monter sa zone de
   * commentaires (`lib/view/comments-zone.ts`).
   */
  readonly onComposerChange?: (presence: CommentsComposerPresence) => void;
  /** Le téléversement d'une photo ou d'une vidéo jointe (#9167) — injectable
   * pour les témoins ; la production monte en TUS, contexte `comment`. */
  readonly uploadMedia?: CommentMediaUpload;
  /**
   * **LA STORY QUE LE LECTEUR JOUE** (#13922, jumelle de `story:` dans
   * `CommentMoreMenu` iOS) — aucune caisse de cartes ne la porte : sans elle,
   * « Imager » un de ses commentaires ne composerait pas la carte autour
   * de son visuel.
   */
  readonly story?: StoryPlaybackStory;
  /** L'emplacement épinglé de la saisie, hors du défilement de l'hôte ; `null` tant qu'il n'est pas monté. Absent ⇒ sous la liste. */
  readonly composerSlot?: HTMLElement | null;
  readonly noticeSlot?: HTMLElement | null;
};

export function CommentThread({
  postId,
  enabled = true,
  tone = 'onLight',
  onWritingChange,
  foldOnSend = false,
  listHidden = false,
  onComposerChange,
  uploadMedia: injectedUpload,
  story,
  composerSlot,
  noticeSlot,
}: CommentThreadProps) {
  const language = currentInterfaceLanguage();
  const online = useOnline();
  const displayLanguages = useDisplayLanguages();
  const minute = useMinute();
  const viewer = useViewer();
  const query = useComments(postId, { enabled });
  /**
   * **LES COMMENTAIRES FERMÉS** (#16541) — ce que les caisses en savent (servi,
   * réglé, diffusé), ou ce qu'un envoi ou une modification vient d'apprendre (`403
   * COMMENTS_DISABLED`) pour une publication qu'aucune caisse ne tient. Le fil
   * reste LISIBLE ; seule l'écriture se retire, et la surface le DIT.
   */
  const servedClosed = useCommentsClosed(postId);
  const [refusedFor, setRefusedFor] = useState<string | null>(null);
  const closed = servedClosed || refusedFor === postId;

  /**
   * CE QUI ATTEND SON ENVOI (#9743) — les commentaires de CE lecteur dont la
   * création n'a pas abouti. Une relecture de la liste efface leur rangée
   * provisoire du cache : elle est reposée ici, en tête, tant qu'ils attendent.
   */
  const scope = viewer.id === null ? null : `u_${viewer.id}`;
  const held = useStore(unsentComments, (state) => state.entries);
  /* Le téléversement est LIÉ au lecteur qui écrit : il s'arrête si la session change. */
  const uploadMedia = useMemo<CommentMediaUpload>(() => injectedUpload ?? browserCommentUploadFor(scope ?? ''), [injectedUpload, scope]);
  const waiting = useMemo(() => (scope === null ? [] : unsentOf({ entries: held }, scope, postId)), [held, scope, postId]);
  const comments = useMemo(() => {
    /* L'attente d'un AUTRE compte n'est ni montrée ni rejouée ici : sa rangée
       provisoire, si le cache la porte encore, est retirée de ce qu'on rend. */
    const foreign = new Set(held.filter((entry) => entry.scope !== scope).map((entry) => entry.tempId));
    const all = flattenCommentPages(query.data as CommentInfiniteData | undefined);
    const served = foreign.size === 0 ? all : all.filter((comment) => !foreign.has(comment.id));
    const known = new Set(served.map((comment) => comment.id));
    const missing = waiting.filter((entry) => entry.parentId === undefined && !known.has(entry.tempId)).map((entry) => entry.row);
    return missing.length === 0 ? served : [...missing.reverse(), ...served];
  }, [query.data, waiting, held, scope]);

  /* LE REJEU part à l'ouverture du fil et au RETOUR du réseau — jamais en
     boucle sur un échec : la rangée garde alors son « Réessayer ». */
  const replay = useCallback(() => {
    if (scope === null) return;
    if (unsentOf(unsentComments.getState(), scope, postId).some((entry) => entry.state === 'unsent')) void replayCommentsAction(scope, postId);
  }, [scope, postId]);
  useEffect(() => {
    if (online && enabled) replay();
  }, [online, enabled, replay]);

  /* LE BROUILLON (#9743) — texte et pièces de ce lecteur sur cette publication. */
  const draft = useMemo(() => (scope === null ? undefined : commentDrafts.get(scope, postId)), [scope, postId]);
  const keepDraft = useCallback(
    (next: CommentDraft) => {
      if (scope !== null) commentDrafts.set(scope, postId, next);
    },
    [scope, postId],
  );

  /**
   * LES PARTICIPANTS D'UNE PUBLICATION (#7846) — son auteur, puis ceux qui
   * la commentent, le plus récent d'abord ; la recherche distante interroge
   * `contextType=post`. L'auteur vient de la carte déjà en cache (fil,
   * détail) : rien n'est chargé pour le connaître.
   */
  const people = useMemo(() => {
    const author = findCardPost(appQueryClient, postId)?.author;
    const commenters = [...comments].reverse().map((comment) => comment.author);
    return author === undefined || author === null ? commenters : [author, ...commenters];
  }, [postId, comments]);
  const mentionSource = useMentionSource({ postId, people });

  /* `minute` réévalue `new Date()` — même motif que le fil : une seule
     horloge par minute, jamais un `new Date()` par rangée à chaque rendu. */
  const now = useMemo(() => new Date(), [minute]);

  /**
   * **À QUI L'ON RÉPOND** (#8583) — posé par le glissé d'une rangée ou son
   * bouton « Répondre », lu par le composeur (bandeau, focus, @mention) et
   * envoyé avec le texte. Il vit ICI parce que la liste et le composeur sont
   * frères : c'est leur hôte commun qui les relie.
   */
  const [replyTarget, setReplyTarget] = useState<CommentReplyTarget | null>(null);
  /**
   * « IMAGER » UN COMMENTAIRE (#8693) — une réponse cite sa racine, dans le
   * texte que le lecteur y lit (le Prisme des commentaires, `resolveFeedText`).
   */
  const [imaging, setImaging] = useState<CommentImageRequest | null>(null);
  const languagesOf = (comment: PostComment) =>
    chosenLanguages(translationChoiceStore.getState().byContent.get(comment.id), comment.originalLanguage, displayLanguages);
  const servedOf = (comment: PostComment) => ({
    comment,
    servedText: resolveFeedText({ preferredLanguages: languagesOf(comment), originalLanguage: comment.originalLanguage, translations: comment.translations, content: comment.content }).text,
  });
  const rootOf = (comment: PostComment): PostComment | undefined =>
    typeof comment.parentId === 'string' ? comments.find((candidate) => candidate.id === comment.parentId) : undefined;
  /* Un vocal part dans la piste de son texte servi ; la rangée qui montre l'ORIGINAL garde son vocal original (`readerLanguages: null`). */
  const imageRequestOf = (comment: PostComment, servedText: string, showsOriginal = false, quick = false): CommentImageRequest => {
    const root = rootOf(comment);
    return { comment, servedText, parent: root === undefined ? null : servedOf(root), readerLanguages: showsOriginal ? null : languagesOf(comment), ...(quick ? { quick } : {}) };
  };
  /**
   * « IMAGER » UN COMMENTAIRE DE POST (#9687, jumelle de #9686) — l'atelier
   * s'ouvre TOUT DE SUITE sur la composition par défaut (post + commentaire,
   * ou le fil jusqu'à la réponse), et le fil reçoit les réponses de la racine
   * dès qu'elles sont lues (celles de la caisse si le fil est déplié). Le
   * support est la story que le lecteur joue, sinon la carte d'une caisse ;
   * connu, il compose toujours (`composingPostOf`), comme iOS.
   */
  /* Lu une fois par lot de commentaires, jamais par rangée : la recherche traverse toutes les caisses de cartes. */
  const composingPost = useMemo(
    () => composingPostOf(story !== undefined && story.id === postId ? storyCommentSupportOf(story) : findCardPost(appQueryClient, postId)),
    [postId, comments, story],
  );
  const viewerOfCard = { id: viewer.id ?? '', displayName: viewer.displayName };
  const imageComposed = (post: FeedPost, comment: PostComment, servedText: string, showsOriginal: boolean, quick: boolean) => {
    const root = rootOf(comment);
    const composition = { post, thread: root === undefined ? [] : [root], readerLanguages: displayLanguages, viewer: viewerOfCard };
    const request: CommentImageRequest = { ...imageRequestOf(comment, servedText, showsOriginal, quick), composition };
    setImaging(request);
    if (root === undefined) return;
    void loadCommentRepliesAction(postId, root.id).then((replies) =>
      setImaging((current) => (current === request ? { ...request, composition: { ...composition, thread: [root, ...replies] } } : current)),
    );
  };
  /* `composed` : la carte composée ; `alone` : le fil n'est pas chargé, la carte du commentaire seul (`null` côté menu : sa propre règle). */
  const postImagingOf = (post: FeedPost, comment: PostComment, servedText: string) => {
    const root = rootOf(comment);
    return postCommentImagingOf({ post, target: comment, targetText: servedText, thread: root === undefined ? [] : [root], readerLanguages: displayLanguages, viewer: viewerOfCard });
  };
  const postImageableOf = (comment: PostComment, servedText: string): boolean | null => {
    const post = composingPost;
    if (post === null) return null;
    const imaging = postImagingOf(post, comment, servedText);
    return imaging === 'alone' ? null : imaging === 'composed';
  };
  /**
   * « IMAGER AVEC LES RÉPONSES » (#8734) — l'atelier s'ouvre TOUT DE SUITE sur
   * la racine seule, puis la carte reçoit ses réponses dès qu'elles sont là :
   * celles de la caisse si le fil est déplié, sinon une lecture de leur
   * première page. Une lecture ratée laisse la carte sans elles — jamais
   * d'attente muette avant l'atelier.
   */
  const imageWithReplies = (comment: PostComment, servedText: string, showsOriginal: boolean) => {
    const request = imageRequestOf(comment, servedText, showsOriginal);
    setImaging(request);
    void loadCommentRepliesAction(postId, comment.id).then((replies) =>
      setImaging((current) => (current === request ? { ...request, replies: replies.map(servedOf) } : current)),
    );
  };

  /** « IMAGER RAPIDE » (#25596) : la carte part au format par défaut s'il existe, sinon l'atelier s'ouvre comme au toucher. */
  const imageComment = (comment: PostComment, servedText: string, options: { readonly withReplies: boolean; readonly showsOriginal?: boolean; readonly quick?: boolean }) => {
    const post = composingPost;
    const showsOriginal = options.showsOriginal === true;
    const quick = options.quick === true;
    if (post !== null && postImagingOf(post, comment, servedText) === 'composed') imageComposed(post, comment, servedText, showsOriginal, quick);
    else if (options.withReplies) imageWithReplies(comment, servedText, showsOriginal);
    else setImaging(imageRequestOf(comment, servedText, showsOriginal, quick));
  };

  /**
   * LES ISSUES DU MENU « … » (#8734) — « Texte copié », « Signalement
   * envoyé »… s'ANNONCENT : la rangée n'a pas de région vivante, et un geste
   * sans effet visible ne se tait pas.
   */
  const notice = useLiveAnnouncer();
  const say = (key: 'feed.post.copied' | 'feed.post.copy_failed' | 'report.done' | 'report.throttled' | 'report.failed') =>
    notice.announce(translate(currentInterfaceLanguage(), key), key === 'feed.post.copied' || key === 'report.done' ? 'neutral' : 'error');
  /** LES RACINES DÉPLIÉES — une réponse qu'on vient de poser déplie la sienne, pour qu'elle se VOIE. */
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const toggleReplies = useCallback((rootId: string) => {
    setExpanded((current) =>
      current.has(rootId) ? new Set([...current].filter((id) => id !== rootId)) : new Set([...current, rootId]),
    );
  }, []);

  /**
   * LE DÉPART D'UN COMMENTAIRE — texte, médias déjà téléversés, sticker
   * (#9167, #9318) : la MÊME porte pour le composeur et pour la feuille de
   * stickers, donc la même cible de réponse et le même dépliage.
   */
  const deliver = useCallback(
    async (outgoing: {
      readonly content: string;
      readonly media: readonly PostMediaUploadResult[];
      readonly sticker?: CommentStickerSend;
      readonly pieces?: readonly PendingAttachment[];
      readonly effectFlags?: number;
    }): Promise<CommentComposerResult> => {
      const target = replyTarget;
      const sending = commentAction({
        postId,
        content: outgoing.content,
        media: outgoing.media,
        ...(outgoing.sticker === undefined ? {} : { sticker: outgoing.sticker }),
        ...(outgoing.pieces === undefined ? {} : { pieces: outgoing.pieces }),
        ...(outgoing.effectFlags === undefined ? {} : { effectFlags: outgoing.effectFlags }),
        ...(target === null ? {} : { parentId: target.rootId }),
        author: {
          id: viewer.id ?? '',
          displayName: viewer.displayName,
          ...(viewer.handle === null ? {} : { username: viewer.handle }),
          ...(viewer.avatar === undefined ? {} : { avatar: viewer.avatar }),
        },
        /* La langue d'INTERFACE est la meilleure approximation de la langue
           d'écriture que ce client ait — la passerelle la détecte à défaut
           (`CreateCommentSchema.originalLanguage`, « optional — when omitted
           the translation pipeline detects the language »). L'envoyer évite
           une détection sur un texte court, où elle se trompe le plus. */
        originalLanguage: language,
      });
      /* DÉPLIÉE APRÈS la pose optimiste (synchrone, avant le premier appel
         réseau) : la racine s'ouvre sur une caisse qui porte déjà la réponse. */
      if (target !== null) setExpanded((current) => (current.has(target.rootId) ? current : new Set([...current, target.rootId])));
      const result = await sending;
      /* CONFIRMÉ seulement (#10502) : un avis (hors ligne, non confirmé) n'a pas encore abouti. */
      if (result.ok && result.notice === undefined) readingTelemetry.recordV2(interactionOf(postId, 'comment_submit'));
      if (result.ok && target !== null) setReplyTarget((current) => (current === target ? null : current));
      if (!result.ok && result.message === 'comments.closed') setRefusedFor(postId);
      return result.ok
        ? { ok: true, ...(result.notice === undefined ? {} : { message: result.notice }) }
        : { ok: false, message: result.message, ...(result.dailyLimit === undefined ? {} : { dailyLimit: result.dailyLimit }) };
    },
    [postId, viewer.id, viewer.displayName, viewer.handle, viewer.avatar, language, replyTarget],
  );

  const onSend = useCallback(
    async (content: string, pending: readonly PendingAttachment[], report: CommentUploadReport, sent?: CommentSendScale): Promise<CommentComposerResult> => {
      /* LES PIÈCES MONTENT D'ABORD (#9167, miroir `CommentMediaUploader`) :
         `attachmentIds` ne porte que des `PostMedia` déjà téléversés. Une
         seule refusée et rien ne part — le composeur rend texte et pièces. */
      /* EN VOL, le brouillon est VIDE (#9743) : la feuille fermée puis rouverte
         pendant la montée ne repropose pas ce qui est en train de partir. Un
         échec le REND, texte et pièces, que le composeur soit encore là ou non. */
      keepDraft({ text: '', pending: [] });
      const uploaded = pending.length === 0 ? { ok: true as const, media: [] } : await uploadCommentMedia(pending, uploadMedia, { report, ...(scope === null ? {} : { owner: scope }) });
      const result: CommentComposerResult = uploaded.ok ? await deliver({ content, media: uploaded.media, pieces: pending, ...commentScaleFlagsOf(sent) }) : { ok: false, message: 'comments.media.upload_failed' };
      /* Montées puis REFUSÉES pour de bon : ces pièces ne sont plus tenues pour « déjà sur le serveur ». */
      if (!result.ok && uploaded.ok) forgetUploadedCommentMedia(pending);
      if (!result.ok) keepDraft({ text: content, pending });
      return result;
    },
    [uploadMedia, deliver, keepDraft],
  );

  /**
   * LE STICKER, SEUL OU AVEC SON TEXTE (#9318, la forme de #9080 ; #23514) —
   * son image monte en `PostMedia` (contexte `comment`), puis le descripteur,
   * l'image et le texte du champ partent ensemble ; `commentStickerOf` relira
   * l'image au premier rang.
   */
  const onSendSticker = useCallback(
    async ({ file, sticker }: PickedSticker, content: string): Promise<CommentComposerResult> => {
      const picture = await uploadMedia(file);
      if (!picture.ok) return { ok: false, message: 'comments.media.upload_failed' };
      return deliver({ content, media: [], sticker: { sticker, picture: picture.data } });
    },
    [uploadMedia, deliver],
  );

  /**
   * L'ÉCHEC D'UN GESTE VIT ICI, PAR RANGÉE — la liste ne charge rien (son
   * contrat) et la rangée ne connaît pas le réseau. On garde la REQUÊTE, pas
   * seulement son message : « Réessayer » rejoue EXACTEMENT le geste refusé,
   * sans que la rangée ait à se souvenir duquel il s'agissait.
   *
   * ET IL N'Y A PLUS DE LIGNE GRISE GLOBALE (revue-correction #7135, défaut
   * majeur 1) : une issue passagère s'annonçait au BAS DU FIL, loin de la
   * rangée concernée et sans aucune prise, pendant que le rejeu s'offrait sur
   * la rangée pour les seuls refus qui ne peuvent pas aboutir. Tout ce qui
   * arrive à une rangée s'affiche désormais SUR elle.
   */
  const [failures, setFailures] = useState<ReadonlyMap<string, { failure: CommentGestureFailure; request: CommentGestureRequest }>>(
    () => new Map(),
  );

  /**
   * LES GESTES EN VOL, PAR RANGÉE — l'état que `comment-gestures.ts` tenait
   * pour lui seul (`inFlight`, la garde de correction) et que personne ne
   * RENDAIT : un second tap sur le cœur pendant l'appel était avalé en
   * silence par un bouton qui avait l'air disponible (défaut majeur 7). iOS
   * publie le sien (`commentHeartInFlightIds`, `PostDetailViewModel.swift:43`)
   * et la cible s'y désactive (`CommentRowView.swift:284`).
   */
  const [busy, setBusy] = useState<ReadonlySet<string>>(() => new Set());

  const runGesture = useCallback(
    async (request: CommentGestureRequest) => {
      setFailures((current) => {
        if (!current.has(request.commentId)) return current;
        const next = new Map(current);
        next.delete(request.commentId);
        return next;
      });
      setBusy((current) => new Set(current).add(request.commentId));
      try {
        const result = await commentGestureAction(request);
        if (result.ok) return;
        /* Une modification refusée parce que le fil s'est fermé (#16930) le ferme ICI aussi, caisse ou pas. */
        if (result.message === 'comments.closed') setRefusedFor(request.postId);
        setFailures((current) => new Map(current).set(request.commentId, { failure: result, request }));
      } finally {
        setBusy((current) => {
          if (!current.has(request.commentId)) return current;
          const next = new Set(current);
          next.delete(request.commentId);
          return next;
        });
      }
    },
    [],
  );

  /* UN VISITEUR ANONYME N'A AUCUN GESTE — les trois routes exigent un
     `registeredUser` (`comments.ts`), exactement comme le composeur. */
  const canWrite = viewer.id !== null && !viewer.isAnonymous;
  const moderates = moderatesPlatformContent(useServedGlobalRole());
  const viewerId = viewer.id ?? '';
  const [composerFolded, setComposerFolded] = useState(false);
  const presence: CommentsComposerPresence = !canWrite || closed ? 'absent' : composerFolded ? 'folded' : 'open';
  const reportPresence = useRef(onComposerChange);
  reportPresence.current = onComposerChange;
  useEffect(() => {
    reportPresence.current?.(presence);
  }, [presence]);

  const gestures = useMemo<CommentGestureHandlers | undefined>(
    () =>
      canWrite
        ? {
            viewerId,
            onLike: (commentId, on, parentId, emoji) =>
              void runGesture({
                kind: 'like',
                postId,
                commentId,
                on,
                ...(emoji === undefined ? {} : { emoji }),
                ...(parentId === undefined ? {} : { parentId }),
              }),
            onDelete: (commentId, parentId) =>
              void runGesture({ kind: 'delete', postId, commentId, ...(parentId === undefined ? {} : { parentId }) }),
            ...(moderates
              ? {
                  onRemove: (commentId: string, reason: string, parentId?: string) =>
                    void runGesture({ kind: 'delete', postId, commentId, reason, ...(parentId === undefined ? {} : { parentId }) }),
                }
              : {}),
            onEdit: (commentId, content, parentId) =>
              void runGesture({
                kind: 'edit',
                postId,
                commentId,
                content,
                originalLanguage: language,
                ...(parentId === undefined ? {} : { parentId }),
              }),
            commentsClosed: closed,
            ...(closed ? {} : { onReply: setReplyTarget }),
            onImage: (comment, servedText, options) => {
              if (options.quick === true) void quickExportOffered().then((quick) => imageComment(comment, servedText, { ...options, quick }));
              else imageComment(comment, servedText, options);
            },
            postImageableOf,
            onTranscribeVoice: (commentId) => transcribeCommentVoiceAction(postId, commentId),
            onCopy: (text) => void copyPlainText(text).then((outcome) => say(outcome === 'copied' ? 'feed.post.copied' : 'feed.post.copy_failed')),
            onReport: (commentId, reason) =>
              void reportCommentAction(commentId, reason).then((outcome) => {
                say(outcome === 'done' ? 'report.done' : outcome === 'throttled' ? 'report.throttled' : 'report.failed');
                if (outcome === 'done') readingTelemetry.recordV2(commentNegativeOf(postId, commentId, 'report_submit', { reasonCode: reason }));
              }),
            failureOf: (commentId) => failures.get(commentId)?.failure,
            onRetryGesture: (commentId) => {
              const failed = failures.get(commentId);
              if (failed !== undefined) void runGesture(failed.request);
            },
            busyOf: (commentId) => busy.has(commentId),
            unsentOf: (commentId) => waiting.some((entry) => entry.tempId === commentId && entry.state === 'unsent'),
            onRetrySend: replay,
            mentionSource,
          }
        : undefined,
    /* `comments` et le prisme du lecteur : « Imager » cite la racine et lit ses réponses dans CE texte-là, jamais celui d’un rendu passé. */
    [canWrite, closed, moderates, viewerId, postId, language, runGesture, failures, busy, mentionSource, comments, displayLanguages, viewer.displayName, composingPost, waiting, replay],
  );

  const renderReplies = useCallback(
    (comment: PostComment) => (
      <CommentReplies
        postId={postId}
        parent={comment}
        expanded={expanded.has(comment.id)}
        onToggle={() => toggleReplies(comment.id)}
        language={language}
        preferredLanguages={displayLanguages}
        locale={language}
        now={now}
        {...(gestures === undefined ? {} : { gestures })}
      />
    ),
    [postId, expanded, toggleReplies, language, displayLanguages, now, gestures],
  );

  /* LES TAPS D'IDENTITÉ DES RANGÉES (#10502) — un écouteur pour tout le fil. */
  const onTapCapture = useCallback(
    (event: { readonly target: EventTarget | null }) => {
      const found = commentTapOf(event.target);
      if (found !== null) readingTelemetry.recordV2(commentInteractionOf(postId, found.commentId, found.tap));
    },
    [postId],
  );

  const writing = closed ? (
    <p data-comment-composer="closed" role="note" className="text-caption px-3 py-3 text-center" style={{ color: 'var(--color-ios-ink-2)' }}>
      {translate(language, 'comments.closed')}
    </p>
  ) : (
    <CommentComposer
      key={`${scope ?? ''}:${postId}`}
      {...(draft === undefined ? {} : { draft })}
      onDraftChange={keepDraft}
      language={language}
      onSend={onSend}
      onSendSticker={onSendSticker}
      canWrite={canWrite}
      mentionSource={mentionSource}
      replyTo={replyTarget}
      onCancelReply={() => setReplyTarget(null)}
      {...(onWritingChange === undefined ? {} : { onWritingChange })}
      onFoldChange={setComposerFolded}
      foldOnSend={foldOnSend}
    />
  );

  return (
    <section
      data-comment-thread={postId}
      onClickCapture={onTapCapture}
      aria-label={translate(language, 'comments.title')}
      /* LA DESTINATION DE REPLI DU FOCUS quand la rangée qui le portait vient
         d'être supprimée (défaut majeur 6) : `-1` la rend focalisable au
         PROGRAMME sans l'ajouter à l'ordre de tabulation, et son nom
         accessible annonce « Commentaires » plutôt qu'un retour muet au haut
         du document. */
      tabIndex={-1}
      className="relative flex min-h-0 flex-1 flex-col outline-none"
      style={tone === 'onDark' ? { colorScheme: 'dark' } : undefined}
    >
      <div className="min-h-0 flex-1 overflow-y-auto px-3" hidden={listHidden} data-comment-thread-list="">
        <CommentList
          postId={postId}
          comments={comments}
          state={{
            loading: query.isPending,
            error: query.isError,
            online,
            hasMore: query.hasNextPage,
            loadingMore: query.isFetchingNextPage,
            retrying: query.isFetching,
          }}
          language={language}
          preferredLanguages={displayLanguages}
          locale={language}
          now={now}
          onRetry={() => void query.refetch()}
          onMore={() => void query.fetchNextPage()}
          {...(gestures === undefined ? {} : { gestures })}
          renderReplies={renderReplies}
        />
      </div>
      {/* UN VISITEUR ANONYME NE COMMENTE PAS — la passerelle exige un
          `registeredUser` (`comments.ts:184-186`). Offrir le champ puis
          refuser en 401 serait un contrôle qui ment (loi 4). */}
      {composerSlot === undefined ? writing : composerSlot === null ? null : createPortal(writing, composerSlot)}
      {noticeSlot === undefined ? (
        <LiveAnnouncement text={notice.text} tone={notice.tone} marker="comments" />
      ) : noticeSlot === null ? null : (
        createPortal(<LiveAnnouncement text={notice.text} tone={notice.tone} marker="comments" {...(composerSlot instanceof HTMLElement ? { bottomOffset: '12px' } : {})} />, noticeSlot)
      )}
      <CommentImagePortal request={imaging} handle={viewer.handle} onClose={() => setImaging(null)} />
    </section>
  );
}
