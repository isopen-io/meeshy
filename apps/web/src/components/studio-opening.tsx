import { useState } from 'react';

import { useObjectUrl } from '@/lib/game-photo/use-object-url';
import { firstFrameSrc } from '@/lib/media/local-media';

import { OpeningVeil } from './piece-opening';

const MEDIA_CLASS = 'col-start-1 row-start-1 max-h-full max-w-full object-contain';

/** CE QUI PARAÎT PENDANT QUE LE STUDIO SE CHARGE (#26812) — l'image choisie, sous le voile d'attente. */
export function StudioOpening({ file = null, onCancel }: { readonly file?: File | null; readonly onCancel: () => void }) {
  const url = useObjectUrl(file);
  const [unreadable, setUnreadable] = useState(false);
  const isVideo = file?.type.startsWith('video/') === true;
  return (
    <OpeningVeil name={file?.name} onCancel={onCancel}>
      {url === null || unreadable ? null : isVideo ? (
        <video src={firstFrameSrc(url)} muted playsInline preload="metadata" aria-hidden className={MEDIA_CLASS} onError={() => setUnreadable(true)} />
      ) : (
        <img src={url} alt="" decoding="async" className={MEDIA_CLASS} onError={() => setUnreadable(true)} />
      )}
    </OpeningVeil>
  );
}
