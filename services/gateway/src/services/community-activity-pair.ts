/**
 * La paire `isActive` + date d'une communauté et d'un membre — sa SEULE source d'écriture (#21104).
 *
 * `CommunityMember` porte `isActive` + `leftAt`, `Community` porte `isActive` + `deletedAt` : un booléen et une
 * date qui disent la même chose, ce que la règle « pas de booléen + horodatage » interdit. Les trois clients lisent
 * encore `isActive` sur le fil, et toutes les lectures de la passerelle décident sur lui : la paire ne part donc
 * pas d'un coup (rétrocompatibilité, #9223). Tant qu'elle vit, ses deux colonnes s'écrivent ENSEMBLE, depuis ces
 * valeurs, à spreader dans le `data` d'une écriture — le cliquet `community-activity-pair-write-sweep.test.ts`
 * refuse toute clé de la paire écrite à la main.
 *
 * Étapes suivantes du plan de #21104 : les lectures décident sur la date (une ligne `createMany` n'a pas de
 * `leftAt` : `unsetOrNull`), puis `isActive` cesse de s'écrire ici et quitte le schéma — un changement de ce seul
 * fichier pour les écritures.
 */

export const memberDeparture = (at: Date) => ({ isActive: false, leftAt: at }) as const;

export const memberReturn = () => ({ isActive: true, leftAt: null }) as const;

export const communityActivity = ({ isActive, at }: { readonly isActive: boolean; readonly at: Date }) =>
  isActive ? ({ isActive: true, deletedAt: null } as const) : ({ isActive: false, deletedAt: at } as const);
