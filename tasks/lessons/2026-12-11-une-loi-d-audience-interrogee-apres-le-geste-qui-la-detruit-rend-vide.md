## Une loi d'audience interrogée APRÈS le geste qui la détruit rend une réponse valide et vide (#23314)

**Date** : 2026-12-11 · **Lot** : #23314 (cycle 246) · **Famille** : temps réel, suppression de compte

### Le fait

La purge d'un compte (`MaintenanceService.processAccountDeletionRequests`) efface
`UserRelation` et `FriendRequest`, puis anonymise la ligne `User`. Poser
`emitIdentityUpdated` après l'anonymisation — la place naturelle, celle où toutes les
autres routes d'identité l'appellent — annonce à **personne** : `comptesLies` ne nomme
plus aucun lien, donc `profileChangedAudience` rend `[]`.

Et le témoin unitaire d'un tel émetteur serait **VERT** : la fonction est appelée, la
charge est juste, l'audience est bien celle que la loi rend.

### La règle

> **Avant de poser un émetteur sur un chemin de SUPPRESSION, demander : la loi d'audience
> que j'interroge lit-elle des lignes que ce chemin vient d'effacer ?**

Quand la réponse est oui, l'audience se CAPTURE avant l'effacement et l'annonce part
après l'écriture — deux temps, le premier rendant une clôture au second
(`prepareAccountExit` #20805, `preparePurgedIdentityAnnounce` #23314). Et on capture
**toutes** les audiences du lot, pas seulement celles qu'on a mesurées fragiles :
capturer la moitié strictement nécessaire fait dépendre l'invariant d'une affirmation sur
une liste de tables — vraie le jour du lot, et qu'aucun témoin ne garde.

### Deux corollaires, mesurés dans le même lot

**Une issue qui nomme l'événement à émettre nomme un MOYEN, pas le résultat.** #23314
demandait `user:identity-updated`. Mesuré chez le client : son lecteur ne repeint PAS le
nom, par une décision écrite du cycle 245 (la route d'identités ne sert ni prénom ni nom).
Le lot aurait retiré l'avatar du compte purgé **en laissant son nom** — la moitié la plus
identifiante. La question à poser à un canal nommé par une issue : *chez le client,
atteint-il tout ce que le défaut décrit ?*

**Un `prepare` qui rend une valeur ne ressemble pas à une étape best-effort.** Il
ressemble à une initialisation, et on n'enveloppe pas une initialisation. La capture de
#23314 était le seul des cinq appels de la boucle d'expiration hors d'un
`bestEffortDeletionStep` : son rejet remontait au `catch` de la boucle et faisait sauter
les quatre étapes qui SONT la purge. Le discriminant n'est pas la forme de l'appel mais
**ce qui se passe en aval s'il lève**.

Trouvé parce que le témoin d'ordre assert sur le journal ENTIER (`toEqual`) et non sur le
seul fait attendu : un `toContain` l'aurait manqué.
