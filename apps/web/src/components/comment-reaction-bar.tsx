import { RollingCount } from './toggle-pop';
import { GlyphSvg, type GlyphShape } from './glyph';
import { COMMENT_REACTION_GLYPHS } from './glyphs-comment-reactions';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { usePopsOn } from '@/lib/view/use-pops';
import { COMMENT_HEART, type CommentReactionEntry } from '@/lib/view/comment-reactions';

import '@/styles/kit-motion.css';
import '@/styles/comment-reactions.css';

type ReactionLabelKey =
  | 'comments.action.like'
  | 'comments.reaction.laugh'
  | 'comments.reaction.thumbs_up'
  | 'comments.reaction.thumbs_down';

type ReactionLook = {
  readonly outline: GlyphShape;
  readonly filled: GlyphShape;
  readonly label: ReactionLabelKey;
  /** La teinte de la réaction POSÉE : le rouge du cœur, l'accent du contexte pour les autres. */
  readonly tint: string;
};

const ACCENT = 'var(--accent, var(--color-ios-brand))';

/**
 * **LA TABLE EMOJI → GLYPHE** (#24746, directive porteur du 2026-12-19 :
 * « des glyphes au lieu d'emojis ») — miroir des SF Symbols de
 * `CommentReactionBar` (iOS). La CLÉ est l'emoji qui voyage
 * (`reactionSummary`, `currentUserReactions`, corps de la route) ; seul le
 * DESSIN change, si bien qu'un client publié qui peint l'emoji et celui-ci
 * lisent la même réaction.
 */
export const COMMENT_REACTION_LOOK: Readonly<Record<string, ReactionLook>> = {
  [COMMENT_HEART]: { outline: COMMENT_REACTION_GLYPHS.heart, filled: COMMENT_REACTION_GLYPHS.heartFill, label: 'comments.action.like', tint: 'var(--color-error)' },
  '🤣': { outline: COMMENT_REACTION_GLYPHS.smiley, filled: COMMENT_REACTION_GLYPHS.smileyFill, label: 'comments.reaction.laugh', tint: ACCENT },
  '👍': { outline: COMMENT_REACTION_GLYPHS.thumbsUp, filled: COMMENT_REACTION_GLYPHS.thumbsUpFill, label: 'comments.reaction.thumbs_up', tint: ACCENT },
  '👎': { outline: COMMENT_REACTION_GLYPHS.thumbsDown, filled: COMMENT_REACTION_GLYPHS.thumbsDownFill, label: 'comments.reaction.thumbs_down', tint: ACCENT },
};

/** Le nom lu : le cœur POSÉ se dit « Je n'aime plus », comme avant les quatre réactions. */
const labelOf = (entry: CommentReactionEntry, look: ReactionLook, language: InterfaceLanguage): string =>
  translate(language, entry.emoji === COMMENT_HEART && entry.isMine ? 'comments.action.unlike' : look.label);

/**
 * **UNE RÉACTION DE LA RANGÉE** — un bouton de 44 px de haut, le glyphe et son
 * compte. **LE NOM ACCESSIBLE VIT SUR LE GLYPHE, PAS SUR LE BOUTON** (la leçon
 * de la rangée de statistiques du fil) : un `aria-label` posé sur le bouton
 * remplacerait son contenu et rendrait le compte INAUDIBLE ; ici le nom
 * composé dit « Pouce levé 4 ».
 *
 * **`aria-disabled` ET `aria-busy`, JAMAIS `disabled`** — un `disabled` posé
 * sur le bouton qu'on vient d'actionner lui retire le focus (défaut majeur 6
 * de #7135) : le clic est retenu à la source, l'indisponibilité ANNONCÉE.
 *
 * **LE REBOND SUIT LE CHANGEMENT DE MA RÉACTION, JAMAIS UN MONTAGE** —
 * `usePopsOn` : la première peinture n'en joue aucun.
 */
function ReactionChip({
  entry,
  busy,
  language,
  onReact,
}: {
  readonly entry: CommentReactionEntry;
  readonly busy: boolean;
  readonly language: InterfaceLanguage;
  readonly onReact: (emoji: string, on: boolean) => void;
}) {
  const look = COMMENT_REACTION_LOOK[entry.emoji];
  const pops = usePopsOn(entry.isMine);
  if (look === undefined) return null;
  return (
    <button
      type="button"
      data-comment-gesture={entry.emoji === COMMENT_HEART ? 'like' : 'react'}
      data-comment-reaction={entry.emoji}
      {...(entry.isMine ? { 'data-mine': '' } : {})}
      {...(!entry.isMine && entry.count === 0 ? { 'data-idle': '' } : {})}
      aria-pressed={entry.isMine}
      aria-disabled={busy}
      aria-busy={busy}
      onClick={() => {
        if (busy) return;
        onReact(entry.emoji, !entry.isMine);
      }}
      className="comment-reaction-chip inline-flex items-center justify-center gap-1 px-2 focus-visible:outline-2 focus-visible:outline-offset-2"
      style={{
        minHeight: 44,
        color: entry.isMine ? look.tint : 'var(--color-ios-ink-3)',
        outlineColor: 'var(--color-ios-brand)',
        ['--comment-reaction-tint' as string]: look.tint,
        ...(busy ? { opacity: 0.5 } : {}),
      }}
    >
      <span key={pops} className={`grid place-items-center${pops === 0 ? '' : ' comment-reaction-bounce'}`}>
        <GlyphSvg glyph={entry.isMine ? look.filled : look.outline} size={16} title={labelOf(entry, look, language)} />
      </span>
      <span data-comment-reaction-count="">
        <RollingCount value={entry.count} className="text-check" />
      </span>
    </button>
  );
}

/**
 * **LES QUATRE RÉACTIONS D'UNE RANGÉE DE COMMENTAIRE** (#24720, #24746) —
 * ❤️ 🤣 👍 👎 dans cet ordre, dessinées en glyphes. La rangée ne charge
 * rien : `onReact` est le rappel de l'hôte, qui tient le réseau.
 */
export function CommentReactionBar({
  entries,
  busy,
  language,
  onReact,
}: {
  readonly entries: readonly CommentReactionEntry[];
  readonly busy: boolean;
  readonly language: InterfaceLanguage;
  readonly onReact: (emoji: string, on: boolean) => void;
}) {
  return (
    <span data-comment-reactions="" className="inline-flex items-center">
      {entries.map((entry) => (
        <ReactionChip key={entry.emoji} entry={entry} busy={busy} language={language} onReact={onReact} />
      ))}
    </span>
  );
}
