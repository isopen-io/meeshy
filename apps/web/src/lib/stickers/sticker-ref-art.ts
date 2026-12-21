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
  readonly variant: StickerPackVariant;
  readonly format: StickerAssetFormat;
  /** L'actif par son contenu : `/pack-assets/<sha16>.<format>`, vérifiable contre son empreinte complète. */
  readonly asset: PackAssetRef;
  readonly zones: readonly StickerTextZone[];
  readonly gauges: readonly StickerGauge[];
  readonly slots: Readonly<Record<string, string>>;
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
  return {
    item,
    variant,
    format: variant.format,
    asset: { src: stickerAssetFile(variant), sha256: variant.sha256, bytes: variant.bytes },
    zones: item.zones,
    gauges: item.gauges ?? [],
    slots,
  };
}
