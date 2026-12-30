/**
 * « Actif » ou « parti », pour un membre ; « ouverte » ou « fermée », pour une communauté : la SEULE source des
 * filtres de lecture (#21110). Jumelle de `community-activity-pair.ts`, qui tient les écritures.
 *
 * Chaque valeur se SPREADE dans un `where` (`{ communityId, ...activeMembers }`) ; le cliquet
 * `community-activity-read-sweep.test.ts` refuse un `isActive` écrit à la main dans un filtre de ces deux modèles.
 *
 * Elle décide encore sur `isActive`, et c'est voulu : tant que la migration de cohérence (#21108) n'est pas jouée,
 * une ligne `isActive: false` SANS date existe peut-être, et la lire par la date rouvrirait la communauté à qui
 * l'a quittée. Une fois la migration jouée et ses index posés, la bascule se fait ICI, en un seul fichier :
 *
 *   activeMembers    -> unsetOrNull('leftAt')     (une ligne `createMany` n'a pas la colonne)
 *   departedMembers  -> { leftAt: { not: null } }
 *   activeMembersMatch (Mongo brut) -> { leftAt: null }, qui apparie aussi l'absence
 *
 * et de même sur `deletedAt` pour la communauté. `unsetOrNull` rend un `OR` : le cliquet refuse donc dès aujourd'hui
 * qu'un filtre spreadé ici côtoie un `OR` au même niveau, que l'un des deux écraserait sans bruit.
 */

export const activeMembers = { isActive: true } as const;
export const departedMembers = { isActive: false } as const;
export const membersByActivity = (active: boolean) => (active ? activeMembers : departedMembers);

/** L'adhésion active d'abord, quand une course ancienne a laissé deux lignes à la même personne. */
export const activeMembersFirst = { isActive: 'desc' } as const;

/** Pour un `$match` d'`aggregateRaw`, qui lit Mongo sans passer par les filtres de Prisma. */
export const activeMembersMatch = { isActive: true } as const;

export const openCommunities = { isActive: true } as const;
export const closedCommunities = { isActive: false } as const;
export const communitiesByActivity = (open: boolean) => (open ? openCommunities : closedCommunities);
