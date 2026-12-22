import type { AvatarRingDesign } from '@meeshy/shared/types/avatar-ring-design';
import type { ServedProfileDecorItem } from '@meeshy/shared/types/profile-decor';

import { resolveRing, type ContractStore } from './resolve';
import { sharedContractLoader } from './shared-contract-loader';

/**
 * **LE DESSIN D'UN CONTOUR, CHARGÉ À LA DEMANDE** (#25610) — la moitié LOURDE
 * d'`author-ring.ts` : elle tire le catalogue embarqué (~1 Mo de JSON), que
 * l'avatar d'un auteur ne doit jamais faire attendre à l'écran qui le porte.
 * Atteinte par `import()` seulement ; le témoin `decor-critical-path.test.ts`
 * y veille.
 */

const NO_CONTRACTS: ContractStore = new Map();

/** Le dessin lisible sans réseau : un `builtin` (catalogue embarqué), sinon `null`. */
export const ringDesignNow = (item: ServedProfileDecorItem): AvatarRingDesign | null => resolveRing(item, NO_CONTRACTS);

/** Le dessin, contrat `official` chargé s'il le faut (adressé par contenu, retenu pour la session) ; `null` s'il est illisible. */
export async function loadRingDesign(item: ServedProfileDecorItem): Promise<AvatarRingDesign | null> {
  if (item.origin === 'builtin' || item.contract === null) return ringDesignNow(item);
  const contract = await sharedContractLoader().load(item.contract);
  return contract === null ? null : resolveRing(item, new Map([[item.contract, contract]]));
}
