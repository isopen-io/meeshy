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

### L'audit adversarial a rendu BLOQUANT, et il avait raison sur le point le plus cher

La première rédaction de cette décision affirmait « **le lot ne l'aggrave pas** »
à propos de #20892. **Mesuré FAUX**, par un témoin de bout en bout sur le vrai
manager : pour un vocal à VUE UNIQUE, l'adresse de `transcription:ready` passait
de `["conversation:<id>"]` à `["conversation:<id>", "user:…", "user:…"]`. La
transcription Whisper **entière**, ses segments, son analyse de locuteur et
l'URL **nue** de la piste TTS atteignaient donc des rooms personnelles qui ne
les recevaient pas avant ce lot.

Trois mesures rendent cela indéfendable, et chacune aurait suffi :

1. **La jumelle DÉCLARÉE, sept lignes plus bas dans la même fonction, tait
   exactement ce texte pour exactement ces destinataires** —
   `serializeAttachmentForSocket` → `servedSideContent` →
   `mediaSideContentMayTravel`, la porte UNIQUE du contenu latéral (#19978),
   rend `transcription: null` sous masque, chiffrement, échéance ou
   suppression. Le lot servait en clair ce que l'unité voisine met à `null`,
   quelques millisecondes plus tard, aux mêmes rooms.
2. **Le fichier est signé par lecteur chez la jumelle et nu ici.**
   `translated/<id>_<lang>` est une clé signable, `GET /attachments/file/*` n'a
   aucune authentification, et l'adresse nue reste admise pendant la transition
   (`admitUnsignedFile`, `ATTACHMENT_URL_SIGNATURE_ENFORCE` désactivé par
   défaut). Élargir répand donc une adresse qui joue la piste d'un message à vue
   unique indépendamment de l'état par lecteur — le modèle de menace que #9600
   existe pour fermer. C'est la règle du cycle 125 : une protection se mesure
   sur tout ce que la charge TRANSPORTE.
3. **Le lot frère avait REFUSÉ cet élargissement, nommément, pour ce motif.**
   `deliverTextTranslation` porte `roomBranchServes: … && !protectedMessage(…)`
   et son doc-comment dit « la réponse honnête, quand on ne l'a pas instruite,
   est de ne pas élargir ». #20857 faisait l'inverse, sur une charge
   strictement plus riche.

**Et la question que je m'étais posée était la mauvaise.** J'avais demandé « la
population neuve a-t-elle reçu le `message:new` ? » et conclu « oui, donc pas
d'aggravation ». Pour un vocal à vue unique, `message:new` part bien vers ces
rooms — **mais par adresses signées et, pour la pièce protégée, sans son
contenu latéral** ; pour un vocal FLOUTÉ, il n'y va pas du tout. La question
juste est celle du cycle 123 : **ce que ce site remet a-t-il le droit d'être
là ?**, et sa réponse est écrite dans `servedSideContent`, que ce site ne
consultait pas.

**Correction** : la protection se lit sur la même colonne que la jumelle
(`MESSAGE_SIDE_PROTECTION_SELECT`), chez l'appelant qui lit déjà la ligne
`Message` — trois colonnes sur une lecture déjà payée — et un message protégé
**n'élargit pas**. `undefined` vaut PROTÉGÉ : une protection non lue ne doit pas
ouvrir de surface.

### La porte des LIENS était fail-OPEN, et la décision l'annonçait fermée

Second constat, et c'est un piège armé plutôt qu'une fuite neuve :
`audience.complete` n'était consulté **nulle part**. Une lecture tombée ou
tronquée rendait `exceptRooms: []`, donc l'invité au lien échu, vivant et le fil
ouvert, recevait la transcription — pendant que cette décision affirmait la
fermeture **sans condition**.

Les deux moitiés ne se dégradent pas dans le même sens : une `rooms` tronquée
perd une remise, un `exceptRooms` tronqué **ouvre une porte**, puisque c'est un
COMPLÉMENT. C'est le mode de panne que `translationReaders` nomme et ferme pour
le sien. `flooredAudience` rend désormais `'unknown'` sur `complete === false`,
ce que sa propre doctrine prescrivait déjà pour `'unknown'`. Les trois
transports d'ÉDITION gardent leur comportement — l'arbitrage leur appartient, et
c'est **#20925**.

### La loi était RECOPIÉE là où le site unique porte mon propre nom

`readershipAudienceRooms` **est** la composition « adresse + union des tus »,
déclarée « composée UNE fois », avec quatre appelants et la phrase « un
quatrième transport reçoit la règle, pas sa recette ». La première rédaction de
ce lot en recopiait les cinq lignes.

> **Et c'est mécaniquement ce qui a produit la fuite** : la décision
> `protectedMessage` de #20846 vit chez l'appelant du site unique, donc elle
> était INVISIBLE depuis la copie. **Une loi recopiée perd les décisions de ses
> voisins** — ce qui est un coût distinct de celui qu'on invoque d'habitude (la
> divergence future), et plus immédiat.

`flooredAudience` DÉLÈGUE désormais, et les deux sites passent par un
`flooredTarget` qui tient l'adresse et l'amputation en une ligne — ce qui rend
aussi au dépôt les 14 lignes de marge de budget que la duplication consommait
sur `MeeshySocketIOManager.ts`.

### Ce que ce lot ne fait pas

- **Le troisième canal de l'issue était `message:translation`**, fermé par #20846 ; son critère « `deliverTextTranslation` sert la même audience dans ses deux branches » est donc déjà tenu.
- **#20892 reste ouverte**, enrichie de ces deux canaux et de l'argument que l'audit a trouvé : la porte juste EXISTE (`mediaSideContentMayTravel`) et la jumelle l'applique. Ce lot ferme la surface qu'il ouvre ; router le texte par cette porte changerait ce que reçoit la population déjà servie, et c'est l'arbitrage de #20892.
- **#20925** (neuf) — les trois transports d'édition ne consultent pas `complete`.
- **#20893 reste ouverte**, et ce lot ajoute un septième consommateur de la coïncidence qu'elle décrit.
- **Deux balayages d'audience par événement et par langue** : ces sites appellent `flooredAudience` puis, quinze lignes plus bas, `_broadcastAttachmentUpdated` qui refait la même lecture. L'audience est en main ; la passer serait gratuit. Non fait ici — **#20926**.
