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
| le texte ne part plus vers l'inscrit au lien ÉCHU, et le membre plein est servi | **VALEUR**, à travers la vraie `broadcastNewMessage` et la vraie unité | `socketio/handlers/__tests__/sendPathMentionLinkGate-20970.test.ts` |
| la lecture porte la projection que la loi exige | VALEUR (`select` relu sur l'appel réel) | idem |
| le fil annonce toujours le même `senderId` | VALEUR | idem |
| `announcedSenderId` ≠ garde d'auto-mention (4 témoins) | VALEUR sur l'unité | `socketio/__tests__/emitMentionCreated.recipients.test.ts` |
| **le SECOND émetteur passe bien par l'unité** | **CÂBLAGE** — inventaire EXACT d'UN seul site d'émission dans tout `src/` | `__tests__/mention-created-emission-sites-20970.test.ts` |

**Le second émetteur n'a PAS de témoin de valeur, et il faut le dire.** Construire
`MeeshySocketIOManager` demande une quarantaine de doubles de modules (sa propre
suite en porte 650 lignes de préambule), et le cliquet des tailles de suites
interdit de grossir cette suite (8 158 lignes, plafond gelé). Ce qui le tient est
donc l'inventaire exact du cliquet — `toEqual([SITE_UNIQUE])`, jamais `toContain`
ni un plancher — plus les témoins de valeur de l'unité elle-même. **C'est une
preuve de câblage, pas de valeur** : un témoin de la loi et de la fonction ne dit
rien du câblage (leçon du 2026-11-29), et l'inverse est vrai aussi.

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

## Ce que le harnais a mesuré À CÔTÉ, et qui n'est pas ce lot

Le même envoi fait partir `conversation:updated` vers `user:<bob>` — la room
PERSONNELLE du lecteur au lien ÉCHU — avec
`lastMessagePreview: '@bob @carol le code du coffre est 4815'`, **le texte intégral
du message**. Mesuré sur la charge réelle, pas déduit. Cet éventail-là
(`postMessageSyncFanOut`) n'a aucune clause de lien, et il relève de **#20968**,
dont l'arbitrage — fermer à la JONCTION ou par ÉMISSION — attend le porteur.

> La question « qu'est-ce qui part À CÔTÉ ? » (leçon 275) ne se pose pas seulement
> à côté du CHAMP qu'on vient de garder : elle se repose à chaque **ÉVÉNEMENT du
> même envoi**. Trois émissions partent d'un `broadcastNewMessage`, et le harnais
> écrit pour en juger UNE affiche les trois.

Le noter ici plutôt que l'y geler : un témoin qui fixe une fuite la documente comme
voulue.

## Dimensions

Mûres : sécurité (1), complétude (13), maintenabilité (11 — un site d'émission au
lieu de trois, gelé par un cliquet).

Non mûre : rien de nouveau. Ce qui reste ouvert sur la mention est nommé là où il
vit — l'APPARTENANCE (#20967, que `mentionRecipients.ts` déclare question de
produit sur place) et le stock de `GET /notifications` (#20998).

## Gates

`tsc --noEmit` : 0. Les deux cliquets de taille : verts (production −1 ligne au
cumul, `MeeshySocketIOManager.ts` exactement à son plafond). `src/socketio` entier
+ `mentionRecipients` + le cliquet : 221 suites / 3 368 témoins verts.
