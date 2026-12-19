## Une prémisse sur le COMPORTEMENT CLIENT se vérifie dans le client — et le jumeau d'un `subscribe` porte son nom

**Date** : 2026-11-28 · **Lot** : #20814 (corrige #20779) · **Mesuré** par l'audit adversarial

### Le constat

#20779 soustrayait l'audience ENTIÈRE d'une boucle de livraison sur cette phrase, écrite deux fois (dans le module et dans la décision) :

> « Tout utilisateur connecté se tient dans sa propre `ROOMS.feed(soi)` (`feed:subscribe`), donc la boucle de #20711 l'a déjà atteint. »

`feed:unsubscribe` existe, QUITTE la room (`socket.leave`), et **iOS comme Android l'émettent** en quittant l'écran du fil — le dépôt le documente même dans un test iOS. Conséquence : un lecteur de l'audience qui avait quitté le fil puis ouvert le détail du post n'était atteint par AUCUNE des deux boucles. **Zéro livraison — le symptôme exact que le lot prétendait fermer**, sur une population plus GRANDE que celle qu'il servait.

### Pourquoi la prémisse a tenu

Elle était **vraie de ce que `feed:subscribe` fait**. Le lot a décrit un verbe et ne lui a pas cherché de jumeau. Rien dans le serveur ne la contredisait : le handler `feed:unsubscribe` est à trois lignes de `handleFeedSubscribe`, dans le même fichier, et n'avait aucune raison d'apparaître dans une recherche sur « qui rejoint la feed room ».

### La règle

**Une prémisse sur le comportement d'un CLIENT se vérifie dans le client.** Le serveur ne dit que ce qu'il OFFRE, jamais ce que le parc UTILISE — et une room est un état que le client peut quitter aussi librement qu'il l'a rejointe.

C'est « cette entité a-t-elle une JUMELLE ? » appliqué à un **verbe de room** : la cinquième forme de cette question, après l'autre table, l'autre site, l'autre moment et l'autre médium. Et celle-ci est la plus facile à trouver quand on y pense — **le jumeau d'un `subscribe` porte son nom.**

Le corollaire de conception vaut autant : la question juste n'était pas « ce lecteur est-il dans l'audience ? » mais **« CETTE socket est-elle dans la room qui la servirait ? »**. La socket porte ses rooms ; la réponse était déjà en main, et le grain par socket était déjà celui du module. **Une prémisse sur un état global remplaçait une lecture locale disponible.**

### Les deux corollaires mesurés dans le même lot

- **Un banc qui mesure la DÉPENDANCE ne mesure pas le DÉPÔT.** La table de coût du lot (« une commande Redis, indépendante du nombre de sockets, ~70 µs ») était exacte et vérifiée dans la source de l'adaptateur — et décrivait le terme qui ne domine pas. Le balayage de la room coûtait 753 µs à 500 sockets et **12,4 ms à 5 000**, soit 35× à 175× le chiffre publié. Devant une table de coût, demander **ce qui CROÎT**, pas ce qui a été chronométré.
- **Un témoin d'ORDONNANCEMENT s'ancre sur un SIGNAL, jamais sur un nombre de tours de micro-tâches.** Le témoin écrit pour tenir les huit `await` du lot a d'abord été vert sous sa propre mutation : vider vingt tours laissait l'assertion fausse pour la mauvaise raison (la chaîne amont n'avait pas fini), donc les deux cas rendaient le même verdict. Attendre l'ENTRÉE dans l'opération attendue prouve que l'amont est passé et ne laisse à décider que ce que fait le site d'appel.

### Et une leçon de PROCÉDÉ, parce qu'elle a coûté la fusion

L'audit adversarial de #20779 a été lancé avant la PR et rendu **après** la fusion : l'auto-merge du dépôt fusionne toute PR vers `dev` dès la CI verte. **Un gate qui tourne en parallèle d'une fusion automatique n'est pas un gate, c'est un avis.** Pour un lot des familles que la directive soumet à l'audit, le lancer AVANT d'ouvrir la PR. Le coût a été nul ici (correction en avant, même jour) ; il ne l'est pas en général.

### Sites

- `services/gateway/src/socketio/handlers/separatedCompanionSpectators.ts` — `dejaAtteintSurCetteSocket`, `lecteursSeparesDe`
- `services/gateway/src/socketio/handlers/__tests__/post-audience-await-20814.test.ts` — le témoin ré-ancré
- `services/gateway/decisions/2026-11-28-le-spectateur-de-la-room-d-un-post-recoit-sa-charge-a-sa-socket-20779.md` § « Ce que l'audit adversarial a cassé APRÈS la fusion »
