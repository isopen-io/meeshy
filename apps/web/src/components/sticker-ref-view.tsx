import { useEffect, useId, useMemo, useState, type CSSProperties, type ReactNode } from 'react';

import type { PackStickerRef, ProviderMediaRef, StickerRef, UserStickerRef } from '@meeshy/shared/types/sticker-ref';

import { apiConfig } from '@/lib/api/config';
import { attachmentSrc } from '@/lib/api/media-url';
import { sharedLottieBytes } from '@/lib/lottie/bytes-cache';
import { lottieBytesLoader } from '@/lib/lottie/sources';
import { usePrefersReducedMotion } from '@/lib/lottie/use-reduced-motion';
import { packAssetUrl } from '@/lib/packs/pack-asset-url';
import { sharedStickerRevisions, type StickerRevisionStore } from '@/lib/sticker-store/revisions';
import { sharedUserStickerGrants, type UserStickerGrants } from '@/lib/sticker-store/user-stickers';
import { renderInstantSvg } from '@/lib/sticker-packs/render';
import { packStickerArtOf, type PackStickerArt } from '@/lib/stickers/sticker-ref-art';
import { useReaderLanguages } from '@/lib/view/use-reader';

import { LottieLayer } from './lottie-layer';

/**
 * UN STICKER PAR SA RÉFÉRENCE (#23218) — le message ne porte aucune image :
 * l'adresse d'un item (`pack`), d'un sticker de bibliothèque (`user`) ou d'un
 * média de fournisseur (`provider`). L'emoji (`emoji`) se dessine par son
 * glyphe chez l'hôte.
 *
 * - `pack` : le manifeste de SA version (immuable), la variante du Prisme du
 *   lecteur, son actif WebP (`<img>`) ou son film (couche Lottie, empreinte
 *   complète vérifiée), et les textes de ses zones posés au-dessus ;
 * - `user` : l'adresse SIGNÉE que la passerelle remet au lecteur autorisé ;
 * - `provider` : une carte titrée à la taille du média.
 *
 * Tant que le dessin n'est pas prêt, et s'il ne peut pas l'être, l'hôte sert
 * son REPLI (`fallback` : l'emoji projeté, l'`alt`) — jamais un indicateur
 * d'attente. Le dessin est COUPÉ à son cadre : un film qui déborde de sa toile
 * ne sort pas de la bulle (#24022).
 */
export type StickerRefViewProps = {
  readonly reference: Exclude<StickerRef, { readonly kind: 'emoji' }>;
  /** En pixels dans une bulle, en CSS sur une scène (`max(8px, 12cqw)`). */
  readonly side: number | string;
  readonly alt: string;
  readonly fallback: ReactNode;
  readonly revisions?: StickerRevisionStore;
  readonly userGrants?: UserStickerGrants;
  /** Le prisme du lecteur ; par défaut celui de la session (`useReaderLanguages`). */
  readonly prism?: readonly string[];
};

export function StickerRefView({ reference, side, alt, fallback, revisions = sharedStickerRevisions, userGrants = sharedUserStickerGrants, prism }: StickerRefViewProps) {
  if (reference.kind === 'pack') return <PackStickerRefView reference={reference} side={side} alt={alt} fallback={fallback} revisions={revisions} prism={prism} />;
  if (reference.kind === 'user') return <UserStickerRefView reference={reference} side={side} alt={alt} fallback={fallback} grants={userGrants} />;
  return <ProviderStickerRefView reference={reference} side={side} />;
}

const apiOrigin = (): string => {
  try {
    return new URL(apiConfig.base === '' ? location.href : apiConfig.base, location.href).origin;
  } catch {
    return '';
  }
};

/** Le cadre du sticker : carré, à la taille de la bulle, et coupant ce qui en déborde. */
const frameStyle = (side: number | string): CSSProperties => ({
  position: 'relative',
  display: 'inline-block',
  width: side,
  maxWidth: '100%',
  aspectRatio: '1 / 1',
  overflow: 'hidden',
  contain: 'paint',
  verticalAlign: 'top',
});

const FILL: CSSProperties = { position: 'absolute', inset: 0, width: '100%', height: '100%' };

function PackStickerRefView({
  reference,
  side,
  alt,
  fallback,
  revisions,
  prism,
}: {
  readonly reference: PackStickerRef;
  readonly side: number | string;
  readonly alt: string;
  readonly fallback: ReactNode;
  readonly revisions: StickerRevisionStore;
  readonly prism: readonly string[] | undefined;
}) {
  const { pack, rev } = reference;
  const { languages: readerLanguages } = useReaderLanguages();
  const languages = prism ?? readerLanguages;
  const [revision, setRevision] = useState(() => revisions.peek(pack, rev) ?? null);
  useEffect(() => {
    const known = revisions.peek(pack, rev);
    if (known !== undefined) {
      setRevision(known);
      return undefined;
    }
    let live = true;
    void revisions.load(pack, rev).then((loaded) => {
      if (live) setRevision(loaded);
    });
    return () => {
      live = false;
    };
  }, [pack, rev, revisions]);

  const art = revision === null ? null : packStickerArtOf({ revision, ref: reference, prism: languages });
  if (art === null) return <>{fallback}</>;
  return <PackArtView art={art} side={side} alt={alt} fallback={fallback} />;
}

function PackArtView({ art, side, alt, fallback }: { readonly art: PackStickerArt; readonly side: number | string; readonly alt: string; readonly fallback: ReactNode }) {
  const uid = useId();
  const zones =
    art.zones.length === 0 ? null : (
      <span
        aria-hidden
        data-sticker-ref-zones
        style={FILL}
        dangerouslySetInnerHTML={{ __html: renderInstantSvg({ title: alt, zones: art.zones, gauges: art.gauges }, { slots: art.slots, uid: `ref-${uid}` }) }}
      />
    );
  return art.format === 'webp' ? (
    <WebpArt art={art} side={side} alt={alt} fallback={fallback} zones={zones} />
  ) : (
    <FilmArt art={art} side={side} alt={alt} fallback={fallback} zones={zones} />
  );
}

function WebpArt({ art, side, alt, fallback, zones }: { readonly art: PackStickerArt; readonly side: number | string; readonly alt: string; readonly fallback: ReactNode; readonly zones: ReactNode }) {
  const [broken, setBroken] = useState(false);
  if (broken) return <>{fallback}</>;
  return (
    <span data-sticker-ref="pack" data-sticker-format="webp" role="img" aria-label={alt} style={frameStyle(side)}>
      <img alt="" decoding="async" style={{ ...FILL, objectFit: 'contain' }} src={packAssetUrl(art.asset.src, apiOrigin())} onError={() => setBroken(true)} />
      {zones}
    </span>
  );
}

function FilmArt({ art, side, alt, fallback, zones }: { readonly art: PackStickerArt; readonly side: number | string; readonly alt: string; readonly fallback: ReactNode; readonly zones: ReactNode }) {
  const reduced = usePrefersReducedMotion();
  const { src, sha256, bytes } = art.asset;
  const load = useMemo(() => {
    const origin = apiOrigin();
    return sharedLottieBytes(`${origin}|${src}|${sha256}`, lottieBytesLoader({ src, sha256, bytes }, { origin }));
  }, [src, sha256, bytes]);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (reduced) return undefined;
    let live = true;
    void load().then((loaded) => {
      if (live) setReady(loaded !== null);
    });
    return () => {
      live = false;
    };
  }, [load, reduced]);
  if (reduced || !ready) return <>{fallback}</>;
  return (
    <span data-sticker-ref="pack" data-sticker-format="lottie" role="img" aria-label={alt} style={frameStyle(side)}>
      <span style={FILL}>
        <LottieLayer sourceKey={src} load={load} className="block h-full w-full" />
      </span>
      {zones}
    </span>
  );
}

function UserStickerRefView({
  reference,
  side,
  alt,
  fallback,
  grants,
}: {
  readonly reference: UserStickerRef;
  readonly side: number | string;
  readonly alt: string;
  readonly fallback: ReactNode;
  readonly grants: UserStickerGrants;
}) {
  const { id } = reference;
  const [grant, setGrant] = useState(() => grants.peek(id) ?? null);
  const [broken, setBroken] = useState(false);
  useEffect(() => {
    const known = grants.peek(id);
    if (known !== undefined) {
      setGrant(known);
      return undefined;
    }
    let live = true;
    void grants.load(id).then((loaded) => {
      if (live) setGrant(loaded);
    });
    return () => {
      live = false;
    };
  }, [id, grants]);
  if (grant === null || broken) return <>{fallback}</>;
  return (
    <span data-sticker-ref="user" role="img" aria-label={reference.alt === '' ? alt : reference.alt} style={frameStyle(side)}>
      <img alt="" decoding="async" style={{ ...FILL, objectFit: 'contain' }} src={attachmentSrc(grant.url)} onError={() => setBroken(true)} />
    </span>
  );
}

/** La carte d'un média de fournisseur, à SA proportion, tenue dans le carré de la bulle. Sa résolution chez le fournisseur relève de #23223. */
function ProviderStickerRefView({ reference, side }: { readonly reference: ProviderMediaRef; readonly side: number | string }) {
  const label = reference.title.trim() === '' ? 'GIF' : reference.title;
  const box: CSSProperties =
    typeof side === 'number'
      ? (() => {
          const scale = Math.min(side / reference.width, side / reference.height);
          return { width: Math.max(1, Math.round(reference.width * scale)), height: Math.max(1, Math.round(reference.height * scale)) };
        })()
      : { width: side, aspectRatio: `${reference.width} / ${reference.height}` };
  return (
    <span
      data-sticker-ref="provider"
      role="img"
      aria-label={label}
      className="grid place-items-center rounded-chip px-3 text-center text-body font-semibold"
      style={{ ...box, maxWidth: '100%', overflow: 'hidden', backgroundColor: 'var(--color-ios-card)', color: 'var(--color-ios-ink-3)' }}
    >
      {label}
    </span>
  );
}
