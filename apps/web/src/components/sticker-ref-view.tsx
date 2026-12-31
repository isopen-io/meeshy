import { useEffect, useId, useMemo, useState, type CSSProperties, type ReactNode } from 'react';

import type { StickerPackRevision } from '@meeshy/shared/types/sticker-pack-revision';
import type { PackStickerRef, ProviderMediaRef, StickerRef, UserStickerRef } from '@meeshy/shared/types/sticker-ref';

import type { GifMedia } from '@/lib/api/gifs';
import { attachmentSrc } from '@/lib/api/media-url';
import { sharedLottieBytes } from '@/lib/lottie/bytes-cache';
import { packAssetUrl } from '@/lib/packs/pack-asset-url';
import { sharedStickerRevisions, type StickerRevisionStore } from '@/lib/sticker-store/revisions';
import { sharedUserStickerGrants, type UserStickerGrant, type UserStickerGrants } from '@/lib/sticker-store/user-stickers';
import { renderInstantSvg } from '@/lib/sticker-packs/render';
import { sharedProviderMedia, type ProviderMediaStore } from '@/lib/stickers/provider-media';
import { packStickerArtOf, type PackStickerArt } from '@/lib/stickers/sticker-ref-art';
import { stickerAssetOrigin, stickerFilmOf } from '@/lib/stickers/sticker-ref-film';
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
 * - `provider` : le GIF, demandé au fournisseur et chargé depuis son CDN (#26642) ; sans clé servie, retiré ou
 *   injoignable, une carte titrée à la taille du média.
 *
 * L'ATTENTE N'EST PAS L'ÉCHEC (#26350). Tant que le dessin se lit, la place
 * est TENUE à sa taille (`pending` ; par défaut un cadre vide) : ni emoji, ni
 * `alt`, ni indicateur d'attente, et rien ne saute quand le dessin paraît. Le
 * REPLI (`fallback` : l'emoji projeté, l'`alt`) ne sert qu'une fois l'échec
 * établi. Ce qui est déjà en mémoire — manifeste, octets du film, adresse
 * signée — se peint au premier rendu, à chaque montage.
 *
 * Le dessin est COUPÉ à son cadre : un film qui déborde de sa toile ne sort
 * pas de la bulle (#24022).
 */
export type StickerRefViewProps = {
  readonly reference: Exclude<StickerRef, { readonly kind: 'emoji' }>;
  /** En pixels dans une bulle, en CSS sur une scène (`max(8px, 12cqw)`). */
  readonly side: number | string;
  readonly alt: string;
  /** Ce qui reste quand le dessin ne peut pas se faire. */
  readonly fallback: ReactNode;
  /** Ce qui tient la place pendant la lecture ; par défaut un cadre vide à la taille du sticker. */
  readonly pending?: ReactNode;
  readonly revisions?: StickerRevisionStore;
  readonly userGrants?: UserStickerGrants;
  readonly providerMedia?: ProviderMediaStore;
  /** Le prisme du lecteur ; par défaut celui de la session (`useReaderLanguages`). */
  readonly prism?: readonly string[];
};

export function StickerRefView({ reference, side, alt, fallback, pending, revisions = sharedStickerRevisions, userGrants = sharedUserStickerGrants, providerMedia = sharedProviderMedia, prism }: StickerRefViewProps) {
  const held = pending ?? <span data-sticker-ref-pending role="img" aria-label={alt} style={frameStyle(side)} />;
  if (reference.kind === 'pack') return <PackStickerRefView reference={reference} side={side} alt={alt} fallback={fallback} pending={held} revisions={revisions} prism={prism} />;
  if (reference.kind === 'user') return <UserStickerRefView reference={reference} side={side} alt={alt} fallback={fallback} pending={held} grants={userGrants} />;
  return <ProviderStickerRefView reference={reference} side={side} store={providerMedia} />;
}

/**
 * UNE LECTURE ET CE QU'ELLE CONCERNE — l'état d'une vue survit au changement
 * de sa référence : sans la clé, une vue réutilisée prendrait la lecture de la
 * précédente pour la sienne, et son échec pour le sien.
 */
type Read<T> = { readonly key: string; readonly value: T | null };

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
  pending,
  revisions,
  prism,
}: {
  readonly reference: PackStickerRef;
  readonly side: number | string;
  readonly alt: string;
  readonly fallback: ReactNode;
  readonly pending: ReactNode;
  readonly revisions: StickerRevisionStore;
  readonly prism: readonly string[] | undefined;
}) {
  const { pack, rev } = reference;
  const key = `${pack}@${rev}`;
  const { languages: readerLanguages } = useReaderLanguages();
  const languages = prism ?? readerLanguages;
  const [read, setRead] = useState<Read<StickerPackRevision> | null>(null);
  useEffect(() => {
    if (revisions.peek(pack, rev) !== undefined) return undefined;
    let live = true;
    void revisions.load(pack, rev).then((loaded) => {
      if (live) setRead({ key, value: loaded });
    });
    return () => {
      live = false;
    };
  }, [key, pack, rev, revisions]);

  const revision = revisions.peek(pack, rev) ?? (read?.key === key ? read.value : undefined);
  if (revision === undefined) return <>{pending}</>;
  const art = revision === null ? null : packStickerArtOf({ revision, ref: reference, prism: languages });
  if (art === null) return <>{fallback}</>;
  return <PackArtView art={art} side={side} alt={art.name === '' ? alt : `Sticker ${art.name}`} fallback={fallback} pending={pending} />;
}

function PackArtView({ art, side, alt, fallback, pending }: { readonly art: PackStickerArt; readonly side: number | string; readonly alt: string; readonly fallback: ReactNode; readonly pending: ReactNode }) {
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
    <FilmArt art={art} side={side} alt={alt} fallback={fallback} pending={pending} zones={zones} />
  );
}

function WebpArt({ art, side, alt, fallback, zones }: { readonly art: PackStickerArt; readonly side: number | string; readonly alt: string; readonly fallback: ReactNode; readonly zones: ReactNode }) {
  const [broken, setBroken] = useState(false);
  if (broken) return <>{fallback}</>;
  return (
    <span data-sticker-ref="pack" data-sticker-format="webp" role="img" aria-label={alt} style={frameStyle(side)}>
      <img alt="" decoding="async" style={{ ...FILL, objectFit: 'contain' }} src={packAssetUrl(art.asset.src, stickerAssetOrigin())} onError={() => setBroken(true)} />
      {zones}
    </span>
  );
}

/**
 * LE FILM — ses octets déjà chargés (`sharedLottieBytes.peek`) le montent au
 * premier rendu ; sinon la place est tenue le temps de les lire. Sous
 * « Réduire les animations », la couche se monte arrêtée sur sa première image.
 */
function FilmArt({ art, side, alt, fallback, pending, zones }: { readonly art: PackStickerArt; readonly side: number | string; readonly alt: string; readonly fallback: ReactNode; readonly pending: ReactNode; readonly zones: ReactNode }) {
  const { src, sha256, bytes } = art.asset;
  const film = useMemo(() => stickerFilmOf({ src, sha256, bytes }), [src, sha256, bytes]);
  const [read, setRead] = useState<Read<true> | null>(null);
  useEffect(() => {
    if (sharedLottieBytes.peek(film.key) !== undefined) return undefined;
    let live = true;
    void film.load().then(
      (loaded) => live && setRead({ key: film.key, value: loaded === null ? null : true }),
      () => live && setRead({ key: film.key, value: null }),
    );
    return () => {
      live = false;
    };
  }, [film]);
  const loaded = sharedLottieBytes.peek(film.key) !== undefined ? true : read?.key === film.key ? read.value : undefined;
  if (loaded === undefined) return <>{pending}</>;
  if (loaded === null) return <>{fallback}</>;
  return (
    <span data-sticker-ref="pack" data-sticker-format="lottie" role="img" aria-label={alt} style={frameStyle(side)}>
      <span style={FILL}>
        <LottieLayer sourceKey={src} load={film.load} still className="block h-full w-full" />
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
  pending,
  grants,
}: {
  readonly reference: UserStickerRef;
  readonly side: number | string;
  readonly alt: string;
  readonly fallback: ReactNode;
  readonly pending: ReactNode;
  readonly grants: UserStickerGrants;
}) {
  const { id } = reference;
  const [read, setRead] = useState<Read<UserStickerGrant> | null>(null);
  const [brokenUrl, setBrokenUrl] = useState<string | null>(null);
  useEffect(() => {
    if (grants.peek(id) !== undefined) return undefined;
    let live = true;
    void grants.load(id).then((loaded) => {
      if (live) setRead({ key: id, value: loaded });
    });
    return () => {
      live = false;
    };
  }, [id, grants]);
  const grant = grants.peek(id) ?? (read?.key === id ? read.value : undefined);
  if (grant === undefined) return <>{pending}</>;
  if (grant === null || brokenUrl === grant.url) return <>{fallback}</>;
  return (
    <span data-sticker-ref="user" role="img" aria-label={reference.alt === '' ? alt : reference.alt} style={frameStyle(side)}>
      <img alt="" decoding="async" style={{ ...FILL, objectFit: 'contain' }} src={attachmentSrc(grant.url)} onError={() => setBrokenUrl(grant.url)} />
    </span>
  );
}

/**
 * Un média de fournisseur, à SA proportion, tenu dans le carré de la bulle. Pendant la lecture la place est tenue, vide ;
 * la carte titrée ne sert qu'une fois l'absence établie. L'image se charge depuis le CDN du fournisseur, sans adresse de page.
 */
function ProviderStickerRefView({ reference, side, store }: { readonly reference: ProviderMediaRef; readonly side: number | string; readonly store: ProviderMediaStore }) {
  const key = `${reference.provider}:${reference.media}:${reference.slug}`;
  const [read, setRead] = useState<Read<GifMedia> | null>(null);
  const [brokenUrl, setBrokenUrl] = useState<string | null>(null);
  useEffect(() => {
    if (store.peek(reference) !== undefined) return undefined;
    let live = true;
    void store.load(reference).then((loaded) => {
      if (live) setRead({ key, value: loaded });
    });
    return () => {
      live = false;
    };
    // La référence est désignée par sa clé : le message en rend un objet neuf à chaque lecture.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, store]);
  const known = store.peek(reference);
  const media = known === undefined && read?.key === key ? read.value : known;
  const label = reference.title.trim() === '' ? 'GIF' : reference.title;
  const box: CSSProperties =
    typeof side === 'number'
      ? (() => {
          const scale = Math.min(side / reference.width, side / reference.height);
          return { width: Math.max(1, Math.round(reference.width * scale)), height: Math.max(1, Math.round(reference.height * scale)) };
        })()
      : { width: side, aspectRatio: `${reference.width} / ${reference.height}` };
  if (media === undefined) return <span data-sticker-ref-pending role="img" aria-label={label} style={{ ...frameStyle(side), ...box }} />;
  if (media !== null && brokenUrl !== media.url) {
    return (
      <span data-sticker-ref="provider" role="img" aria-label={label} style={{ ...frameStyle(side), ...box }}>
        <img alt="" decoding="async" referrerPolicy="no-referrer" style={{ ...FILL, objectFit: 'contain' }} src={media.url} onError={() => setBrokenUrl(media.url)} />
      </span>
    );
  }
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
