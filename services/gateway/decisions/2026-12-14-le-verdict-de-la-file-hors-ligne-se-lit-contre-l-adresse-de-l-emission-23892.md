## Le verdict de la file hors ligne se lit contre l'ADRESSE de l'émission, et un départ délibéré s'inscrit (#23892)

*2026-12-14*

### Contexte

`enqueueForOfflineParticipants` saute tout participant que `reachableHere` juge
joignable. Son arithmétique interrogeait `connectedUsers` et les deux marqueurs
d'ÉCHEC de jonction — donc elle répondait « ce compte a-t-il une socket ? » là où
son nom promet « l'émission vivante de CET événement l'a-t-elle atteint ? ».

Les deux ne coïncident que si l'émission adresse les rooms PERSONNELLES des
participants vivants. Les deux clients mobiles sortent du salon du fil par
`conversation:leave` à la fermeture du dernier écran de la conversation, et ce
départ n'inscrivait RIEN : un pair connecté qui avait fermé le fil était hors de
la room pour l'émission et joignable pour la file. Sur le régime nominal de
`message:new`, ce qui se perdait était le message.

### Décision

1. **Un départ délibéré est un fait de joignabilité, et il s'inscrit sur la
   SOCKET.** `SocketReachability.leftConversations`, écrit par
   `ConversationHandler` au `leave` et effacé au `join`, combiné par la MÊME
   intersection que l'échec de jonction et surfacé par
   `withCombinedReachability` sur `SocketUser.leftConversations`.

2. **Le fait reste DISTINCT de l'échec de jonction.** Les fondre en un seul
   ensemble rendrait l'intersection vide pour un compte dont une socket a échoué
   et une autre est sortie, donc le déclarerait joignable. Et les deux ne
   gouvernent pas le même régime : un départ ne dit rien de la room personnelle
   `user:<id>`, alors qu'un échec de jonction peut signer une socket qui n'a
   rejoint AUCUNE room.

3. **Le verdict de la file prend l'ADRESSE de l'émission en paramètre**
   (`LiveAudienceAddress` : `'conversation-room'` | `'participant-rooms'`).
   `'participant-rooms'` garde l'arithmétique d'avant ce lot ;
   `'conversation-room'` interroge le départ.

4. **Le DÉFAUT est `'conversation-room'`, la valeur qui ARME.** Une déclaration
   omise doit tomber du côté qui sur-enfile : un doublon est absorbé par les trois
   clients (mesuré en #16687), une entrée manquante perd le message. C'est ce qui
   rend l'énumération des sites déclarants inoffensive quand elle vieillit.

5. **La déclaration se pose là où la BRANCHE d'adresse se choisit**, jamais au
   site d'enfilage : `messageNewLiveAudience` vit dans `messageNewEmission.ts`,
   `deliverTextTranslation` dérive la sienne du booléen qu'il passe à
   `readershipAudienceRooms`, `broadcastLinkMessage` de la présence de `prisma`,
   la condition exacte de son repli. Posée à l'enfilage, elle serait vraie le jour
   du lot et fausse au premier changement d'adresse, sans site où rougir.

6. **`userSockets` devient une dépendance REQUISE de `ConversationHandler`.**
   Optionnelle, elle n'aurait rien écrit du tout, en silence ; absente, un départ
   écrit sur UNE socket déclarerait le compte entier hors du salon, et un second
   appareil resté dans le fil recevrait un doublon à chaque événement.

### Portée mesurée

Sur les 14 sites d'enfilage de production, l'adresse EFFECTIVE (lue sur
l'expression `io.to(...)`) rend **douze** `participant-rooms` et **deux**
room-only : les deux producteurs de `message:new` en régime nominal, et
`message:translation` d'un message protégé (restriction délibérée, #20892).

### Conséquences

- La file arme désormais pour un pair connecté hors salon sur les familles
  room-only, présentes et futures (le défaut les couvre sans rien déclarer).
- Les douze familles à rooms personnelles ne paient aucune entrée de plus.
- La portée reste celle du NŒUD : `liveSocketsOf` ne lit que le namespace local,
  et un compte sans entrée dans `connectedUsers` est enfilé comme hors ligne —
  le repli juste, inchangé.
- Un cliquet exigeant la déclaration à chaque site reste à écrire ; il serait une
  optimisation, pas une garde de correction.
