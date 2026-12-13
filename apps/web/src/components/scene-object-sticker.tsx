import { objectMediaSrc, type SceneCarrier } from '@/lib/canvas/carrier';
import type { CanvasObject } from '@/lib/canvas/document';
import { STICKER_MIN_PX, stickerWidthFraction } from '@/lib/canvas/sticker';
import { stickerRenditions } from '@/lib/canvas/sticker-rendition';
import { cqw } from '@/lib/canvas/units';

import type { SceneClockHandle } from './scene-clock';
import { SceneObjectFrame } from './scene-object-frame';
import { SceneStickerArt } from './scene-sticker-art';

/**
 * Un STICKER — son GABARIT redessiné (un `cat.<id>` par le SVG du catalogue,
 * un `mee.<id>` par le moteur Mee, #22969), sinon l'image jointe, l'emoji, et
 * le repli générique (`stickerRenditions`, jamais rejeté tant qu'une source
 * est désignée). Le MOUVEMENT posé (`payload.animation`) n'est PAS rendu —
 * décoration FIXE, décision « propriété, pas kind »
 * (`meeshy-composer-modele.md:82-124`, #4911, § 9 Q9) ; l'animation PROPRE au
 * dessin, elle, joue.
 */
export function SceneObjectSticker({
  object,
  carrier,
  clock,
}: {
  readonly object: CanvasObject;
  readonly carrier: SceneCarrier;
  readonly clock: SceneClockHandle | null;
}) {
  const { payload } = object;
  const renditions = stickerRenditions(payload, objectMediaSrc(object, carrier));
  if (renditions.length === 0) return null;
  const baseSize = typeof payload.baseSize === 'number' ? payload.baseSize : undefined;
  // `max(8px, Ncqw)` — le plancher de `CanvasGeometry.stickerFontSize`, posé
  // ICI parce qu'il est en PIXELS : `stickerWidthFraction` ne connaît que
  // l'espace design (revue-correction #6901, T-D10c).
  const size = `max(${STICKER_MIN_PX}px, ${cqw(stickerWidthFraction(baseSize, object.transform.scale))})`;

  return (
    <SceneObjectFrame object={object} kind="sticker" clock={clock}>
      <SceneStickerArt renditions={renditions} size={size} uid={`scene-${object.id}`} />
    </SceneObjectFrame>
  );
}
