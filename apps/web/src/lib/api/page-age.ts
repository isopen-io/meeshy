/**
 * **DEPUIS QUAND CETTE PAGE EST OUVERTE** (#26652) — la fraîcheur à demander quand une donnée doit avoir été lue par CE
 * lancement : la copie persistée d'un lancement précédent est relue, celle qu'un autre lecteur de la page vient de lire
 * se partage. `timeOrigin` est l'instant de la navigation : un module chargé à la demande n'y change rien.
 */
export const sincePageOpened = (openedAt: number = globalThis.performance?.timeOrigin ?? 0, now: number = Date.now()): number =>
  Math.max(0, now - openedAt);
