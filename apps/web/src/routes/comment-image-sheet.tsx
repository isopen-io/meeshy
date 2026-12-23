import { useMemo, useState, type ComponentProps } from 'react';

import {
  postCommentCardChoosable,
  postCommentCardHeadMedia,
  postCommentCardModes,
  postCommentCardOffersPost,
  postCommentCardWithheldByAudience,
  type PostCommentCardComment,
} from '@meeshy/shared/utils/comment-card-composition';

import type { FeedPost } from '@/lib/api/feed-pages';
import type { PostComment } from '@/lib/api/publication-comments';
import { commentCardSubjectOf } from '@/lib/export/comment-card-subject';
import {
  NO_POST_COMMENT_PICK,
  postCommentCardSourceOf,
  postCommentChoiceOf,
  postCommentMessageCardSubjectOf,
  postCommentPickAfter,
  type PostCommentCardEntry,
  type PostCommentPickAction,
} from '@/lib/export/composed-comment-card';
import { translateExportCard } from '@/lib/i18n-export-card-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';

import { CommentComposeBar, offersComposition, type CommentComposition, type ComposeHeadChoice } from './comment-compose-bar';
import { ExportCatalogGate } from './export-catalog-gate';
import { MessageExportSheet } from './thread-export-sheet';

/**
 * **« IMAGER » UN COMMENTAIRE** (#8693) — le même atelier « Imagine » que pour
 * un message : le commentaire est la réponse, celui auquel il répond la
 * citation. Chunk À LA DEMANDE (`comment-image-sheet-lazy.tsx`) : le fil de
 * commentaires n'en paie rien tant qu'on n'image pas.
 *
 * UN COMMENTAIRE DE POST (#9687, `composition`) : l'atelier compose la carte
 * — le post en tête, le fil jusqu'à une réponse, les réponses choisies — et
 * offre ses choix dans la facette « Composition ». Les règles
 * sont la composition partagée (`@meeshy/shared/utils/comment-card-composition`).
 *
 * La feuille annonce ses issues dans SA région vivante — le fil de
 * commentaires n'en tient pas.
 */
export type PostCommentComposition = {
  readonly post: FeedPost;
  /** La racine et les réponses lues autour du commentaire — grandit quand elles arrivent. */
  readonly thread: readonly PostComment[];
  readonly readerLanguages: readonly string[];
  readonly viewer: { readonly id: string; readonly displayName: string };
};

export type CommentImageRequest = {
  readonly comment: PostComment;
  readonly servedText: string;
  readonly parent: { readonly comment: PostComment; readonly servedText: string } | null;
  /** « Avec les réponses » (#8734) — absentes tant qu'elles ne sont pas lues. */
  readonly replies?: readonly { readonly comment: PostComment; readonly servedText: string }[];
  /** Le prisme du lecteur, qui élit la piste d'un vocal (#9687) — `null` ou absent : la rangée montre l'original. */
  readonly readerLanguages?: readonly string[] | null;
  /** Le commentaire d'un POST (#9687) — absent : une story, la carte du commentaire. */
  readonly composition?: PostCommentComposition;
  /** « Imager rapide » (#25596) — la carte part au format par défaut dès qu'elle est peinte. */
  readonly quick?: boolean;
};

/** Les portes de l'atelier — injectées par les témoins. */
export type CommentSheetPorts = Partial<Pick<ComponentProps<typeof MessageExportSheet>, 'paint' | 'thumbnail' | 'loadSources' | 'deliver' | 'storage' | 'createObjectURL' | 'revokeObjectURL'>>;

type SheetProps = { readonly handle: string | null; readonly onClose: () => void; readonly announce: (message: string) => void; readonly ports: CommentSheetPorts };

const REPLY_EXCERPT = 24;

/** La vignette d'un média de tête : la photo, la première image d'une vidéo ; un son n'en a pas (#11783). */
const headChoiceOf = (entry: PostCommentCardEntry): ComposeHeadChoice => ({
  kind: entry.kind,
  thumbnail: entry.kind === 'audio' ? null : (entry.item.posterUrl ?? (entry.kind === 'image' ? entry.item.url : null)),
});

const replyLabelOf = (comment: PostCommentCardComment<PostCommentCardEntry>): string => {
  const name = comment.author.displayName?.trim() || comment.author.username?.trim() || 'Meeshy';
  const flat = comment.text.replace(/\s+/g, ' ').trim();
  const characters = [...flat];
  return `${name} · ${characters.length > REPLY_EXCERPT ? `${characters.slice(0, REPLY_EXCERPT).join('')}…` : flat}`;
};

function ComposedCommentImage({ request, composition, handle, onClose, announce, ports }: SheetProps & { readonly request: CommentImageRequest; readonly composition: PostCommentComposition }) {
  const language = currentInterfaceLanguage();
  const source = useMemo(
    () =>
      postCommentCardSourceOf({
        post: composition.post,
        target: request.comment,
        targetText: request.servedText,
        targetShowsOriginal: request.readerLanguages === null,
        thread: composition.thread,
        readerLanguages: composition.readerLanguages,
        viewer: composition.viewer,
      }),
    [request.comment, request.servedText, composition],
  );
  const [pick, setPick] = useState(NO_POST_COMMENT_PICK);
  const choice = postCommentChoiceOf(source, pick);
  const chosenKey = choice === null ? '' : [...choice.chosen].sort().join(',');
  const subjectKey = choice === null ? '' : `${choice.mode}|${choice.showsPost}|${chosenKey}|${choice.headMediaIndex}|${source.thread.map((comment) => comment.id).join(',')}`;
  const subject = useMemo(
    () =>
      choice === null
        ? null
        : postCommentMessageCardSubjectOf(source, choice, {
            folded: (count) => translateExportCard(language, 'export.card.compose.folded', { count: String(count) }),
            thread: translateExportCard(language, 'export.card.compose.thread'),
          }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [source, subjectKey, language],
  );
  if (choice === null || subject === null) return null;
  const act = (action: PostCommentPickAction) => setPick((current) => postCommentPickAfter(source, current, action));
  const offersPostToggle = source.target.parentId !== null && postCommentCardOffersPost(source);
  const headMedia = postCommentCardHeadMedia(source);
  const composing: CommentComposition = {
    language,
    modes: postCommentCardModes(source),
    mode: choice.mode,
    onMode: (mode) => act({ kind: 'mode', mode }),
    postToggle: offersPostToggle ? { pressed: choice.showsPost, onToggle: () => act({ kind: 'togglePost' }) } : null,
    replies: choice.mode === 'chosenReplies' ? { choices: postCommentCardChoosable(source).map((comment) => ({ id: comment.id, label: replyLabelOf(comment) })), chosen: choice.chosen } : null,
    onReply: (id) => act({ kind: 'reply', id }),
    heads: headMedia.length > 1 && choice.showsPost ? { choices: headMedia.map(headChoiceOf), selected: choice.headMediaIndex, onPick: (index) => act({ kind: 'head', index }) } : null,
    withheld: postCommentCardWithheldByAudience(source),
  };
  return (
    <MessageExportSheet
      subject={subject}
      {...(offersComposition(composing) ? { content: <CommentComposeBar {...composing} /> } : {})}
      sealed={false}
      handle={handle}
      conversationTitle={null}
      quick={request.quick === true}
      announce={announce}
      onClose={onClose}
      {...ports}
    />
  );
}

/**
 * La voix de l'atelier vit chez l'HÔTE (`announce`, #25596, motif
 * `PublicationImageHost`) : en mode rapide l'enregistrement referme l'atelier,
 * et une région démontée avec lui tairait « Image enregistrée ».
 */
export default function CommentImageSheet({
  request,
  handle,
  onClose,
  announce,
  ports = {},
}: {
  readonly request: CommentImageRequest;
  readonly handle: string | null;
  readonly onClose: () => void;
  readonly announce: (message: string) => void;
  readonly ports?: CommentSheetPorts;
}) {
  const composition = request.composition;
  const subject = composition === undefined ? commentCardSubjectOf(request) : null;
  if (composition !== undefined) {
    return (
      <ExportCatalogGate>
        <ComposedCommentImage request={request} composition={composition} handle={handle} onClose={onClose} announce={announce} ports={ports} />
      </ExportCatalogGate>
    );
  }
  return subject === null ? null : (
    <ExportCatalogGate>
      <MessageExportSheet subject={subject} sealed={false} handle={handle} conversationTitle={null} quick={request.quick === true} announce={announce} onClose={onClose} {...ports} />
    </ExportCatalogGate>
  );
}
