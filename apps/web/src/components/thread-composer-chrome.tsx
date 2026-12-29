import { lazy, Suspense, useState, type FocusEventHandler, type ReactNode } from 'react';

import { useSuggestedRepliesEnabledFromCache } from '@/lib/api/app-preferences-live';
import { suggestedReplyDeadlineOf } from '@/lib/suggested-replies/deadline';

import type { SuggestedRepliesProps, SuggestedRepliesSource } from './suggested-replies-row';
import { ThreadComposerFold, type ComposerFoldSpec } from './thread-composer-fold';

/**
 * Le coordinateur, la loi partagée et les moteurs arrivent dans leur propre chunk (#22910) :
 * ouvrir une conversation ne les paie pas avant la première peinture. Hors ligne, le chunk
 * ne se charge pas, et la rangée n'est qu'absente.
 */
const SuggestedReplies = lazy(() =>
  import('./suggested-replies-row').then(
    (module): { readonly default: (props: SuggestedRepliesProps) => ReactNode } => ({ default: module.SuggestedReplies }),
    () => ({ default: () => null }),
  ),
);

/**
 * LA BANDE BASSE DU FIL — le composeur, ou le bandeau qui le remplace
 * (`ThreadWriteLock`, #9928) : UNE pose, partagée par les deux.
 *
 * LA BARRE EST TRANSPARENTE, AU REPOS COMME AU FOCUS (#25712, directive
 * porteur) : le champ et les portes flottent, chacun dans son verre. La plaque
 * (`glass-prominent`, D-51) est un calque DERRIÈRE la barre, jamais son hôte :
 * elle paraît en fondu quand une bande s'ouvre au-dessus de la ligne ou un
 * panneau dessous, et s'en va de même (`styles/thread-composer.css`). Le
 * bandeau qui remplace la barre, lui, est du texte : sa plaque reste.
 *
 * AU TÉLÉPHONE, ELLE VA D'UN BORD DE L'ÉCRAN À L'AUTRE (#7143).
 *
 * SUR ORDINATEUR (#10101), ELLE SE POSE SUR LA COLONNE SEULE — un dock au
 * rayon du composeur (22), filet et lueur à l'accent (`styles/thread-desktop.css`).
 * La bande pleine largeur recouvrait la lueur d'accent de #10004 sur toute la
 * largeur du volet et se lisait comme une dalle ; le fil, lui, ne court que
 * dans la colonne (`thread-column.css`) : rien ne passe sous les bords
 * découverts, rien n'y transparaît. La matière reste celle du site unique
 * (`glass-prominent`, `styles/glass.css`) — seul l'élément qui la porte change.
 *
 * La STRUCTURE ne change pas d'un gabarit à l'autre : franchir 1024 px ne
 * remonte pas le composeur ni son brouillon en cours.
 *
 * `fold` rend la barre REPLIABLE et en retient l'état par conversation
 * (#16341, `thread-composer-fold.tsx`) ; le bandeau qui remplace la barre
 * (`ThreadWriteLock`) ne le passe pas : il n'a rien à replier.
 *
 * `suggestions` pose les RÉPONSES SUGGÉRÉES au-dessus de la barre (#22910), jamais dans
 * `Composer` : elles ne paraissent que sur une barre repliable, et « vide » se lit sur ce
 * que la barre retient (`onPending`), fermé tant qu'elle ne l'a pas dit. Le réglage du
 * compte (#22911) se lit ICI : le couper n'oblige pas le fil entier à se redessiner.
 */
export function ThreadComposerChrome({
  children,
  onFocus,
  onBlur,
  fold,
  suggestions,
}: {
  readonly children: ReactNode;
  readonly fold?: ComposerFoldSpec;
  readonly onFocus?: FocusEventHandler<HTMLDivElement>;
  readonly onBlur?: FocusEventHandler<HTMLDivElement>;
  readonly suggestions?: Omit<SuggestedRepliesSource, 'enabled'>;
}) {
  const [pending, setPending] = useState(true);
  const enabled = useSuggestedRepliesEnabledFromCache();
  return (
    <div className="thread-composer-chrome thread-column" onFocus={onFocus} onBlur={onBlur}>
      {suggestions === undefined || fold === undefined ? null : (
        <Suspense fallback={null}>
          <SuggestedReplies source={{ ...suggestions, enabled }} composerEmpty={!pending} deadlineOf={suggestedReplyDeadlineOf} />
        </Suspense>
      )}
      <div className="thread-composer-dock" {...(fold === undefined ? { 'data-plate': 'always' } : {})}>
        <div className="thread-composer-plate glass-prominent" aria-hidden />
        {fold === undefined ? children : <ThreadComposerFold spec={fold} onPending={setPending}>{children}</ThreadComposerFold>}
      </div>
    </div>
  );
}
