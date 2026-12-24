## 2026-12-23 : Un seul appareil du compte tient l'appel (#25742)

**Décision.** La première réponse SDP d'un compte désigne la socket qui tient l'appel, AVANT tout relais et sans attendre l'écriture de `answeredAt` (`createCallDeviceHolders`, `socketio/call-device-holders.ts`). Tant que cette socket est là, sont refusés, avec `call:already-answered` à la seule socket perdante : la réponse SDP et le `call:join` des autres sockets du compte connectées au décroché (30 s), et toute jointure de sonnerie (`onRing`) venue d'une autre socket. La réponse refusée est acquittée `success: true` pour ne pas être rejouée. En appel à plusieurs, « décroché ailleurs » se décide sur les lignes du répondant (`hasUserAlreadyAnswered`, qui lit le duo par `isDuoCall`), pas sur `CallSession.answeredAt`.

**Rétrocompatibilité.** Aucun événement ni champ ajouté ou retiré. Une socket neuve (reconnexion, #9111, #11468) reprend ; au-delà de 30 s, un autre appareil peut reprendre l'appel en le rejoignant.

**Limites.** La désignation vivait en mémoire du processus ; #26106 la porte dans le magasin partagé. Une socket née APRÈS le décroché et qui ne marque pas `onRing` (iOS) ne se distingue pas d'une reconnexion : le protocole ne porte aucune identité d'appareil.

### Complément (#26202) — la tenue vaut aussi pour le raccroché

`call:end` et `call:leave` étaient autorisés par COMPTE : l'appareil perdant qui
refusait ou raccrochait coupait l'appel du tenant. Ils consultent désormais la
tenue (`refusesHangup`), avec les mêmes bornes que le signal : fenêtre de 30 s,
détenteur connecté, socket présente au décroché. La socket perdante est
acquittée `success: true` sur `call:end`, sort de la salle et reçoit seule
`call:already-answered`. `call:leave` reste sans accusé : aucun client n'en
demande et le contrat partagé n'en déclare pas (`event-maps.ts`), comme pour les
bascules de média. `call:force-leave` n'est pas arbitré.
