import { useEffect, useState, type ReactNode } from 'react';

import { catalogueAssetOfTemplate } from '@/lib/stickers/catalogue';
import { useReaderLanguages } from '@/lib/view/use-reader';
import { staticCatalogueSvg } from '@/lib/stickers/catalogue-file';
import { withoutFusionLegend, type StickerFusionView } from '@/lib/stickers/sticker-duos';
import { prefersReducedMotion } from '@/lib/view/reduced-motion';

/**
 * **LA FUSION DE DEUX MOITIÉS** (#22853) — le sticker entier que deux
 * personnes ont composé en se répondant. Son côté est celui que l'hôte a
 * tiré de la loi de taille partagée (`stickerDisplaySide`, fusion ×1,4 —
 * `stickers-a-deux.md`),
 * légendé par le client dans la langue du lecteur (le calque légendé du
 * dessin est retiré), signé de ses deux auteurs. Avec « Réduire les
 * animations », il s'affiche à sa pose de repos.
 *
 * Tant que le dessin se charge, ou s'il manque, la moitié reçue reste à sa
 * place : le sticker n'est jamais vide.
 */

const svgUri = (svg: string): string => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

const authorsOf = (authors: readonly [string, string], language: string): string => {
  const named = authors.filter((name) => name !== '');
  return named.length === 0 ? '' : new Intl.ListFormat(language, { type: 'conjunction' }).format(named);
};

const fetchSvg = async (path: string): Promise<string> => {
  const response = await fetch(path);
  if (!response.ok) throw new Error(`fusion-${response.status}`);
  return response.text();
};

export default function StickerFusion({
  view,
  side,
  fallback,
  fetchText = fetchSvg,
}: {
  readonly view: StickerFusionView;
  readonly side: number;
  readonly fallback: ReactNode;
  readonly fetchText?: (path: string) => Promise<string>;
}) {
  const [src, setSrc] = useState<string | null>(null);
  const { languages } = useReaderLanguages();
  const asset = catalogueAssetOfTemplate(view.templateId, languages);
  useEffect(() => {
    if (asset === null) return undefined;
    let live = true;
    fetchText(asset).then(
      (svg) => {
        const bare = withoutFusionLegend(svg);
        if (live) setSrc(svgUri(prefersReducedMotion() ? staticCatalogueSvg(bare) : bare));
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [asset, fetchText]);

  if (src === null) return <>{fallback}</>;
  const authors = authorsOf(view.authors, view.language);
  const label = [view.title, authors].filter((part) => part !== '').join(', ');
  return (
    <figure data-sticker-fusion className="m-0 flex flex-col items-center" style={{ maxWidth: '100%' }}>
      <img src={src} alt={label} width={side} height={side} decoding="async" style={{ objectFit: 'contain', maxWidth: '100%', height: 'auto' }} />
      <figcaption aria-hidden lang={view.language} className="text-center" style={{ maxWidth: side }}>
        {view.title !== '' ? (
          <span data-sticker-fusion-title className="block text-body font-semibold" style={{ color: 'var(--color-ios-ink)' }}>
            {view.title}
          </span>
        ) : null}
        {authors !== '' ? (
          <span data-sticker-fusion-authors className="block text-caption" style={{ color: 'var(--color-ios-ink-3)' }}>
            {authors}
          </span>
        ) : null}
      </figcaption>
    </figure>
  );
}
