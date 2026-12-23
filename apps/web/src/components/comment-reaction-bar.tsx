import { RollingCount } from './toggle-pop';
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
  | 'comments.reaction.meh'
  | 'comments.reaction.thumbs_down';

type ReactionLook = {
  readonly label: ReactionLabelKey;
  /** La teinte de la réaction POSÉE : le rouge du cœur, l'accent du contexte pour les autres. */
  readonly tint: string;
};

const ACCENT = 'var(--accent, var(--color-ios-brand))';

/**
 * **LE NOM ET LA TEINTE DE CHAQUE RÉACTION** (#25759) — la rangée PEINT
 * l'emoji, celui-là même qui voyage (`reactionSummary`,
 * `currentUserReactions`, corps de la route). La mienne se reconnaît à sa
 * capsule teintée et à la couleur de son compte.
 */
export const COMMENT_REACTION_LOOK: Readonly<Record<string, ReactionLook>> = {
  [COMMENT_HEART]: { label: 'comments.action.like', tint: 'var(--color-error)' },
  '🤣': { label: 'comments.reaction.laugh', tint: ACCENT },
  '👍': { label: 'comments.reaction.thumbs_up', tint: ACCENT },
  '😐': { label: 'comments.reaction.meh', tint: ACCENT },
  '👎': { label: 'comments.reaction.thumbs_down', tint: ACCENT },
};

/** Le nom lu : le cœur POSÉ se dit « Je n'aime plus », comme avant les quatre réactions. */
const labelOf = (entry: CommentReactionEntry, look: ReactionLook, language: InterfaceLanguage): string =>
  translate(language, entry.emoji === COMMENT_HEART && entry.isMine ? 'comments.action.unlike' : look.label);

/**
 * **UNE RÉACTION DE LA RANGÉE** — un bouton de 44 px de haut, l'emoji et son
 * compte. **LE NOM ACCESSIBLE VIT SUR L'EMOJI, PAS SUR LE BOUTON** (la leçon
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
        <span role="img" aria-label={labelOf(entry, look, language)} className="comment-reaction-emoji">
          {entry.emoji}
        </span>
      </span>
      <span data-comment-reaction-count="">
        <RollingCount value={entry.count} className="text-check" />
      </span>
    </button>
  );
}

/**
 * **LES QUATRE RÉACTIONS D'UNE RANGÉE DE COMMENTAIRE** (#24720, #25759) —
 * ❤️ 🤣 👍 😐 dans cet ordre, peintes en emojis, puis un 👎 déjà posé
 * (#25961). La rangée ne charge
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
