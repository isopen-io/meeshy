import type { FocusEventHandler, ReactNode } from 'react';

import { ThreadComposerFold, type ComposerFoldSpec } from './thread-composer-fold';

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
 */
export function ThreadComposerChrome({
  children,
  onFocus,
  onBlur,
  fold,
}: {
  readonly children: ReactNode;
  readonly fold?: ComposerFoldSpec;
  readonly onFocus?: FocusEventHandler<HTMLDivElement>;
  readonly onBlur?: FocusEventHandler<HTMLDivElement>;
}) {
  return (
    <div className="thread-composer-chrome thread-column" onFocus={onFocus} onBlur={onBlur}>
      <div className="thread-composer-dock" {...(fold === undefined ? { 'data-plate': 'always' } : {})}>
        <div className="thread-composer-plate glass-prominent" aria-hidden />
        {fold === undefined ? children : <ThreadComposerFold spec={fold}>{children}</ThreadComposerFold>}
      </div>
    </div>
  );
}
