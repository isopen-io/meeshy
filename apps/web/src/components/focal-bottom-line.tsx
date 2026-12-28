import type { Message } from '@/lib/api/types';
import type { FlatRowMode } from '@/lib/reading-mode/decision';
import { flagLineBlockStartOf } from '@/lib/reading-mode/metrics';
import type { FlagMotionKind } from '@/lib/view/flag-handoff';
import { useFreshReactions } from '@/lib/view/fresh-reactions';

import { ReactionChip } from './message-blocks';
import { MessageTranslationMark, type MessageTranslation } from './message-translation-mark';
import { VanishingInPlace } from './vanishing-in-place';

/**
 * LA LIGNE BASSE DE LA RANGÉE PLATE — extraite de `focal-row.tsx` (#8536),
 * qui dépassait le budget de taille.
 *
 * Drapeaux PUIS réactions, même ligne : c'est l'arbitrage porteur du
 * 2026-08-18 que `FocalRow.flagAndReactionsRow` porte côté iOS.
 * Conditionnelle (défaut 7, `mounts` = `mountsBottomLine`) : elle ne monte
 * plus sur un message sans rien à dire.
 *
 * S'EFFACE en focus par `visibility: hidden`, PAS par démontage (correction
 * de revue #5648, défaut bloquant 3) : la DÉMONTER réduit la rangée élue de
 * la hauteur de cette ligne (26 px), et fait remonter `.focus-strip`/
 * `.focus-stamp` (ancrés au bas du bloc de contenu, sur cette ligne réservée
 * depuis #8506) SUR la dernière ligne du texte que l'élection vient de mettre
 * en avant. `FocalRow.swift:317-322` fait l'INVERSE mot pour mot —
 * `.opacity(input.isFocused ? 0 : 1)` — « la bande SUR la ligne basse
 * remplace visuellement cette ligne, QUI GARDE SA PLACE ». `visibility:
 * hidden` (et non `opacity: 0`) parce que CETTE ligne porte des `<button>` DE
 * PRISME : `opacity: 0` les aurait laissés dans l'ordre de tabulation et
 * l'arbre d'accessibilité — l'anti-motif WCAG que `FocusStrip` (le composant
 * qui les REMPLACE visuellement) documente avoir évité.
 *
 * DÉFAUT 1 (#5648, correction de revue) — une rangée ÉLUE SANS ligne basse
 * (continuation, ou message sans traduction ni réaction) réserve la MÊME
 * hauteur qu'une ligne basse réelle, avec les MÊMES classes que sa cible
 * tactile (le même air au-dessus + `size-[22px]`) : sans elle, `.focus-strip`/`.focus-stamp`
 * débordaient de 9 px SUR la dernière ligne de texte qu'ils élisent (témoins
 * `RIVER_CONTINUATION_WITNESS_ID` / `RIVER_NO_TRANSLATION_WITNESS_ID`). Elle
 * ne se monte QUE sur la rangée ÉLUE (divergence ASSUMÉE avec iOS, qui porte
 * le même débord, `FocalRow.swift:202-211`) : sur une rangée ORDINAIRE, elle
 * ferait réapparaître la « ligne blanche inutile » que la directive porteur
 * du 2026-09-04 est venue supprimer.
 *
 * L'AIR AU-DESSUS DE LA LIGNE LIT LA DENSITÉ (#25144, décision porteur du
 * 2026-12-20 : « Script = lecture dense, Focal = lecture aérée ») —
 * `flagLineBlockStartOf(mode)`, l'écart entre deux blocs de la rangée PLUS ce
 * que la ligne lui rend (`flagLineTuck` : son dessin est plus petit que sa cible
 * tactile) : 4 px en Script, comme avant la décision, 6 px en Focal. Les TROIS
 * formes ci-dessous (ligne réelle, réserve de l'élue, ligne qui s'efface) le
 * portent d'une MÊME valeur : la réserve de l'élue doit égaler la ligne réelle
 * au pixel, sans quoi l'élection ferait sauter la rangée.
 *
 * `data-loupe-follow` (#8536) — les deux formes SUIVENT le contenu grossi de
 * l'élue : quand la loupe le fait grandir, elles descendent avec la bande
 * qu'elles réservent (`thread-scene.css`).
 *
 * LE PASSAGE DES DRAPEAUX (#25180, `lib/view/flag-handoff.ts`) — `vanishing` :
 * la rangée ne porte plus les drapeaux de sa suite, mais sa ligne reste PEINTE
 * là où elle était le temps de s'effacer, sans tenir aucune place (hauteur
 * nulle, la rangée suivante vient s'y poser), ni se lire, ni se toucher ; elle
 * quitte le fil à la fin de son fondu. `appearing` : les drapeaux du nouveau
 * porteur paraissent sur place, à la fin du mouvement.
 *
 * L'ANCIEN PORTEUR QUI A DES RÉACTIONS (#26609) — sa ligne reste montée, elle
 * porte ses capsules : les drapeaux s'y effacent comme ailleurs, mais leur
 * fantôme TIENT SA PLACE dans la ligne le temps du fondu (`inFlow`), au lieu de
 * la rendre d'un coup. Les capsules gardent leur place et leur nœud — ni
 * remontage, ni saut de ligne — pendant que les drapeaux s'effacent ; la ligne se
 * referme sur elles quand le fantôme part, à la fin du fondu, là où il n'y a plus
 * rien à lire. Jumelle iOS : `FocalRow.flagAndReactionsRow`.
 */
export function FocalBottomLine({
  mode,
  mounts,
  elected,
  message,
  translation,
  isCarrier,
  members,
  reactions,
  myReactions,
  onReact,
  reactorsFor,
  flagMotion,
}: {
  /** La densité de la rangée (#25144) : elle décide l'air au-dessus de la ligne. */
  readonly mode: FlatRowMode;
  readonly mounts: boolean;
  readonly elected: boolean;
  readonly message: Message;
  /** « Voir en français » de ce message (#26314) ; `null` : rien à offrir. */
  readonly translation: MessageTranslation | null;
  /** Cette rangée porte l'action de sa suite (#24663). */
  readonly isCarrier: boolean;
  readonly members?: readonly string[] | undefined;
  readonly reactions: readonly (readonly [string, number])[];
  readonly myReactions?: readonly string[];
  readonly onReact?: (emoji: string) => void;
  /** Le message dont une capsule maintenue ouvre « qui a réagi » (#10583). */
  readonly reactorsFor?: string;
  readonly flagMotion?: FlagMotionKind;
}) {
  const fresh = useFreshReactions(message.id, reactions);
  const paddingBlockStart = flagLineBlockStartOf(mode);
  if (!mounts && elected) {
    return (
      <div data-loupe-follow className="flex items-center gap-1" style={{ paddingBlockStart }} aria-hidden>
        <span data-focus-reserve className="size-[22px]" />
      </div>
    );
  }
  if (!mounts) {
    return flagMotion === 'vanishing' && translation !== null ? (
      <VanishingInPlace marker="data-flags-vanishing">
        <div className="flex items-center gap-1" style={{ paddingBlockStart, color: 'var(--color-meta)' }}>
          <MessageTranslationMark translation={translation} message={message} members={members} />
        </div>
      </VanishingInPlace>
    ) : null;
  }
  return (
    <div
      data-row-bottom-line
      data-loupe-follow
      className="flex items-center gap-1"
      style={{ paddingBlockStart, color: 'var(--color-meta)', visibility: elected ? 'hidden' : 'visible' }}
    >
      {translation !== null && isCarrier ? (
        <span className={flagMotion === 'appearing' ? 'thread-flags-appearing flex' : 'flex'} {...(flagMotion === 'appearing' ? { 'data-flags-appearing': '' } : {})}>
          <MessageTranslationMark translation={translation} message={message} members={members} />
        </span>
      ) : flagMotion === 'vanishing' && translation !== null ? (
        <VanishingInPlace marker="data-flags-vanishing" inFlow>
          <span className="flex">
            <MessageTranslationMark translation={translation} message={message} members={members} />
          </span>
        </VanishingInPlace>
      ) : null}
      {reactions.map(([glyph, count]) => {
        const mine = myReactions?.includes(glyph) ?? false;
        return (
          <ReactionChip
            key={glyph}
            glyph={glyph}
            count={count}
            mine={mine}
            impact={fresh.get(glyph)}
            {...(onReact === undefined ? {} : { onToggle: () => onReact(glyph), ...(reactorsFor === undefined ? {} : { reactorsFor }) })}
          />
        );
      })}
    </div>
  );
}
