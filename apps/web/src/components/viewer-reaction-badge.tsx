import type { Attachment } from '@/lib/api/types';
import { yieldingChrome } from '@/lib/view/chrome-yields';
import { attachmentReactionBadge, withMineReactions } from '@/lib/view/attachment-reactions';
import { prefersReducedMotion } from '@/lib/view/reduced-motion';

import { AttachmentReactionBadge } from './attachment-reaction-badge';

/**
 * LES RÉACTIONS DE LA PIÈCE, SUR LE PLATEAU (#21530, miroir `cadreReactionBadge`
 * d'iOS) — côté début, au-dessus du couloir bas : ce qu'on vient de poser se
 * lit là où l'on regarde, avec celles des autres et le total. La pastille est
 * celle de la tuile du fil ; elle fait partie du chrome (elle cède avec lui et
 * sous la traînée d'émojis) et rebondit à l'entrée et à chaque changement.
 *
 * `mine` est l'avance optimiste du rail : elle corrige la pièce servie sans
 * jamais compter deux fois une réaction que le cache a déjà reçue.
 */
export function ViewerReactionBadge({ attachment, mine, hidden }: { readonly attachment: Attachment; readonly mine: readonly string[] | null; readonly hidden: boolean }) {
  const shown = mine === null ? attachment : withMineReactions(attachment, mine);
  const badge = attachmentReactionBadge(shown);
  if (badge === null) return null;
  const yields = yieldingChrome({ hidden, reducedMotion: prefersReducedMotion() });
  return (
    <div data-viewer-reaction-badge="" data-chrome-yields={yields['data-chrome-yields']} inert={yields.inert} className="viewer-chrome viewer-reaction-badge pointer-events-none" style={yields.style}>
      <span key={`${badge.emojis.join('')}:${badge.total}:${badge.mine}`} className="viewer-disc-pop relative block">
        <AttachmentReactionBadge attachment={shown} placement="inline" />
      </span>
    </div>
  );
}
