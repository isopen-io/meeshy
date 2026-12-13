import type { ReactNode } from 'react';

import { meeStickerOfTemplate } from '@/lib/mee/catalog';
import { renderMeeSticker } from '@/lib/mee/render';

/**
 * **UN STICKER MEE POSÉ SUR LA SCÈNE** (#22969) — redessiné par le moteur Mee
 * avec les valeurs posées, comme dans la bulle (`mee-sticker-bubble.tsx`),
 * mais dans le carré `1em` que la couche dimensionne en unités de scène :
 * net à toute échelle, animé (le CSS du sticker ne joue que sous
 * `prefers-reduced-motion: no-preference`, `lib/mee/motion.ts`). Chargé à la
 * demande : une scène sans Mee ne paie pas les deux cents dessins. Un gabarit
 * que ce binaire ne connaît pas rend `fallback`.
 */
export default function SceneStickerMee({
  templateId,
  slots,
  uid,
  size,
  fallback,
}: {
  readonly templateId: string;
  readonly slots: Readonly<Record<string, string>>;
  readonly uid: string;
  readonly size: string;
  readonly fallback: ReactNode;
}) {
  const mee = meeStickerOfTemplate(templateId);
  if (mee === undefined) return <>{fallback}</>;
  return (
    <span
      data-scene-sticker="mee"
      role="img"
      aria-label={mee.title}
      style={{ display: 'inline-block', width: '1em', height: '1em', fontSize: size, lineHeight: 0 }}
      dangerouslySetInnerHTML={{ __html: renderMeeSticker(mee, { uid, slots }) }}
    />
  );
}
