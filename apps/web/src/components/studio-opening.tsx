import { useState } from 'react';

import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { useObjectUrl } from '@/lib/game-photo/use-object-url';
import { firstFrameSrc } from '@/lib/media/local-media';

import { Glyph } from './glyph';
import { MeeshyProgressRing } from './kit/meeshy-progress-ring';

/**
 * CE QUI PARAÎT PENDANT QUE LE STUDIO SE CHARGE (#26812) — l'image choisie, et
 * un cercle. La couche couvre l'écran : ✕ en sort, même si le studio n'arrive
 * jamais (réseau coupé).
 */
export function StudioOpening({ file = null, onCancel }: { readonly file?: File | null; readonly onCancel: () => void }) {
  const url = useObjectUrl(file);
  const [unreadable, setUnreadable] = useState(false);
  const language = currentInterfaceLanguage();
  const loading = translate(language, 'media.buffering');
  const isVideo = file?.type.startsWith('video/') === true;
  const media = 'col-start-1 row-start-1 max-h-full max-w-full object-contain';
  return (
    <div data-studio-opening="" aria-busy="true" className="fixed inset-0 z-50 grid place-items-center overflow-hidden bg-media-backdrop">
      {url === null || unreadable ? null : isVideo ? (
        <video src={firstFrameSrc(url)} muted playsInline preload="metadata" aria-hidden className={media} onError={() => setUnreadable(true)} />
      ) : (
        <img src={url} alt="" decoding="async" className={media} onError={() => setUnreadable(true)} />
      )}
      <span className="z-10 col-start-1 row-start-1">
        <MeeshyProgressRing progress={null} label={file?.name ?? loading} busyText={loading} diameter={48} tone="deep" scrim />
      </span>
      <button
        type="button"
        data-studio-opening-cancel=""
        onClick={onCancel}
        aria-label={translate(language, 'common.close')}
        className="btn-press absolute z-10 grid size-11 place-items-center rounded-full text-on-media focus-visible:outline-2"
        style={{ insetInlineStart: 12, top: 'max(12px, env(safe-area-inset-top))', backgroundColor: 'var(--color-scrim)', outlineColor: 'var(--color-on-media)' }}
      >
        <Glyph name="x" size={16} />
      </button>
    </div>
  );
}
