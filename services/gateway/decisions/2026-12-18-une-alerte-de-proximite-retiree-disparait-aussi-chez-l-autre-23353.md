## Une alerte « un Sang est tout près » retirée disparaît aussi de l'écran de celui qui la tenait — et c'est voulu

- **Date** : 2026-12-18
- **Issue** : #23353 (suivi de #20697, audit adversarial #20542)

### La décision

Quand X ferme sa proximité à Y — réglage, fantôme global ou ciblé, chute du lien sous le Sang, fin d'un accord d'équipe hors rituel, coupure de réception par Y, effacement de l'historique, départ du compte, **et désormais un rituel du Sang confirmé avec la proximité refusée** —, les alertes `blood_proximity` qui nommaient X chez Y sont SUPPRIMÉES puis ANNONCÉES (`notification:deleted` sur les appareils de Y, révocation push sinon). Y voit donc l'alerte disparaître de sa cloche et de son écran verrouillé.

Ce retrait est OBSERVABLE par Y, et il le reste.

### Pourquoi

- **L'alerte est une copie de la position de X.** « Lina est tout près, à 500 m » dit où Lina était. Le consentement de X gouverne la donnée ET ses copies : une copie qui survit au retrait du consentement est une position servie sans consentement (spec cercles § 1.5 ; minimisation, dimension 1).
- **Le même arbitrage est déjà fait pour l'écoute** : quand l'émetteur coupe le partage de son titre, le titre s'efface chez le lecteur (`ListeningCut`, `withdrawSharesTheLinkDoesNotOpen`). La proximité suit la même règle, pour qu'un même geste ait le même effet partout (dimension 6).
- **Ce qu'on accepte** : Y peut déduire qu'« il s'est passé quelque chose » quand une alerte disparaît. La disparition ne dit pas QUOI (réglage, fantôme, rituel, blocage, départ du compte : le même effet pour tous) et ne dit jamais où est X. Garder l'alerte pour ne rien laisser deviner servirait une position que X a retirée, ce qui est pire.

### Ce que ça n'inclut pas

L'échéance (2 h) : l'index TTL supprime la ligne sans annonce, et la bannière posée sur l'écran verrouillé survit. La voie (révocation serveur à l'échéance ou expiration portée par la charge) se tranche sous #23359.

### Où ça vit

- Le geste unique : `retractNotificationsMatching` (`services/notifications/retractNotificationsMatching.ts`, #23359), servi par `retractBloodProximityNotices` (`services/bloodLocation/bloodProximityRetraction.ts`).
- Le rituel : `writeConsents` (`services/relations/bloodRitual.ts`) retire après avoir écrit une proximité fermée.
- Le témoin du vrai producteur : `bloodProximityNotice.real-producer.test.ts` fait écrire l'alerte par `bloodProximityNotifierOf` → `NotificationService.createNotification` et joue chaque portée de retrait sur le document persisté.
