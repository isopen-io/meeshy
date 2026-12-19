import type { MessageSticker } from '@meeshy/shared/types/message-sticker';

import { rasterizeSvg } from '@/lib/mee/png';
import type { RasterizeSvg } from '@/lib/mee/png';

import { catalogueAssetOfTemplate } from './catalogue';

/**
 * **L'IMAGE DE REPLI D'UN STICKER DU CATALOGUE** (#22809) — le PNG joint au
 * message pour les lecteurs qui ne connaissent pas encore le gabarit (iOS,
 * Android, un vieux web). Le SVG du catalogue est relu puis dessiné à 512 px ;
 * un Mee est redessiné par son moteur, comme depuis son onglet.
 *
 * C'est aussi ce qui rend un sticker COPIÉ : le lien `meeshy-sticker:` ne
 * porte que le gabarit et ses valeurs, et l'image se refait ici.
 */

export const CATALOGUE_STICKER_SIDE = 512;

export type CatalogueFileDeps = {
  readonly fetchText?: (path: string) => Promise<string>;
  readonly rasterize?: RasterizeSvg;
  /** Les langues de l'EXPÉDITEUR : l'image jointe pour les anciens clients est écrite dans la sienne (#22995). */
  readonly languages?: readonly string[];
};

const fetchText = async (path: string): Promise<string> => {
  const response = await fetch(path);
  if (!response.ok) throw new Error(`catalogue-svg-${response.status}`);
  return response.text();
};

/**
 * L'état FIXE du dessin, à la taille du PNG : un SVG d'image se dessine au
 * temps zéro de ses animations, et certaines entrent par un fondu depuis
 * l'invisible — l'image jointe serait vide. Sans animation, chaque élément
 * est à sa pose de repos.
 */
export function staticCatalogueSvg(svg: string, side: number = CATALOGUE_STICKER_SIDE): string {
  return svg.replace(/<svg\b([^>]*)>/, (_whole, attributes: string) => {
    const sized = /\swidth=/.test(attributes) ? attributes : `${attributes} width="${side}" height="${side}"`;
    return `<svg${sized}><style>*{animation:none!important}</style>`;
  });
}

const nameOf = (templateId: string): string => `${templateId.replace(/[^a-z0-9-]+/gi, '-')}.png`;

/** `null` : ni un `cat.` ni un Mee connu, ou l'image ne se refait pas — rien ne part. */
export async function stickerFileOfTemplate(
  sticker: Pick<MessageSticker, 'templateId' | 'slots'>,
  deps: CatalogueFileDeps = {},
): Promise<File | null> {
  const templateId = sticker.templateId;
  if (templateId === undefined) return null;
  const rasterize = deps.rasterize ?? rasterizeSvg;
  try {
    const asset = catalogueAssetOfTemplate(templateId, deps.languages);
    if (asset !== null) {
      const svg = await (deps.fetchText ?? fetchText)(asset);
      const blob = await rasterize(staticCatalogueSvg(svg), CATALOGUE_STICKER_SIDE);
      return new File([blob], nameOf(templateId), { type: 'image/png' });
    }
    const [{ meeStickerOfTemplate, meeSlotsFor }, { meeStickerFile }] = await Promise.all([import('@/lib/mee/catalog'), import('@/lib/mee/png')]);
    const mee = meeStickerOfTemplate(templateId);
    if (mee === undefined) return null;
    return await meeStickerFile(mee, meeSlotsFor(mee, sticker.slots ?? {}), rasterize);
  } catch {
    return null;
  }
}
