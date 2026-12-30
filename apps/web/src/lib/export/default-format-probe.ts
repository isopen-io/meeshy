import type { SafeStorage } from '@/lib/storage';

/**
 * **LE MENU D'UN MESSAGE SAIT S'IL Y A UN FORMAT PAR DÉFAUT SANS EMPORTER
 * L'ATELIER** (#25664). « Imager rapide » se décide au rendu du menu, et le
 * lecteur du format valide tous les modèles de carte : importé d'office, il
 * entrait au précache de tout visiteur. Il s'inscrit ici quand son module se
 * charge — par l'atelier qui enregistre un format, ou par `prepareDefaultFormat`
 * à l'ouverture du fil, seulement si l'appareil porte déjà un format.
 */
export const MESSAGE_CARD_FORMAT_KEY = 'meeshy.export.message-card.default-format';

type Storage = Pick<SafeStorage, 'getItem'>;

const probe: { reads: ((storage: Storage) => boolean) | null } = { reads: null };

export const registerDefaultFormatReader = (reads: (storage: Storage) => boolean): void => {
  probe.reads = reads;
};

export const hasDefaultMessageCardFormat = (storage: Storage): boolean => probe.reads?.(storage) ?? false;

/** Rend `true` quand le lecteur vient d'arriver : la surface déjà rendue a alors à se relire. */
export async function prepareDefaultFormat(storage: Storage): Promise<boolean> {
  if (probe.reads !== null || storage.getItem(MESSAGE_CARD_FORMAT_KEY) === null) return false;
  await import('./message-card-format');
  return true;
}
