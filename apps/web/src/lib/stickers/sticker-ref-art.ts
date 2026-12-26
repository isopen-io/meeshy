import type { PackAssetRef } from '@meeshy/shared/types/content-pack';
import type { StickerGauge } from '@meeshy/shared/types/sticker-gauge';
import type { StickerTextZone } from '@meeshy/shared/types/sticker-pack';
import {
  stickerAssetFile,
  type StickerAssetFormat,
  type StickerPackItem,
  type StickerPackRevision,
  type StickerPackVariant,
} from '@meeshy/shared/types/sticker-pack-revision';
import { resolveStickerVariant, type PackStickerRef } from '@meeshy/shared/types/sticker-ref';

/**
 * CE QU'UNE RÉFÉRENCE DE PACK DESSINE (#23218) — pur.
 *
 * L'item se lit dans le manifeste de SA paire `(pack, rev)` ; la variante est
 * celle du Prisme du lecteur (`resolveStickerVariant` : son prisme dans
 * l'ordre, puis la langue que l'expéditeur a vue, puis la variante neutre —
 * jamais « la première trouvée ») ; ses zones reçoivent les textes de la
 * référence, et une clé qui n'est pas une zone de l'item reste dehors.
 * `null` : le lecteur sert le repli (l'`alt`, l'emoji projeté).
 */
export type PackStickerArt = {
  readonly item: StickerPackItem;
  /** Ce qu'un lecteur d'écran dit : le titre dans la langue du lecteur, puis les textes des zones — comme iOS. */
  readonly name: string;
  readonly variant: StickerPackVariant;
  readonly format: StickerAssetFormat;
  /** L'actif par son contenu : `/pack-assets/<sha16>.<format>`, vérifiable contre son empreinte complète. */
  readonly asset: PackAssetRef;
  readonly zones: readonly StickerTextZone[];
  readonly gauges: readonly StickerGauge[];
  readonly slots: Readonly<Record<string, string>>;
};

/** La première langue du prisme où l'item a un titre ; à défaut le français, que tout manifeste porte. */
const titleIn = (item: StickerPackItem, prism: readonly string[]): string => {
  const titles: Readonly<Partial<Record<string, string>>> = item.titles;
  const language = prism.map((tag) => tag.toLowerCase().split(/[-_]/)[0] ?? '').find((candidate) => (titles[candidate] ?? '').trim() !== '');
  return titles[language ?? 'fr'] ?? '';
};

export function packStickerArtOf(params: {
  readonly revision: StickerPackRevision;
  readonly ref: PackStickerRef;
  readonly prism: readonly string[];
}): PackStickerArt | null {
  const { revision, ref, prism } = params;
  if (revision.pack !== ref.pack || revision.rev !== ref.rev) return null;
  const item = revision.items.find((candidate) => candidate.key === ref.key);
  if (item === undefined) return null;
  const variant = resolveStickerVariant({ variants: item.variants, prism, senderLang: ref.lang ?? null });
  if (variant === null) return null;
  const slotNames = new Set(item.zones.map((zone) => zone.slot));
  const slots = Object.fromEntries(Object.entries(ref.slots ?? {}).filter(([slot]) => slotNames.has(slot)));
  const texts = item.zones.map((zone) => slots[zone.slot] ?? zone.defaultText);
  return {
    item,
    name: [titleIn(item, prism), ...texts].filter((text) => text.trim() !== '').join(', '),
    variant,
    format: variant.format,
    asset: { src: stickerAssetFile(variant), sha256: variant.sha256, bytes: variant.bytes },
    zones: item.zones,
    gauges: item.gauges ?? [],
    slots,
  };
}
