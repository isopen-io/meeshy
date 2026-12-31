import { isGlobalAdmin } from '../types/role-types.js';
import { GLORY_RANKS, type GloryRankKey, type GloryRankOrMythic } from './game/glory.js';

/** Le rang de Gloire qui ouvre l'export hors du Kernel (#26949). */
export const KERNEL_EXPORT_RANK: GloryRankKey = 'ambassadeur';

const positionOf = (rank: GloryRankOrMythic): number => (rank === 'mythe' ? GLORY_RANKS.length : GLORY_RANKS.findIndex(({ key }) => key === rank));

/** Exporter hors du Kernel : au rang Ambassadeur et au-dessus, ou pour un administrateur de la plateforme. */
export const mayExportKernel = ({ rank, role }: { readonly rank: GloryRankOrMythic; readonly role: string }): boolean =>
  isGlobalAdmin(role) || positionOf(rank) >= positionOf(KERNEL_EXPORT_RANK);
