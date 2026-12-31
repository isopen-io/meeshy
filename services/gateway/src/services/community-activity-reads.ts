/**
 * « Actif » ou « parti », pour un membre ; « ouverte » ou « fermée », pour une communauté : la SEULE source des
 * lectures (#21110). Jumelle de `community-activity-pair.ts`, qui tient les écritures.
 *
 * C'est la DATE qui décide (`leftAt`, `deletedAt`), jamais la colonne `isActive` : rien ne la lit plus, pas même
 * les réponses, qui la servent DÉRIVÉE (`servedMember`, `servedCommunity`) aux clients qui la demandent encore. Elle
 * s'écrit toujours, pour le serveur d'avant, jusqu'à quitter le schéma. Une communauté datée est donc fermée partout, quoi que dise sa colonne
 * (#21107). Une ligne `createMany` n'a pas la colonne de date : « sans date » se lit nul OU absent (`unsetOrNull`).
 *
 * Chaque filtre se SPREADE dans un `where` (`{ communityId, ...activeMembers }`). `unsetOrNull` rend un `OR` : à côté
 * d'un autre `OR`, l'un des deux écraserait l'autre sans bruit — ranger alors le filtre sous `AND`. Le cliquet
 * `community-activity-read-sweep.test.ts` refuse cette rencontre, toute colonne d'état (`isActive`, `leftAt`, `deletedAt`)
 * écrite à la main dans un filtre de ces deux modèles, et `isActive` chargé avec une ligne.
 */
import { unsetOrNull } from '../utils/prisma-unset';

export const activeMembers = unsetOrNull('leftAt');
export const departedMembers = { leftAt: { not: null } } as const;
export const membersByActivity = (active: boolean) => (active ? activeMembers : departedMembers);

/** L'adhésion active d'abord (Mongo range le nul et l'absent avant toute date), quand une course ancienne a laissé deux lignes. */
export const activeMembersFirst = { leftAt: 'asc' } as const;

/** Pour un `$match` d'`aggregateRaw` : en Mongo brut, `null` apparie aussi la colonne absente. */
export const activeMembersMatch = { leftAt: null } as const;

export const openCommunities = unsetOrNull('deletedAt');
export const closedCommunities = { deletedAt: { not: null } } as const;
export const communitiesByActivity = (open: boolean) => (open ? openCommunities : closedCommunities);

/** La même question sur une ligne déjà LUE. La date est exigée par le type : une lecture qui l'oublie ne compile pas. */
export const memberIsActive = ({ leftAt }: { readonly leftAt: Date | null }): boolean => leftAt === null;
export const communityIsOpen = ({ deletedAt }: { readonly deletedAt: Date | null }): boolean => deletedAt === null;

/** La ligne telle qu'un client la lit : `isActive` vient de la date, quoi que porte la colonne. */
export const servedMember = <T extends { readonly leftAt: Date | null }>(row: T) => ({ ...row, isActive: memberIsActive(row) });
export const servedCommunity = <T extends { readonly deletedAt: Date | null }>(row: T) => ({ ...row, isActive: communityIsOpen(row) });
