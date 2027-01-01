/**
 * La paire `isActive` + date d'une communauté et d'un membre — sa SEULE source d'écriture (#21104).
 *
 * `CommunityMember` porte `isActive` + `leftAt`, `Community` porte `isActive` + `deletedAt` : un booléen et une
 * date qui disent la même chose, ce que la règle « pas de booléen + horodatage » interdit. La passerelle ne
 * lit plus `isActive` (#21110) ; la version d'avant le sert encore depuis la colonne, et c'est vers elle qu'un
 * déploiement raté revient (#9223) : la paire ne part donc pas d'un coup. Tant qu'elle vit, ses deux colonnes s'écrivent ENSEMBLE, depuis ces
 * valeurs, à spreader dans le `data` d'une écriture — le cliquet `community-activity-pair-write-sweep.test.ts`
 * refuse toute clé de la paire écrite à la main.
 *
 * Dernière étape, une fois la version qui dérive `isActive` de la date en production : il cesse de s'écrire ici et
 * quitte le schéma — un changement de ce seul fichier pour les écritures, avec ses deux index à refaire sur la date.
 */

export const memberDeparture = (at: Date) => ({ isActive: false, leftAt: at }) as const;

export const memberReturn = () => ({ isActive: true, leftAt: null }) as const;

export const communityActivity = ({ isActive, at }: { readonly isActive: boolean; readonly at: Date }) =>
  isActive ? ({ isActive: true, deletedAt: null } as const) : ({ isActive: false, deletedAt: at } as const);
