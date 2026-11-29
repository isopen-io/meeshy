## Les deux canaux « room directe » adressent l'audience ADMISE, et non la room du fil nue (2026-11-29, #20857)

**Date** : 2026-11-29 · **Issue** : #20857 · **Préalables** : #20855 (la porte des liens), #20846 (le troisième canal de l'issue, déjà fermé)

### La décision

`transcription:ready` et `audio-translation:*` adressent **la room du fil SUIVIE des rooms personnelles des participants ADMIS**, et en retirent l'UNION du lectorat et des non-admis. `flooredAudience` rend désormais **deux moitiés** — `{ rooms, exceptRooms }` — la forme que #20855 a établie.

### Deux défauts qui tiraient en sens OPPOSÉS, et c'est ce qui les a cachés

La forme d'avant — `io.to(ROOMS.conversation(id))` puis `except` des lecteurs sous plancher — était à la fois trop étroite et trop large.

| sens | ce qui se perdait, ou fuyait |
|---|---|
| trop **ÉTROITE** | un lecteur revenu sur la LISTE a quitté `conversation:<id>` et garde `user:<id>` : il ne recevait **ni la transcription ni la traduction audio de son propre fil**, alors que six familles d'ids ont reçu l'élargissement (#18556, #19943, #20007, #20824, #20846) et que `emitAttachmentUpdated` — la jumelle DÉCLARÉE de ces deux canaux, sept lignes plus bas dans la même fonction — adresse l'audience admise depuis #20855 |
| trop **LARGE** | `blockedReaderKeys` est VIDE sur le verdict `{kind:'room'}` — c'est ce que le verdict affirme — donc la porte des LIENS n'était **jamais** interrogée : un invité au lien ÉCHU reste dans `conversation:<id>` (le handshake l'y met sous `PARTICIPATION_VIVANTE` seul) et recevait **la transcription Whisper entière, ses segments, son analyse de locuteur, et l'URL de la piste TTS** |

> **Chaque moitié rassurait sur l'autre.** La présence d'un `except` fait lire le site comme gardé ; la portée étroite le fait lire comme prudent. Un site qui porte les deux lectures à la fois n'invite personne à vérifier ni l'une ni l'autre.

### La note qui les y tenait, et ses DEUX torts

> « `emitToConversationParticipants` ne convient PAS ici : il chaîne la room de conversation AVEC la room personnelle de chaque participant, ce qui ÉLARGIRAIT l'audience de ces deux événements. On veut l'audience d'aujourd'hui, moins les exclus — jamais plus. »

1. Elle répond à « élargir fuirait-il ? » et **jamais** à « la portée étroite perd-elle un lecteur AUTORISÉ ? » — la forme de note-qui-scelle-la-question que #20824 a dénoncée, laissée intacte deux fichiers plus loin.
2. **Sa prémisse est fausse dans l'autre sens** : « l'audience d'aujourd'hui » n'est pas l'audience AUTORISÉE, c'est l'audience qui se trouve être dans la room — laquelle contient précisément l'invité que la porte des liens refuse. « Jamais plus » décrivait une intention de sécurité comme si c'était une spécification de couverture, et elle ne tenait ni l'une ni l'autre.

### Pourquoi élargir ne fuit pas

Même mesure qu'en #20846, plus celle de #20855 : l'adresse vient de `loadAdmittedAudience` (vivants, lien d'entrée non échu), la loi d'appartenance de `conversation:<id>` EST `PARTICIPATION_VIVANTE`, et `exceptRooms` retire de la diffusion **ENTIÈRE** — la room du fil étant toujours amorcée, retirer quelqu'un de l'adresse ne suffit jamais.

Le repli est **jamais plus étroit qu'avant** : `loadAdmittedAudience` ne lève pas, et `conversationAudienceRooms` SEMENCE toujours la room du fil, donc une lecture tombée ou tronquée rend exactement l'adresse d'avant ce lot. Un témoin l'exerce.

### Un témoin VERT qui certifiait l'inverse de ce qu'il gardait

Le harnais de `sibling-channels-history-floor.test.ts` modélisait `to()` comme prenant une CHAÎNE (`chain([room], …)`). Une adresse en TABLEAU y entrait comme **un seul élément**, donc `rooms.includes(…)` rendait faux et le prédicat ne voyait plus aucune émission.

**Mesuré, en remettant l'ancien harnais et en retirant la garde** : les deux témoins **NÉGATIFS restent VERTS** — ils certifient « le lecteur tardif ne la reçoit pas » alors que l'exclusion est retirée — et seuls les deux POSITIFS rougissent.

> **La lecture dangereuse est celle qui se présente d'abord** : deux rouges qui pointent l'élargissement, deux verts qui rassurent sur la garde. On revert le correctif et on garde le trou. C'est la leçon de #20824 (« nommer une room n'est plus l'atteindre dès qu'une émission en adresse plusieurs ») rejouée sur le harnais frère, et le mensonge d'un double n'est pas dans ce qu'il RÉPOND mais dans ce qu'il **ACCEPTE**.

Le harnais APLATIT désormais toute adresse, sur `to` comme sur `except`.

### Ce que ce lot ne fait pas

- **Le troisième canal de l'issue était `message:translation`**, fermé par #20846 ; son critère « `deliverTextTranslation` sert la même audience dans ses deux branches » est donc déjà tenu.
- **#20892 n'est pas touché** : ces deux canaux ne sont pas gardés sur la vue unique, le flou ni l'éphémère, comme le reste de la famille. Le lot ne l'aggrave pas et ne le répare pas.
