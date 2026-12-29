import type { CSSProperties } from 'react';

import { previewUrlFor } from '@/lib/send/attachment-preview-url';
import type { PendingAttachment } from '@/lib/send/attachments';

import { MeeshyProgressRing } from './kit/meeshy-progress-ring';

/** LA BANDE DES PIÈCES EN ATTENTE — une seule géométrie pour le plateau et pour la place qu'il prend avant d'arriver. */
export const PENDING_STRIP_CLASS = 'scrollbar-none flex gap-3 overflow-x-auto px-3 py-2.5';
export const PENDING_STRIP_STYLE: CSSProperties = {
  height: 100,
  borderRadius: 16,
  margin: '0 12px 4px',
  backgroundColor: 'color-mix(in srgb, var(--accent) 6%, transparent)',
  border: '1px solid color-mix(in srgb, var(--accent) 30%, transparent)',
};
export const PENDING_FACE_CLASS = 'relative grid size-14 place-items-center overflow-hidden rounded-[10px]';
export const PENDING_FACE_STYLE: CSSProperties = { backgroundColor: 'color-mix(in srgb, var(--accent) 12%, transparent)' };
export const PENDING_NAME_CLASS = 'mt-1 block truncate text-check';
export const PENDING_RING_DIAMETER = 40;

/** Le plateau arrive pendant qu'on écrit ou qu'on survole avec un fichier, jamais avec l'écran. */
export const warmComposerTray = (): void => {
  import('./composer-tray').catch(() => undefined);
};

/**
 * LA PLACE DES PIÈCES CHOISIES, AVANT LE PLATEAU (#26812) — le plateau vit dans
 * son propre chunk ; tant qu'il n'est pas là, chaque pièce montre déjà sa tuile,
 * son image (l'adresse que le plateau reprendra) et un cercle.
 */
export function PendingTilesOpening({ pending }: { readonly pending: readonly PendingAttachment[] }) {
  if (pending.length === 0) return null;
  return (
    <div data-pending-strip-opening="" aria-busy="true" className={PENDING_STRIP_CLASS} style={PENDING_STRIP_STYLE}>
      {pending.map((attachment) => (
        <div key={attachment.localId} data-pending-tile-opening={attachment.localId} className="relative shrink-0" style={{ width: 56 }}>
          <div className={PENDING_FACE_CLASS} style={PENDING_FACE_STYLE}>
            {attachment.kind === 'image' ? <img src={previewUrlFor(attachment.localId, attachment.file)} alt="" decoding="async" className="size-full object-cover" /> : null}
            <span className="absolute inset-0 grid place-items-center">
              <MeeshyProgressRing progress={null} label={null} diameter={PENDING_RING_DIAMETER} tone="deep" scrim />
            </span>
          </div>
          <span className={PENDING_NAME_CLASS} style={{ width: 60 }}>
            {attachment.name}
          </span>
        </div>
      ))}
    </div>
  );
}
