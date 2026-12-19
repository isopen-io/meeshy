# 2026-11-29 — #20970 : le chemin d'ENVOI d'une mention interroge enfin la porte des liens

Lot livré sur `claude/exciting-planck-aot3lf`. Suite directe de #20897 (l'ÉDITION),
#20966 (le push d'ENVOI) et #20969 (le canal PULL) : c'est la dernière case de la
matrice `puits × (ENVOI | ÉDITION)` que l'audit adversarial de #20897 avait dressée
dans `services/messaging/mentionRecipients.ts`.

## Ce qui était mesuré

`grep -n 'MENTION_CREATED' src --include=*.ts | grep -v __tests__` rendait TROIS
sites de production :

| site | contexte | gardes |
|---|---|---|
| `socketio/emitMentionCreated.ts` | les 4 transports d'ÉDITION | plancher, auto-mention, demande en attente, **lien mort** (#20897) |
| `socketio/handlers/MessageHandler.ts:1549` | `broadcastNewMessage` (**ENVOI**) | demande en attente + auto-mention — **pas de lien mort** |
| `socketio/MeeshySocketIOManager.ts:3279` | `_broadcastNewMessage` (**ENVOI**) | idem |

Bob est un **inscrit** entré dans la conversation par un lien dont `expiresAt` est
passé. L'échéance ne touche ni `isActive` ni `bannedAt`, donc sa participation est
VIVANTE et `validateMentionPermissions` le valide. Alice envoie un message **neuf**
« @bob … » : `mention:created` partait sur `user:<bob>` avec `content:
message.content`, pendant que `GET /conversations/:id/messages` lui répond
`403 SHARE_LINK_EXPIRED` (`routes/conversations/messages-list.ts`).

Et le doc-comment de `emitMentionCreated` affirmait que « le chemin d'envoi l'émet
déjà (`broadcastNewMessage`) ». C'était faux au seul sens qui compte : le chemin
d'envoi émettait son PROPRE bloc, à deux fichiers de l'unité, donc sans la garde
qu'elle venait de poser.

## Ce que le lot fait

**La CONVERGENCE, pas une troisième copie de la loi.** Les deux blocs dépliés
deviennent un appel à `emitMentionCreated`, dont le TYPE exige déjà `prisma` : un
septième transport qui l'oublierait ne compile pas. `withoutPendingMessageRequests`
part avec les blocs — elle vit dans l'unité depuis #20897, et la relire chez
l'appelant serait une lecture de plus pour le même verdict.

Deux champs nouveaux sur `MentionCreatedParams`, et ils existent parce que le
chemin d'ENVOI **sépare** deux questions que l'ÉDITION confond :

- `editorUserId: string | null` — la garde d'auto-mention. `null` pour un
  expéditeur ANONYME, qui n'a aucun `User.id` et ne peut donc s'auto-mentionner ;
- `announcedSenderId?: string` — ce que la charge ANNONCE (`senderId`, REQUIS par
  `MentionCreatedEventData`), par défaut `editorUserId`. `MessageHandler` y passe
  `senderUserId ?? message.senderId`, exactement ce que la charge annonçait
  avant : **zéro octet de différence sur le fil**, ce que la rétrocompatibilité
  exige (#9223, #9231).

Les deux `null` ⇒ rien ne part (`if (announcedSenderId === null) return`), le même
arbitrage FERMÉ que `readership.kind === 'unknown'` prend sur la même charge.

## La preuve, et ce qu'elle ne couvre pas

| ce qui est prouvé | comment | fichier |
|---|---|---|
| **`mention:created`** ne porte plus le texte vers l'inscrit au lien ÉCHU, et le membre plein est servi | **VALEUR**, à travers la vraie `broadcastNewMessage` et la vraie unité | `socketio/handlers/__tests__/sendPathMentionLinkGate-20970.test.ts` |
| la lecture porte la projection ET les deux clauses que la loi exige | VALEUR (`select` et `where` relus sur l'appel réel) | idem |
| le fil annonce toujours le même `senderId` | VALEUR | idem |
| `announcedSenderId` ≠ garde d'auto-mention, et une identité VIDE ne part pas (6 témoins) | VALEUR sur l'unité | `socketio/__tests__/emitMentionCreated.recipients.test.ts` |
| le CÂBLAGE du second émetteur | VALEUR sur sa propre suite, aux lignes 2581, 2602 et 6956 | `socketio/__tests__/MeeshySocketIOManager.test.ts` |
| aucun SEPTIÈME bloc déplié, sous aucune des cinq orthographes | CLIQUET d'inventaire exact | `__tests__/mention-created-emission-sites-20970.test.ts` |

**Les deux dernières lignes ne disent pas la même chose, et la première
rédaction de ce journal les confondait.** Elle attribuait le câblage du second
émetteur au cliquet. C'est faux, et c'est mesuré : neutraliser l'appel du manager
(`if (false && …)`) ne déplace aucune occurrence du nom d'événement, donc **laisse
le cliquet VERT** — ce sont les trois témoins de sa propre suite qui tombent. Le
cliquet interdit un septième bloc déplié ; il ne dit rien de qui appelle encore
l'unité.

Elle affirmait aussi que le second émetteur « n'a PAS de témoin de valeur ». Il
en a trois — émission, résolution des pseudonymes, garde d'auto-mention (y
compris la collision `Participant.id` = `User.id`). **Ce qu'ils ne voient pas est
la porte des liens** : leur double pose `participant.findMany.mockResolvedValue([])`
pour les DEUX lectures, soit exactement l'angle mort que ce lot décrit ailleurs.

Un témoin de valeur de la porte sur ce site demanderait un fichier à part :
`MeeshySocketIOManager.test.ts` est gelé à 8 158 lignes, mais rien n'interdit un
NOUVEAU fichier sous `MAX_LINES = 1000` (son jumeau du site #1 tient en 294, le
préambule du manager pèse ~650). **C'est un coût refusé, pas une impossibilité**,
et la distinction compte : dire « impossible » aurait fermé la question. Elle est
ouverte en #21017.

Mutations jouées, chacune faisant tomber ses seuls témoins :

| mutation | ce qui tombe |
|---|---|
| le bloc déplié d'avant #20970 remis dans `MessageHandler` | les 3 témoins de valeur **et** le cliquet d'inventaire |
| `announcedSenderId` ignoré | « annonce `announcedSenderId` » |
| les deux champs fusionnés (auto-mention sur l'identité annoncée) | « sert un nommé égal à l'identité ANNONCÉE » + « garde l'auto-mention sur `editorUserId` » |
| le repli FERMÉ retiré | « n'émet RIEN quand l'appelant ne sait ni qui écrit ni qui annoncer » |
| une émission brute plantée dans un fichier de production | le cliquet d'inventaire |
| une RÉFÉRENCE au nom d'événement plantée dans `MeeshySocketIOManager` (sans `.emit`) | le cliquet d'inventaire |

Ce dernier point est la raison pour laquelle le cliquet cherche **toute mention
du nom d'événement** et non la forme `.emit(SERVER_EVENTS.MENTION_CREATED` : le
dépôt émet DÉJÀ par variable ailleurs (`socketio/relationEvents.ts:61`,
`handlers/PostReactionHandler.ts:148` — `const event = cond ? A : B` puis
`.emit(event, …)`). Un cliquet restreint à la forme littérale serait donc
contournable par un motif que le dépôt écrit couramment, sans que personne ait
cherché à le contourner. Contrepartie assumée : un fichier de production qui
voudrait seulement NOMMER cet événement fera rougir le cliquet — et c'est
exactement le moment où quelqu'un doit relire la question.

## Ce que le harnais a mesuré À CÔTÉ — TROIS canaux, pas un

La première rédaction de ce journal n'en nommait qu'un, et écrivait que « le texte
ne part plus vers l'inscrit au lien ÉCHU ». L'audit adversarial a mesuré que cette
phrase est **fausse aux deux tiers**. Le même appel fait partir trois charges qui
portent la même chaîne vers le même destinataire :

| canal | atteint-il le lecteur au lien échu ? | pourquoi |
|---|---|---|
| `mention:created` | **non, depuis ce lot** | la loi des nommés |
| `message:new` → `conversation:<id>` | **OUI** | `joinUserConversations` ne lit que `PARTICIPATION_VIVANTE`, et l'échéance d'un lien ne touche ni `isActive` ni `bannedAt` — c'est la prémisse même du lot (`handlers/join-user-conversations.ts:69-82`) |
| `conversation:updated` → `user:<id>` | **OUI** | `lastMessagePreview: '@bob @carol le code du coffre est 4815'`, le texte intégral, sans clause de lien |
| l'enfilage hors ligne 48 h | **OUI** | `postMessageSyncFanOut:134` appelle `enqueueForOfflineParticipants` sans `excludedQueueKeys`, option que l'unité supporte |

Sur un fil où ce lecteur est présent — et il l'est, la jonction ne regarde pas les
liens — il reçoit donc le texte de **chaque** message par la room de conversation,
pas seulement de ceux qui le nomment. **Le gain de ce lot sur le chemin d'ENVOI
est réel mais ÉTROIT : il ferme le canal le plus ciblé en laissant le plus large
ouvert, dans le même tour de boucle.**

Les trois autres relèvent de **#20968**, dont l'arbitrage — fermer à la JONCTION ou
par ÉMISSION — attend le porteur, et dont le mécanisme existe déjà :
`loadAdmittedAudience` rend `excludedKeys` précisément pour cela
(`socketio/conversationAudienceRooms.ts`), consommé par `hiddenKeys`
d'`emitMessageNewBestEffort` et par `excludedQueueKeys` de la file.

> La question « qu'est-ce qui part À CÔTÉ ? » (leçon 275) ne se pose pas seulement
> à côté du CHAMP qu'on vient de garder : elle se repose à chaque **ÉVÉNEMENT du
> même envoi**. Et la leçon que ce lot a ÉCRITE le dit —
> `tasks/lessons/2026-11-29-ce-qui-part-a-cote-se-redemande-a-chaque-evenement-du-meme-envoi.md`,
> point 3 : « *le chemin d'envoi n'envoie plus le texte au lien mort* aurait été
> faux de deux tiers ». Le journal a employé exactement la forme que sa propre
> leçon proscrit. **Écrire une règle ne l'applique pas au lot qui l'écrit.**

Le noter ici plutôt que l'y geler : un témoin qui fixe une fuite la documente comme
voulue.

## Dimensions

Mûre : **maintenabilité (11)** — un site d'émission au lieu de trois, gelé par un
cliquet qui attrape cinq orthographes.

**NON mûre : sécurité (1), et c'est la conclusion de l'audit.** Deux canaux sur
trois portent encore la même chaîne vers le même destinataire depuis le même site
(§ ci-dessus). Déclarer la dimension mûre sur la fermeture du canal le plus
étroit serait précisément l'affirmation trop large que ce dépôt a déjà payée
trois fois.

**NON mûre : complétude (13)** — le second émetteur n'a pas de témoin de valeur
sur la porte (#21017), et la porte des liens ne ferme qu'UNE mort sur quatre pour
la population des inscrits (décision #20896 (2), inchangée).

Ce qui reste ouvert sur la mention, nommé là où il vit : l'APPARTENANCE (#20967,
que `mentionRecipients.ts` déclare question de produit sur place), les trois
canaux de l'envoi (#20968), la DEMANDE en attente sur `GET /mentions/me` (#20971)
et le stock de `GET /notifications` (#20998).

## Deux écarts de comportement que la convergence a introduits, et qui sont ASSUMÉS

« Zéro octet de différence sur le fil » était trop absolu. Deux cas :

1. **`MeeshySocketIOManager` n'émet plus rien** quand `resolvedSenderId` est
   `undefined` (tous les replis falsy de sa ligne 3081), là où l'ancien bloc
   émettait `senderId: undefined` — un champ que `MentionCreatedEventData`
   déclare REQUIS, donc une charge invalide. La direction est sûre et le cas est
   inatteignable en pratique (`message.senderId` est une relation requise), mais
   ce n'est pas « zéro octet ».
2. **`timestamp` est capturé UNE fois** avant les lectures, au lieu d'être
   recalculé par destinataire dans la boucle. Deux nommés d'un même message
   portent donc le même horodatage, de quelques millisecondes plus tôt. C'est
   plus juste (un message a un instant, pas un par destinataire) et bénin.

Pour le reste, les six champs de `MentionCreatedEventData` sont présents, dans la
même forme, sur les six émetteurs — vérifié champ par champ.

## Perf : de une à trois lectures sur le chemin critique

Le chemin d'envoi passait d'UNE lecture (`withoutPendingMessageRequests`) à DEUX
au nominal (scan vivant borné + demandes) et TROIS quand un nommé est entré par
lien. Elles sont attendues avant `conversation:updated` et avant l'enfilage hors
ligne. `withoutDeadShareLinks` court-circuite sans requête quand aucune ligne ne
porte de `shareLinkId`, et les deux lectures sont servies par
`@@index([conversationId, isActive])` / `@@index([conversationId])`. À mesurer si
`MAX_MENTIONS_PER_MESSAGE` (50) est réellement atteint ; non bloquant.

## Dette laissée derrière : `withoutPendingMessageRequests` est du code mort

Zéro appelant de production après ce lot. Huit harnais la doublent encore, plus un
témoin propre. Le dépôt dit qu'un schéma mort n'est pas neutre, il est un
**patron** — et c'est précisément la forme qu'un septième transport recopierait
au lieu d'appeler l'unité. Consignée en **#21018** plutôt que retirée ici : neuf
fichiers de témoins à toucher dans un lot de contrôle d'accès ajouterait du risque
sans ajouter de garde.

## Gates

`tsc --noEmit` : 0. Les deux cliquets de taille : verts (production −1 ligne au
cumul, `MeeshySocketIOManager.ts` exactement à son plafond). `src/socketio` entier
+ `mentionRecipients` + le cliquet : 221 suites / 3 368 témoins verts.
