## « Ne pas déranger » se juge à l'heure que l'appareil rapporte (#26131)

**Contexte** : la fenêtre se jugeait avec `dndUtcOffsetMinutes`, un décalage écrit au moment du réglage. Après un voyage
ou un changement d'heure, elle restait décalée jusqu'à la prochaine ouverture des réglages.

**Décision** : `isWithinDnd` reçoit un fuseau IANA facultatif, qui l'emporte sur le décalage écrit. Le fuseau est
`User.deviceTimeZone` : le web, iOS et Android l'envoient déjà à l'ouverture d'une session et à chaque changement
(#18739). Aucun client, aucun réglage et aucun schéma ne change.

**Où** : la création d'une notification, l'envoi du push (`isInDndNow`, `services/notifications/dndClock.ts`),
l'indisponibilité montrée aux proches, l'ouverture d'un talkie et le rappel photo du Jeu. Rien n'est lu de plus quand la
fenêtre est désactivée.

**Rétrocompatibilité** : sans fuseau rapporté, ou s'il est illisible, `dndUtcOffsetMinutes` reste la règle. Un ancien
client garde le comportement d'avant.

**Limite** : le changement suit le dernier fuseau rapporté. Un téléphone resté éteint pendant le voyage le rapporte à son
rallumage. Avec deux appareils dans deux fuseaux, le dernier qui parle l'emporte.
