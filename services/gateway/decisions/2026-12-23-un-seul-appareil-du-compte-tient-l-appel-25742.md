## 2026-12-23 : Un seul appareil du compte tient l'appel (#25742)

**Décision.** La première réponse SDP d'un compte désigne la socket qui tient l'appel, AVANT tout relais et sans attendre l'écriture de `answeredAt` (`createCallDeviceHolders`, `socketio/call-device-holders.ts`). Tant que cette socket est là, sont refusés, avec `call:already-answered` à la seule socket perdante : la réponse SDP et le `call:join` des autres sockets du compte connectées au décroché (30 s), et toute jointure de sonnerie (`onRing`) venue d'une autre socket. La réponse refusée est acquittée `success: true` pour ne pas être rejouée. En appel à plusieurs, « décroché ailleurs » se décide sur les lignes du répondant (`hasUserAlreadyAnswered`, qui lit le duo par `isDuoCall`), pas sur `CallSession.answeredAt`.

**Rétrocompatibilité.** Aucun événement ni champ ajouté ou retiré. Une socket neuve (reconnexion, #9111, #11468) reprend ; au-delà de 30 s, un autre appareil peut reprendre l'appel en le rejoignant.

**Limites.** La désignation vit en mémoire du processus, bornée à 2 000 appels et rendue par `call:end` (`forgetCall`) : après un redémarrage, ou entre deux nœuds, c'est de nouveau « last join wins ». Une socket née APRÈS le décroché et qui ne marque pas `onRing` (iOS) ne se distingue pas d'une reconnexion : le protocole ne porte aucune identité d'appareil.
