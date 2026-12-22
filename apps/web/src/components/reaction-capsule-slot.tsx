import type { FlagMotionKind } from '@/lib/view/flag-handoff';
import { reactionCapsuleInset } from '@/lib/view/reaction-capsule';

import { ReactionAddCapsule } from './reaction-quick-bar';
import { VanishingInPlace } from './vanishing-in-place';

const noop = (): void => {};

/**
 * LA CAPSULE « + » SOUS SA RANGÉE (#10583) — sous le dernier message reçu, HORS
 * de la rangée : un appui long dessus n'ouvre pas le menu du message. Quand un
 * message reçu la lui prend, elle s'efface sur place (#25462, `use-capsule-handoff.ts`).
 */
export function ReactionCapsuleSlot({
  messageId,
  carries,
  flat,
  motion,
  onReact,
  onExpand,
}: {
  readonly messageId: string;
  readonly carries: boolean;
  readonly flat: boolean;
  readonly motion?: FlagMotionKind | undefined;
  readonly onReact: (emoji: string) => void;
  readonly onExpand: () => void;
}) {
  const style = { paddingInlineStart: reactionCapsuleInset({ flat }) };
  if (!carries) {
    return motion === 'vanishing' ? (
      <VanishingInPlace marker="data-capsule-vanishing">
        <div className="flex pt-1.5 pb-0.5" style={style}>
          <ReactionAddCapsule onReact={noop} onExpand={noop} />
        </div>
      </VanishingInPlace>
    ) : null;
  }
  return (
    <div data-reaction-add-for={messageId} className={`flex pt-1.5 pb-0.5${motion === 'appearing' ? ' thread-flags-appearing' : ''}`} style={style}>
      <ReactionAddCapsule onReact={onReact} onExpand={onExpand} />
    </div>
  );
}
