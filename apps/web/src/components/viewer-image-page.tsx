import { useRef, useState } from 'react';

import { maskedAttachment } from '@meeshy/shared/utils/attachment-protection';

import type { Attachment } from '@/lib/api/types';
import { attachmentSrc } from '@/lib/api/media-url';
import type { ConversationsDeps } from '@/lib/api/conversations';
import { useMediaLoadFailure } from '@/lib/media/media-failure';
import { thumbHashPlaceholder } from '@/lib/media/thumbhash';
import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage, type InterfaceLanguage } from '@/lib/interface-language';
import { READER_LOCALE } from '@/lib/reader';
import { electDescription } from '@/lib/view/media';
import { DOUBLE_TAP_SCALE, UNZOOMED, viewerZoomTransform, type ViewerZoom } from '@/lib/view/media-stage';
import { PROTECTED_ATTACHMENT_KEY, kindOf } from '@/lib/view/message';
import { useAttachmentOpenReport } from '@/lib/view/use-attachment-open-report';
import { useViewerPinch } from '@/lib/view/use-viewer-pinch';

import { Glyph } from './glyph';
import { MediaUnavailable } from './media-unavailable';
import { GLYPH_SIZE } from './ui-chrome';

/**
 * LES PAGES IMAGE, FOND ET MASQUÉE DE LA VISIONNEUSE (#21601) — extraites de
 * `media-viewer.tsx`, qui ne garde que l'orchestration (pagination, gestes,
 * chrome) ; les pages vidéo, audio et scène vivent déjà chez elles.
 */

export function ViewerImagePage({
  attachment,
  languages,
  displayLanguage,
  fallbackLanguage,
  isActive,
  isMine,
  deps,
  language,
  onZoomChange,
}: {
  /** ZOOMER FAIT CÉDER LE CHROME (#8644) : la visionneuse l'apprend d'ici. */
  readonly onZoomChange?: (zoomed: boolean) => void;
  readonly attachment: Attachment;
  readonly languages: readonly string[];
  readonly displayLanguage?: string;
  readonly fallbackLanguage: string;
  readonly language: InterfaceLanguage;
  /** LA PAGE COURANTE (#7363, W6) — déclenche le rapport d'ouverture
   * (`useAttachmentOpenReport`) quand elle le devient. */
  readonly isActive: boolean;
  readonly isMine: boolean;
  readonly deps?: ConversationsDeps;
}) {
  useAttachmentOpenReport({ attachmentId: attachment.id, isActive, isMine, ...(deps !== undefined ? { deps } : {}) });
  const described = electDescription({ attachment, readerLanguages: languages, displayLanguage, fallbackLanguage });
  const lang = described.language !== READER_LOCALE ? described.language : undefined;
  const [zoom, setZoom] = useState<ViewerZoom>(UNZOOMED);
  const imageRef = useRef<HTMLImageElement>(null);
  const pinch = useViewerPinch({
    zoom,
    image: imageRef,
    onCommit: (next) => {
      setZoom(next);
      onZoomChange?.(next.scale > 1);
    },
  });
  const placeholder = thumbHashPlaceholder(attachment.thumbHash);
  const src = attachment.fileUrl === '' ? '' : attachmentSrc(attachment.fileUrl);
  const failure = useMediaLoadFailure(src);

  /* UN FICHIER INTROUVABLE (#8141) : l'état dessiné REMPLACE l'image — jamais
     l'icône brisée du navigateur avec le nom de fichier (son `alt`) au
     centre. Le fond ThumbHash, lui, est retiré : il peindrait un média qui
     n'existe plus. « Réessayer » seulement si l'échec est transitoire. */
  if (src === '' || failure.failed) {
    return (
      <div data-viewer-media-failed className="relative flex size-full items-center justify-center overflow-hidden">
        <MediaUnavailable language={language} {...(failure.retryable ? { onRetry: failure.retry } : {})} />
      </div>
    );
  }

  return (
    <div
      className="relative flex size-full items-center justify-center overflow-hidden"
      style={{ touchAction: 'none', ...(placeholder !== undefined ? { backgroundImage: `url("${placeholder}")`, backgroundSize: 'cover' } : {}) }}
      {...pinch}
      onDoubleClick={(event) => {
        event.stopPropagation();
        const next = zoom.scale > 1 ? 1 : DOUBLE_TAP_SCALE;
        setZoom({ ...UNZOOMED, scale: next });
        onZoomChange?.(next > 1);
      }}
    >
      <img
        ref={imageRef}
        key={failure.attempt}
        src={src}
        onError={failure.onError}
        alt={described.text}
        {...(lang !== undefined ? { lang } : {})}
        className="media-viewer-media transition-transform"
        style={{ transform: viewerZoomTransform(zoom), transformOrigin: zoom.origin }}
        draggable={false}
      />
    </div>
  );
}

/** Le fond d'une page dont l'écran arrive encore — le ThumbHash, sauf d'une pièce masquée (#7091). */
export function ViewerBackdropPage({ attachment }: { readonly attachment: Attachment }) {
  const placeholder = maskedAttachment(attachment) ? undefined : thumbHashPlaceholder(attachment.thumbHash);
  return (
    <div
      className="size-full bg-media-backdrop"
      style={placeholder !== undefined ? { backgroundImage: `url("${placeholder}")`, backgroundSize: 'cover' } : undefined}
    />
  );
}

/**
 * `ViewerMaskedPage` (#6189, cycle 125) — LE DÉFAUT trouvé par
 * `media-viewer.test.tsx` : `items` (le tableau `visual` ENTIER, D-41) porte
 * une pièce MASQUÉE à SA position, et `MediaGrid` ne pose aucun bouton
 * dessus (aucun tap direct) — mais une flèche ou la pellicule, depuis une
 * page VOISINE déjà ouverte, l'atteignait quand même. `ViewerImagePage`/
 * `ViewerVideoPage` ne consultaient `maskedAttachment` nulle part : la page
 * active rendait le VRAI `<img>`/`<video>`, URL en clair.
 *
 * Même vocabulaire que `MaskedAttachment` (`masked-attachment.tsx`), à
 * l'échelle PLEIN CADRE : ni fichier, ni URL, ni vignette (cycle 125, « une
 * protection de contenu se mesure sur tout ce que la charge TRANSPORTE »).
 */
export function ViewerMaskedPage({ attachment }: { readonly attachment: Attachment }) {
  const kind = kindOf(attachment);
  /* LE LIBELLÉ VIENT DU CATALOGUE (#7337) — la MÊME table que la tuile
     (`PROTECTED_ATTACHMENT_KEY`, `lib/view/message.ts`), jamais une seconde carte :
     « un second vocabulaire ferait dire deux choses différentes à l'œil et à
     l'oreille pour un même état ». `file` n'atteint pas cette page (la
     visionneuse ne pagine que le VISUEL, D-41) — la table le porte quand
     même, parce qu'elle est la carte du TYPE, pas celle de cette page. */
  const libelle = translate(currentInterfaceLanguage(), PROTECTED_ATTACHMENT_KEY[kind]);
  return (
    <div
      data-protected-attachment="hidden"
      role="img"
      aria-label={libelle}
      className="flex size-full flex-col items-center justify-center gap-2 bg-media-backdrop text-on-media-3"
    >
      <Glyph name={kind === 'video' ? 'fillPlay' : 'image'} size={40} className="opacity-40" />
      <Glyph name="eyeSlash" size={GLYPH_SIZE.lg} className="opacity-40" />
      <span className="text-mini">{libelle}</span>
    </div>
  );
}
