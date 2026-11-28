# 2026-11-28 — L'audience d'un événement n'est pas la même question que le droit de le lire (#20824)

**Date** : 2026-11-28 · **Branche** : `claude/edited-audience-20824` · **Issue** : #20824

**À la suite de** : l'audit adversarial de #20817, qui a trouvé ce défaut en
chemin. Deuxième lot consécutif qui part d'une issue déjà instruite plutôt que
d'un relevé neuf — et comme le précédent, l'essentiel de ce qu'il mesure est
**l'écart entre le constat de l'issue (exact) et la réparation qu'elle
proposait (plus coûteuse et moins précise que celle que le dépôt portait déjà)**.

## Le défaut

`emitEditedToReaders` adressait `ROOMS.conversation(id)` **seule** sur ses trois
branches de room, et le plan signé par lecteur faisait **double emploi** : il
décidait la SIGNATURE des URL *et* les ROOMS de destination.

```ts
plan = asAttachments(input.attachments).length === 0 ? null : …   // readerSignedDelivery.ts:318
if (plan) { for (const target of plan.targets) … ; return; }      // rooms PERSONNELLES
… io.to(ROOMS.conversation(conversationId)).emit(MESSAGE_EDITED, payload)  // room SEULE
```

Les trois routes REST d'édition ne chargent pas `attachments` — mesuré :
`include: { sender }` (`routes/messages-writes.ts:386`), `+ replyTo`
(`routes/conversations/messages-advanced-edit.ts:334`) — là où le transport
socket les charge (`attachmentSocketSelect`, `MessageHandler.ts`). **La même
édition prenait donc deux audiences selon le transport qui la portait.**

Un lecteur revenu sur la LISTE a quitté `conversation:<id>` et garde
`user:<id>`. Il a reçu le `message:new` du message (par lecteur, rooms
personnelles, dès qu'il porte une pièce liée au lecteur) ; il ne recevait pas
l'édition REST. La file hors ligne ne le rattrape pas — elle saute les comptes
CONNECTÉS — et le fil web tourne sous `staleTime: Infinity` : sa bulle gardait
la légende d'AVANT, indéfiniment. **Le cas où une édition est une RÉDACTION est
exactement celui qui coûte.**

## Pourquoi quatre lots l'ont contourné sans le voir

Les QUATRE familles d'ids ont reçu exactement ce correctif — `expired` (#18556),
puis `deleted` / `pinned` / `unpinned` (#19943), puis le plafond de lecture
(#20007). `edited` en est restée dehors, et la raison est ÉCRITE au site
d'appel :

> « Élargir n'ouvre aucune surface de confidentialité : ces charges ne portent
> que des ids, jamais de contenu (c'est ce qui rend l'arbitrage simple, et ce
> qui le distingue de l'édition, **gardée par `readership`**). »

**La phrase est vraie de la CONFIDENTIALITÉ et muette sur l'AUDIENCE.**
`readership` garde QUI A LE DROIT de lire ; il ne dit rien de QUELLES ROOMS sont
adressées. Posée comme discriminant entre `edited` et ses quatre voisines, elle
a tenu la question hors du champ — et elle l'a tenue hors du champ de la seule
des cinq dont la charge porte **le TEXTE**, c'est-à-dire celle qui en avait le
plus besoin.

> **Une note qui répond à une DIMENSION se relit comme répondant au site.**
> C'est la forme du cycle 123 (« que transporte-t-il à côté ? ») appliquée non à
> une charge mais à une JUSTIFICATION : la phrase parle de fuite, la question
> est de livraison, et rien ne les confronte parce qu'elles n'emploient pas les
> mêmes mots.

Et le dépôt l'avait ÉRIGÉE EN FAIT. `MessageHandler.ts:928`, pour justifier un
éventail `mention:created` vers les rooms personnelles :

> « quelqu'un que l'édition vient de nommer n'est pas forcément dans
> ROOMS.conversation(id), et **`message:edited` ne fan que là**. »

Au présent de l'indicatif, exact au moment où il a été écrit, et consommé
ensuite comme une propriété acquise. Les trois notes sont corrigées sur place —
c'est la moitié du lot qui empêchera le prochain de se tromper.

## Ce que l'issue proposait, et pourquoi ce n'est pas ce qu'il fallait faire

L'issue proposait `loadLiveAudience` + `conversationAudienceRooms`, « ~5 lignes,
`loadLiveAudience` est déjà importé et appelé dans la même fonction ». Le
constat est juste, la réparation à moitié.

**`translationReaders` CALCULE DÉJÀ l'audience, et `blockedReaderKeys` en jetait
la moitié.** La loi rend `{ kind: 'readers'; rooms; excludedQueueKeys }` —
`rooms` étant « les rooms PERSONNELLES des lecteurs autorisés (`userId ?? id`) »,
composées comme *admis moins sous-plancher*. Le dépouillement n'en gardait que
`excludedQueueKeys`.

Et il y avait un précédent, sur la MÊME loi et la MÊME famille de contenu :
`deliverTextTranslation.ts:178` sert `message:translation` à `readers.rooms`
depuis toujours. **`message:edited` était le seul consommateur de cette loi à
jeter la moitié de sa réponse.**

D'où la forme retenue, `editedAudienceRooms` :

| la loi rend | l'audience | lectures |
|---|---|---|
| `{kind:'readers'}` | `rooms`, que la loi a DÉJÀ nommées | **aucune** |
| `{kind:'room'}` | les participants VIVANTS (`loadLiveAudience`) | un balayage borné |

La seconde branche n'a pas le choix : `{kind:'room'}` est un **court-circuit** —
la loi rend ce verdict AVANT de nommer personne, précisément parce que personne
n'est sous plancher. Il n'y a aucune liste à hériter.

> **Avant de faire payer une lecture à un site, regarder ce que son collaborateur
> lui a déjà rendu.** Le dépôt écrit la règle pour les requêtes (« avant de
> conclure qu'une garde coûterait une requête, regarder ce que le site lit
> déjà ») ; elle vaut d'une VALEUR DE RETOUR, et c'est moins visible : une
> lecture non faite se cherche dans un `select`, une réponse à moitié jetée se
> cherche dans un dépouillement — et un dépouillement a l'air d'un détail de
> forme.

## Le paramètre REQUIS a nommé un troisième transport

`rooms` est requis, **non pas « optionnel, par défaut la room du fil »**. Un
défaut aurait rendu l'oubli silencieux, et l'oubli silencieux EST le défaut que
ce lot répare : c'est `tsc` qui doit obliger chaque transport à répondre.

Il a immédiatement rendu quelque chose que mon relevé n'avait pas : **un
TROISIÈME appelant**, `callSummaryEditedDelivery.ts` (l'édition d'un résumé
d'appel), que l'issue ne nomme pas et que je n'avais pas compté — j'avais lu
« deux transports » dans le doc-comment d'`editedAudience.ts` et je m'étais
arrêté là. Le fichier dit pourtant « DEUX des trois appelants » quatre
paragraphes plus bas.

> **Un paramètre requis est un instrument de relevé.** Il ne vérifie pas que les
> sites connus sont justes : il ÉNUMÈRE les sites. Et il le fait sur le graphe
> réel, là où un doc-comment énumère sur la mémoire de celui qui l'a écrit —
> leçon 261, rendue exécutable.

## Ce qui rend l'élargissement sûr, et ça se MESURE

C'est la seule question qui compte : la charge porte le texte édité. Mesuré sur
l'adaptateur réel
(`node_modules/.bun/socket.io-adapter@2.5.8*/…/in-memory-adapter.js`) :

```js
apply(opts, callback) {
  const except = this.computeExceptSids(opts.except);   // ids de SOCKET des rooms exclues
  for (const room of rooms) for (const id of this.rooms.get(room)) {
    if (ids.has(id) || except.has(id)) continue;        // ← soustraction par SOCKET
    callback(socket); ids.add(id);                      // ← dédoublonnage
  }
}
```

Deux propriétés, et chacune ferme un risque de l'élargissement :

- **`except()` soustrait par id de SOCKET sur l'union des rooms de `to()`** —
  nommer la room personnelle d'un lecteur scellé ou sous plancher **n'annule pas
  son exclusion**. Sans cette propriété, le lot transformait un défaut de
  livraison en fuite de contenu, ce qui est strictement pire que ce qu'il
  répare.
- **`ids.add(id)`** garantit UNE remise par socket, même présent dans deux rooms
  de l'émission — d'où une seule émission, avec le tableau entier.

La preuve la plus parlante n'est pas celle-là, c'est celle des témoins : **les
dix témoins de plancher d'historique passent sans qu'une seule assertion
change.** Seul le harnais apprend `to(string[])`. Les assertions de
confidentialité — « un invité SANS historique, entré après le message, ne reçoit
pas le texte édité », « le texte édité n'apparaît dans AUCUNE charge qui parte
vers lui » — tiennent telles quelles sous l'audience élargie.

## Le fail-closed n'est pas retourné, et c'est la seule case où `edited` diverge

L'audience s'applique **APRÈS** `readership`, jamais à sa place. Une lecture
tombée rend `{kind:'unknown'}` et ne sert toujours **RIEN** — ni la room, ni les
rooms personnelles.

C'est la seule case de la matrice d'audience où `edited` diverge de ses quatre
voisines, et la divergence est une DÉCISION :

| famille | lecture tombée | pourquoi |
|---|---|---|
| ids (`deleted`, `expired`, `pinned`, `unpinned`) | **replie** sur la room du fil | la charge ne porte aucun contenu ; se taire perdrait la mutation |
| `edited` | **se tait** sur les deux canaux | la charge porte LE TEXTE ; on ne sait NI qui est bloqué NI qui est autorisé |

Le témoin de la boucle a donc été exclu pour `edited` — avec sa raison écrite —
et remplacé par le sien, qui assert le silence. **Faire entrer `edited` dans la
matrice en forçant l'uniformité aurait retourné un fail-closed en croyant
aligner une audience.**

## Preuve

| gate | verdict |
|---|---|
| `npx tsc -p tsconfig.json --noEmit` (sans pipe) | **0 erreur** |
| `editedAudienceRooms.test.ts` | 8 verts (neufs) |
| `broadcastMessageMutation.mutationAudience.test.ts` | 20 verts (`edited` entré dans la matrice) |
| `broadcastMessageMutation.historyFloor.test.ts` | 10 verts, **aucune assertion changée** |
| les onze suites d'édition | 129 verts |
| cliquets | porte d'émission, signature d'édition, promesses détachées, `allSettled`, budget de taille, loi d'audience, séparation des rooms de post — tous verts |
| **suite ENTIÈRE du gateway** | **3 090 / 3 096 suites, 45 964 / 45 982 témoins** |

Les **6 suites rouges** sont toutes de la famille de conversion d'images
(`heif-*`, `avif-*`, `ExifStrip.*`) et **toutes rouges à l'identique sur
`origin/dev` NU** — mesuré dans un worktree détaché, 15 rouges / 40 verts sur 5
d'entre elles. Cause : les conteneurs de session n'ont ni `heif-convert`, ni
`avifenc`, ni `jpegtran`, que la CI installe. Aucune n'est dans le rayon de ce
lot. Le bandeau de `CLAUDE.md` en annonçait **3 pour 4 rouges** — compté le
matin même sur les suites qu'un autre lot touchait — et il est corrigé dans ce
lot avec la PORTÉE de la mesure, qui est ce qui manquait.

**Le ROUGE est prouvé dans les deux sens** : `editedAudienceRooms` mutée pour
rendre la seule room de conversation (l'audience d'avant) ⇒ **9 rouges** sur les
quatre suites d'audience, puis restaurée ⇒ 129/129. Les 8 témoins neufs
échouaient tous avant l'implémentation (`is not a function`).

## La compatibilité CLIENT se vérifie, elle ne se suppose pas

Un élargissement d'audience fait recevoir l'événement à des clients qui ne le
recevaient pas — **dont certains n'ont pas le message en cache**. Un client qui
INSÉRERAIT sur une édition afficherait une bulle hors contexte, et le lot aurait
échangé une bulle périmée contre une bulle fantôme. Mesuré sur `apps/web` :

- `applyMessageEdited` est purement un **PATCH** — `patchThreadMessages` mappe
  l'existant et rend `messages` INCHANGÉ quand rien ne correspond ;
- `editLastMessage` est gardé par `last.id !== edit.messageId ||
  isListProtected(last)` ⇒ no-op sauf si le message édité EST le dernier, et
  jamais pour un message protégé ;
- `isStaleEdit` garde les deux en amont.

**Et il ne faut pas surcréditer le lot.** La LIGNE DE LISTE était DÉJÀ
rafraîchie, par le `conversation:updated` qu'`emitConversationPreviewUpdate`
pousse aux rooms personnelles depuis toujours — c'est visible dans le témoin
« reaches all three audiences », dont le nom promettait des « list-screen user
rooms » que cet événement-là servait seul. Ce que ce lot répare est la **bulle
du fil**, pas l'aperçu. Le dire précisément importe : un lot qui s'attribue la
réparation d'une surface qui marchait déjà rend sa propre mesure invérifiable.

## Deux frais payés en chemin

- **`MessageHandler.ts` est hors budget depuis longtemps** (2 254 lignes, dette
  héritée figée à 2 269 par `gateway-file-size-budget.test.ts`). Le lot y ajoute
  **8 lignes** et reste sous le plafond enregistré — mais la première rédaction
  de la note corrigée l'avait porté à **2 268**, à une ligne du rouge. Elle a
  été compressée et l'explication renvoyée au module qui porte la règle. C'est
  la doctrine du dépôt appliquée à de la PROSE : « une règle qui doit être
  retapée à chaque site est une règle qu'un site finira par ne pas avoir » —
  une explication aussi.
- **Deux harnais devaient apprendre `to(string[])`** et rendaient, sans cela, un
  tableau IMBRIQUÉ : `['conversation:x', ['user:a']]`. Le symptôme est un
  `expect(undefined)` sur une recherche par égalité stricte
  (`e.room === 'conversation:x'`), qui **ressemble à une régression de CONTENU**
  alors que seule l'ADRESSE a changé. Trois témoins ont été relus à ce titre
  avant d'être touchés, et la recherche est devenue un helper nommé
  (`addressedTo`) plutôt qu'une égalité recopiée.

## Le seul élargissement NET, et il est écrit sur le site

La question qui décide d'un lot comme celui-ci n'est pas « la livraison est-elle
réparée ? » mais **« qui reçoit le texte qu'il ne recevait pas ? »**. Posée au
diff ligne à ligne, elle rend UNE réponse, et il a fallu la chercher dans la
loi plutôt que dans le lot.

Sur `{kind:'room'}`, `loadLiveAudience` lit `PARTICIPATION_VIVANTE` — la loi
d'audience du dépôt, celle des quatre familles d'ids — qui **ne filtre pas
l'échéance d'un lien de partage** : `withoutExpiredShareLinks` ne vit que sur le
chemin `readers` de `translationReaders`, celui qui compose `admitted`. Un
invité dont le lien vient d'expirer peut donc être nommé dans l'audience.

Ce n'est pas une classe que ce lot ouvre — le court-circuit `{kind:'room'}`
servait déjà la room ENTIÈRE, cet invité compris, et son socket y est. **Le delta
exact est une socket du même invité qui a quitté la room pour la liste**, et
seulement pendant la fenêtre de révocation : bornée à `GUEST_LINK_RECHECK_MS`
(5 min, gigue ±20 %, `handlers/guestLinkWatch.ts`), le REST relisant le lien à
CHAQUE requête et révoquant sur-le-champ.

Resserrer ce site seul coûterait la lecture de liens que le court-circuit existe
pour éviter, et le ferait DIVERGER des quatre familles voisines sur la même
conversation. L'arbitrage est écrit dans le doc-comment, pas seulement ici :
**une dérogation qui ne vit que dans un journal devient, au lot suivant, une
autorisation héritée d'un silence.**

## Ce que ce lot laisse ouvert

- **`message:translation` a le même trou sur `{kind:'room'}`** :
  `deliverTextTranslation.ts:175` sert `roomName` seul quand la loi rend
  `{kind:'room'}`, et `readers.rooms` sinon. Un lecteur revenu sur la liste ne
  reçoit donc pas la traduction d'un message dont personne n'est sous plancher —
  le cas NOMINAL. Mesuré en instruisant ce lot ; non réparé ici parce que la
  troisième audience de ce site (l'enfilage hors ligne des absents) demande
  d'instruire si elle couvre déjà le connecté-hors-room, ce qui est une question
  distincte. **À ouvrir en issue.**
- **Les trois transports REST pourraient charger `attachments`** et servir une
  édition par lecteur comme le socket le fait. Ce lot ne le fait PAS, et c'est
  l'arbitrage de l'issue, repris : charger les pièces changerait aussi la
  CHARGE et tirerait des URL sur le fil. L'audience est le correctif qui ne
  fuit pas.
