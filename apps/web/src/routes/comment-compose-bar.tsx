import type { PostCommentCardMode } from '@meeshy/shared/utils/comment-card-composition';

import { translateExportCard, type PlainExportCardKey } from '@/lib/i18n-export-card-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';

import { chipsItem, OptionStrip, OptionTiles } from './thread-export-strip';

/**
 * **LA COMPOSITION D'UN COMMENTAIRE DE POST** (#9687, miroir de
 * `MessageCardCompositionBar` iOS, #9686) — la facette « Composition » de
 * l'atelier (#25965) : les modes, « Post en tête » pour une réponse (au premier
 * niveau, les deux modes SONT la bascule), le média de tête, et les cases du
 * fil sous « Choisir les réponses ». Une seule ligne qui défile ; un toucher
 * change la carte, l'aperçu se repeint aussitôt.
 */

const MODE_LABEL: Readonly<Record<PostCommentCardMode, PlainExportCardKey>> = {
  postAndComment: 'export.card.compose.postAndComment',
  commentAlone: 'export.card.compose.commentAlone',
  threadToHere: 'export.card.compose.threadToHere',
  postRootAndReply: 'export.card.compose.postRootAndReply',
  chosenReplies: 'export.card.compose.chosenReplies',
};

export type ComposeReplyChoice = { readonly id: string; readonly label: string };

/** Un média du post offert pour la tête (#11783) — sa vignette (photo, première image d'une vidéo) ou l'onde d'un son. */
export type ComposeHeadChoice = { readonly kind: 'image' | 'video' | 'audio'; readonly thumbnail: string | null };

const HEAD_LABEL = {
  image: 'export.card.compose.head.image',
  video: 'export.card.compose.head.video',
  audio: 'export.card.compose.head.audio',
} as const;

const HEAD_GLYPH: Readonly<Record<ComposeHeadChoice['kind'], string>> = { image: '🖼', video: '▶', audio: '〰' };

export type CommentComposition = {
  readonly language: InterfaceLanguage;
  readonly modes: readonly PostCommentCardMode[];
  readonly mode: PostCommentCardMode;
  readonly onMode: (mode: PostCommentCardMode) => void;
  /** « Post en tête » — `null` quand la bascule ne s'offre pas. */
  readonly postToggle: { readonly pressed: boolean; readonly onToggle: () => void } | null;
  /** Les cases de « Choisir les réponses » — `null` hors de ce mode. */
  readonly replies: { readonly choices: readonly ComposeReplyChoice[]; readonly chosen: ReadonlySet<string> } | null;
  readonly onReply: (id: string) => void;
  /** Le média de tête à choisir (#11783) — `null` : un seul média, ou le post n'est pas en tête. */
  readonly heads?: { readonly choices: readonly ComposeHeadChoice[]; readonly selected: number; readonly onPick: (index: number) => void } | null;
  /** Le support existe mais son audience (non publique) le retient : l'atelier le DIT. */
  readonly withheld?: boolean;
};

/** Rien à composer (un seul mode, aucune tête, rien de retenu) : la facette ne s'offre pas. */
export const offersComposition = ({ modes, postToggle, heads = null, withheld = false }: Pick<CommentComposition, 'modes' | 'postToggle' | 'heads' | 'withheld'>): boolean =>
  modes.length > 1 || postToggle !== null || heads !== null || withheld;

function HeadFace({ choice }: { readonly choice: ComposeHeadChoice }) {
  return (
    <span className="relative grid size-14 place-items-center overflow-hidden rounded-field" style={{ backgroundColor: 'color-mix(in srgb, var(--color-ios-ink) 7%, transparent)' }}>
      {choice.thumbnail === null ? (
        <span className="text-title">{HEAD_GLYPH[choice.kind]}</span>
      ) : (
        <img src={choice.thumbnail} alt="" className="size-full object-cover" loading="lazy" decoding="async" />
      )}
      {choice.kind === 'video' && choice.thumbnail !== null ? <span className="absolute text-caption text-on-media drop-shadow">▶</span> : null}
    </span>
  );
}

export function CommentComposeBar({ language, modes, mode, onMode, postToggle, replies, onReply, heads = null, withheld = false }: CommentComposition) {
  if (!offersComposition({ modes, postToggle, heads, withheld })) return null;
  const items = [
    ...(modes.length < 2
      ? []
      : [
          chipsItem({
            id: 'compose-modes',
            label: translateExportCard(language, 'export.card.facet.compose'),
            mode: 'single',
            chips: modes.map((item) => ({ id: item, title: translateExportCard(language, MODE_LABEL[item]), probe: { 'data-export-compose-mode': item } })),
            selection: [mode],
            onTap: (tapped) => {
              const next = modes.find((candidate) => candidate === tapped);
              if (next !== undefined) onMode(next);
            },
          }),
        ]),
    ...(postToggle === null
      ? []
      : [
          chipsItem({
            id: 'compose-post',
            label: translateExportCard(language, 'export.card.compose.post'),
            mode: 'multiple',
            chips: [{ id: 'post', title: translateExportCard(language, 'export.card.compose.post'), probe: { 'data-export-compose-post': '' } }],
            selection: postToggle.pressed ? ['post'] : [],
            onTap: postToggle.onToggle,
          }),
        ]),
    ...(replies === null
      ? []
      : [
          chipsItem({
            id: 'compose-replies',
            label: translateExportCard(language, 'export.card.compose.replies'),
            mode: 'multiple',
            chips: replies.choices.map((choice) => ({ id: choice.id, title: choice.label, probe: { 'data-export-compose-reply': choice.id } })),
            selection: [...replies.chosen],
            onTap: onReply,
          }),
        ]),
    ...(heads === null
      ? []
      : [
          {
            id: 'compose-heads',
            node: (
              <OptionTiles
                label={translateExportCard(language, 'export.card.compose.head')}
                exclusive
                tiles={heads.choices.map((choice, index) => ({
                  id: String(index),
                  label: translateExportCard(language, HEAD_LABEL[choice.kind], { position: String(index + 1) }),
                  pressed: index === heads.selected,
                  data: { 'data-export-compose-head': String(index) },
                  face: <HeadFace choice={choice} />,
                }))}
                onTap={(id) => heads.onPick(Number(id))}
              />
            ),
          },
        ]),
    ...(withheld
      ? [
          {
            id: 'compose-withheld',
            node: (
              <p data-export-compose-withheld="" className="max-w-72 shrink-0 text-caption" style={{ color: 'var(--color-ios-ink-2)' }}>
                {translateExportCard(language, 'export.card.compose.withheld')}
              </p>
            ),
          },
        ]
      : []),
  ];
  return (
    <div data-export-compose="" className="w-full">
      <OptionStrip name="compose" items={items} />
    </div>
  );
}
