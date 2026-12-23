## 2026-12-23 : la chute d'une socket en appel se dit au pair, et le relais du client se borne aux appels à un lien

**Statut** : Accepté le 2026-12-23 (#25850).

**Contexte** : `call:peer-reconnecting` / `call:peer-reconnected` (#24471) ne partaient que sur
`call:reconnecting` / `call:reconnected` ÉMIS PAR LE CLIENT, et un client ne les émet que sur une
relance ICE locale (iOS `CallReconnector.swift`, web `apps/web/src/lib/calls/engine.ts`
`onLinkState`). Quand le réseau d'un participant tombe vraiment, sa socket tombe avec : rien ne part
de son client, et celui qui est resté ne lisait rien pendant toute la grâce de rejointe. La passerelle,
elle, VOIT la chute (`disconnect`) et arme la grâce (`armDisconnectGrace`).

**Décision** :
1. **Le serveur dit la chute.** Quand la grâce s'arme pour un appel RÉPONDU (`active` ou
   `reconnecting`) et qu'aucune socket du compte ne reste dans la room de l'appel, la passerelle émet
   `call:peer-reconnecting` à la room, identité estampillée serveur (`participantId` de la ligne de
   participation, `userId` de la socket authentifiée), `attempt: 1`. Rien avant le décroché (la
   sonnerie a sa propre grâce, courte), rien pendant un arrêt gracieux de la passerelle, rien quand une
   autre socket du compte tient encore la room.
2. **Le retour se dit aussi.** Le `call:join` revenu dans la grâce émet `call:peer-reconnected` à la
   room, émetteur exclu — mais seulement si une chute a été annoncée. Les clients levaient déjà la
   marque sur `call:participant-joined` (web `remember` dans `engine.ts`, Android `returned` de
   `CallPeerReconnectionSignals`) ; l'événement de fin rend le couple symétrique pour un client qui
   n'écouterait que lui, sans rien changer pour les autres. L'expiration ne dit rien : le départ
   (`call:participant-left`) ou la fin de l'appel parlent.
3. **Une seule annonce par chute.** Un registre en mémoire (`PeerReconnectionAnnouncer`,
   `socketio/call-peer-reconnection.ts`) retient, par (appel, utilisateur), ce qui a été annoncé : la
   chute ne redouble pas un `call:reconnecting` que le client avait dit juste avant de perdre sa
   socket. Une entrée s'efface au retour, au `call:reconnected` admis, à l'expiration de la grâce, ou
   au bout d'une heure.
4. **Effet voisin — le relais du client se BORNE aux appels à un lien.** Quand X tombe, celui qui est
   resté (Y) relance aussi son ICE et émet `call:reconnecting`. Ce signal est émis pour TOUT l'appel
   dès qu'UN lien tombe : en maillage, les tiers lisaient « Y se reconnecte… » sur un lien qui va
   bien. Le relais (les deux moitiés) ne part donc que lorsque l'appel compte au plus deux
   participants vivants ; la transition de statut, elle, est inchangée. En groupe, c'est l'annonce
   serveur de la chute qui nomme la bonne personne, et chaque client voit déjà l'état de ses propres
   liens. En duo, le relais est gardé : son seul destinataire est l'autre bout du lien tombé, pour qui
   « l'autre se reconnecte » est vrai.

**Limites assumées** :
- La passerelle ne voit la chute qu'à la fermeture de la socket : une coupure franche (RST) se voit
  aussitôt, une coupure muette au silence du battement (`pingInterval` 25 s + `pingTimeout` 20 s,
  `MeeshySocketIOManager.ts`).
- Le registre est par instance, comme `disconnectGraceTimers` : un retour servi par une autre instance
  ne dit pas `call:peer-reconnected`, et `call:participant-joined` lève la marque.
- iOS, la référence, ne lit pas encore `call:peer-reconnecting` : l'annonce sert le web et Android.

**Rétrocompatibilité (#9223)** : aucun événement nouveau, aucun champ nouveau. Un ancien client
ignore les deux événements ; un client de #24471 lit une annonce de plus, sous la forme qu'il connaît.

**Témoins** : `src/__tests__/unit/socketio/CallEventsHandler-peer-drop-announced.test.ts`,
`src/socketio/__tests__/call-peer-reconnection.test.ts`.
