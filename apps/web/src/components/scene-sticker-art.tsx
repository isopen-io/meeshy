import { Suspense, lazy, useEffect, useState, type CSSProperties } from 'react';

import { frozenCatalogueSrc } from '@/lib/canvas/sticker-frozen';
import type { StickerRendition } from '@/lib/canvas/sticker-rendition';
import { usePrefersReducedMotion } from '@/lib/lottie/use-reduced-motion';

/** Le moteur Mee (deux cents dessins) n'entre qu'avec le premier Mee posé. */
const SceneStickerMee = lazy(() => import('./scene-sticker-mee'));

const StickerRefView = lazy(() => import('./sticker-ref-view').then((m) => ({ default: m.StickerRefView })));

/**
 * **LE DESSIN D'UN STICKER** (#22969) — la cascade `stickerRenditions` peinte
 * dans un carré `1em` dont `size` (une longueur CSS) fixe le côté : la scène
 * y passe ses unités de conteneur, la loupe du lecteur une taille d'écran. La
 * tête de la cascade est essayée ; si elle manque (SVG introuvable, image
 * brisée, Mee inconnu), la QUEUE prend sa place, jusqu'au glyphe, qui ne
 * manque jamais. `uid` préfixe les identifiants internes d'un Mee : unique
 * dans le document hôte.
 */
export function SceneStickerArt({
  renditions,
  size,
  uid,
}: {
  readonly renditions: readonly StickerRendition[];
  readonly size: string;
  readonly uid: string;
}) {
  const [failed, setFailed] = useState(false);
  const [head, ...tail] = renditions;
  if (head === undefined) return null;
  const rest = <SceneStickerArt renditions={tail} size={size} uid={uid} />;
  if (failed) return rest;
  const fail = () => setFailed(true);
  const label = nameOf(renditions);
  switch (head.kind) {
    case 'ref': {
      /* L'attente n'est pas l'échec (#26350) : le glyphe de la queue ne tient pas la place d'un dessin qui se lit. */
      const pending = tail[0] === undefined || tail[0].kind === 'glyph' ? <span aria-hidden="true" data-scene-sticker="pending" style={{ ...squareOf(size), display: 'inline-block' }} /> : rest;
      return (
        <Suspense fallback={pending}>
          <StickerRefView reference={head.ref} side={size} alt={label} fallback={rest} pending={pending} />
        </Suspense>
      );
    }
    case 'catalogue':
      return <CatalogueArt asset={head.asset} size={size} label={label} onFail={fail} />;
    case 'mee':
      return (
        <Suspense fallback={rest}>
          <SceneStickerMee templateId={head.templateId} slots={head.slots} uid={uid} size={size} fallback={rest} />
        </Suspense>
      );
    case 'image':
      return <img data-scene-sticker="image" src={head.src} alt={label} draggable={false} style={squareOf(size)} onError={fail} />;
    case 'glyph':
      return (
        <span role="img" aria-label={head.glyph} style={{ fontSize: size, lineHeight: 1 }}>
          {head.glyph}
        </span>
      );
  }
}

/** Le nom d'un dessin sans titre propre : l'emoji de repli, que la cascade garde en dernier. */
const nameOf = (renditions: readonly StickerRendition[]): string => {
  const last = renditions[renditions.length - 1];
  return last?.kind === 'glyph' ? last.glyph : '';
};

const squareOf = (size: string): CSSProperties => ({ width: '1em', height: '1em', fontSize: size, objectFit: 'contain' });

function CatalogueArt({
  asset,
  size,
  label,
  onFail,
}: {
  readonly asset: string;
  readonly size: string;
  readonly label: string;
  readonly onFail: () => void;
}) {
  const reduced = usePrefersReducedMotion();
  const [frozen, setFrozen] = useState<{ readonly asset: string; readonly src: string } | null>(null);
  useEffect(() => {
    if (!reduced) return undefined;
    let live = true;
    frozenCatalogueSrc(asset).then(
      (src) => live && setFrozen({ asset, src }),
      () => live && onFail(),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reduced, asset]);
  const src = reduced ? (frozen?.asset === asset ? frozen.src : undefined) : asset;
  /* Figé en préparation : la place est tenue, rien ne bouge encore. */
  if (src === undefined) return <span aria-hidden="true" style={{ ...squareOf(size), display: 'inline-block' }} />;
  return <img data-scene-sticker="catalogue" src={src} alt={label} decoding="async" draggable={false} style={squareOf(size)} onError={onFail} />;
}
