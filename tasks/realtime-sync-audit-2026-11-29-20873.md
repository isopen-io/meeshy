# 2026-11-29 — Un verdict n'est pas plus honnête que la plus faible des lectures qui le composent (#20873)

**Date** : 2026-11-29 · **Branche** : `claude/exciting-planck-6ahir3` · **Issue** : #20873

**À la suite de** #20825, qui a donné une voix à l'ignorance du site qui
COMPTE. Il n'en a donné aucune à celle des sites dont le compte DÉPEND.

## Le défaut

Le non-lu d'un lecteur est le produit de DEUX lectures : la fenêtre de messages
au-dessus de son plancher, et le masquage qu'il a posé sur sa propre vue
(« supprimer pour moi », `clearHistoryBefore`). #20825 a rendu la première
honnête — une panne y rend `complete: false`, et les cinq émetteurs de
`conversation:unread-updated` se taisent au lieu de pousser « tu n'as rien de
non lu ».

La seconde était chargée par la porte de **COURTOISIE** :

```ts
const [cursors, hidingByUser] = await Promise.all([
  prisma.conversationReadCursor.findMany({ … }),
  loadPersonalHistoryHidingByUser(prisma, { … }),   // ← avale sa propre panne
]);
```

`loadPersonalHistoryHiding*` rend une carte VIDE sur panne, et une carte vide se
lit `?? NO_PERSONAL_HIDING` chez tous ses consommateurs — soit **« ce lecteur ne
masque rien »**, indistinguable d'un lecteur qui ne masque réellement rien. La
panne n'atteignait donc jamais le `catch` qui sait dire `UNREAD_COUNT_UNAVAILABLE` :

- `computeUnreadCounts` rend un **entier réel** ;
- le verdict répond **`complete: true`** ;
- le compte est **sur-compté** de tout ce que le lecteur a retiré de sa vue.

Les trois axes étaient atteints : un participant (`unreadCountOfParticipant`),
une conversation × N participants et un lecteur × N conversations
(`MessageReadStatusService`).

Direction de l'erreur, et il faut le dire : vers le HAUT, moins collant que le
zéro de #20825 — ouvrir la conversation fait avancer le plancher au-delà des
messages masqués. **Ce qui n'a aucun signal correcteur, c'est l'INTERVALLE** :
rien ne réémet un compte corrigé avant le prochain événement de non-lu, et la
lecture REST de la liste passe par le même fail-open — rafraîchir ne corrige
rien tant que la table de masquage est illisible. Le dépôt écrit lui-même ce que
l'utilisateur en voit (`unreadCountOfParticipant.ts`) : « a badge counting
messages the list refuses to show is a badge scrolling cannot put out: **there
is nothing left to scroll** ».

## La réparation, qui n'invente aucune posture

Le dépôt possédait déjà le vocabulaire : `UnreadableHidingPosture =
'serve' | 'refuse'` (`messaging/messageReadAccess.ts`), et `readingLawOf` choisit
la porte depuis lui. Deux axes sur trois avaient même déjà leur jumelle
propageante (`readPersonalHistoryHiding`, `readPersonalHistoryHidingByUser`) ;
le troisième n'en avait pas, son `try/catch` vivant EN LIGNE dans le corps.

1. `readPersonalHistoryHidingByConversation` **extraite** —
   `loadPersonalHistoryHidingByConversation` devient son enveloppe de courtoisie.
   Les trois axes ont désormais chacun leur paire, et la posture `'serve'` reste
   disponible et DOCUMENTÉE pour les surfaces qui SERVENT une conversation.
2. Les trois compteurs prennent la porte propageante. Coût : **nul**. Aucune
   requête de plus, aucun nouveau mode de panne pour un lecteur sans compte —
   les trois lectures sautent entièrement quand il n'y a pas d'`userId` (ou pas
   d'id du tout), ce qui est la forme nominale derrière un lien de partage.
3. `measureUnreadCountsForUser` compose son repli d'affichage **AVANT** le
   `try`, et son `catch` le lui rend.

> **La posture de courtoisie n'était pas la mauvaise posture : c'était la
> posture du mauvais APPELANT.** « Masquer est une courtoisie, montrer la
> conversation est le produit » est juste — d'une surface qui SERT. Un appelant
> dont le verdict est recopié AUTORITAIREMENT par les clients n'a rien à faire
> à cette porte, et le doc-comment du module nommait la posture sans nommer à
> qui elle appartenait.

### Le troisième point n'est pas cosmétique, et il n'était pas dans l'issue

`unreadCountsUnproven` DÉRIVE son ensemble `unproven` des clés de la carte qu'on
lui remet. Sur une carte VIDE, il rendait donc :

```
{ counts: {}, complete: false, unproven: ∅ }
```

— ce qui viole l'invariant que son propre type DÉCLARE
(`complete === (unproven.size === 0)`). Et l'instantané de reconnexion ne filtre
pas sur `complete` : il filtre sur `unproven` (`MeeshySocketIOManager:1741`). Il
ne se taisait donc **que par l'accident d'une carte sans clés**, pendant que la
liste REST lisait la même carte comme « zéro partout » — là où l'axe frère sert,
lui, des zéros AUX BONNES CLÉS.

Le repli hissé referme les deux : le `catch` NOMME chaque conversation demandée,
quelle que soit l'étape tombée — y compris la lecture du masquage, qui est
batchée sur toutes et ne prouve donc rien d'aucune.

> **Un verdict qui dit « quelque chose est faux » sans dire QUOI ne tait rien
> chez le consommateur qui lit le QUOI.** Deux champs qui portent la même
> phrase à deux grains se vérifient contre le consommateur qui lit chacun, pas
> contre l'invariant écrit au-dessus d'eux.

## Ce que les témoins existants gelaient — le vrai contenu du lot

L'issue nommait deux témoins qui figeaient le fail-open, au niveau du
CHARGEUR. Il y en avait **quatre de plus**, au niveau du COMPTEUR, et ils sont
pires parce qu'ils affirment l'inverse de ce qu'ils prouvent. Les quatre
harnais de `unread-unproven-20825.test.ts` montaient :

```ts
personalHistoryHiding: { findMany: jest.fn<any>().mockResolvedValue([]) },
```

**`personalHistoryHiding` n'est un modèle de NULLE PART** — zéro occurrence dans
`schema.prisma`, zéro dans toute source de production, et une seule dans tout le
dépôt : ce fichier de témoins. La lecture du masquage levait donc un `TypeError`
à **chaque** appel, la porte de courtoisie l'avalait, et le témoin intitulé
**« measureUnreadCount PROUVE un vrai zéro — le silence est réservé à
l'ignorance »** certifiait `complete: true` sur un compte dont une des deux
lectures n'avait jamais conclu.

> **Un double qui monte une table INEXISTANTE ne rate pas bruyamment : il rate
> sous la forme exacte du défaut qu'il est censé interdire.** Il n'y a aucune
> erreur à lire, aucun avertissement, aucun `undefined` qui remonte — le
> fail-open rend la fiction indistinguable de la réalité, et le témoin passe au
> vert EN EXERÇANT le chemin de panne tout en croyant exercer le chemin
> nominal. C'est la famille « un témoin qui ne peut pas tomber » avec une
> aggravation : celui-ci POUVAIT tomber, et c'est le correctif qui l'a fait
> tomber, trois cycles plus tard.

La leçon de méthode qui l'attrape est moins le nom de la table que la
confrontation : **un double de Prisma se confronte au SCHÉMA, pas au besoin du
témoin.** Un `prisma.<x>` monté dans un double sans `model X` correspondant est
une affirmation comme une autre, et celle-ci est vérifiable d'une commande.

Les deux témoins du chargeur sont réécrits pour dire **d'où vient** leur carte
vide : chacun interroge les DEUX portes dans le même témoin — la courtoisie
dégrade, la propageante lève. Sans ce second volet, ils attestaient une valeur
sans distinguer les deux phrases, c'est-à-dire exactement l'indistinction dont
trois compteurs ont tiré un `complete: true`. Et la variante `ByConversation`,
seule des trois sans témoin de chemin de levée — faute d'avoir une jumelle à
interroger — en a un.

## Preuve

| gate | verdict |
|---|---|
| `npx tsc -p tsconfig.json --noEmit` (sans pipe) | **0 erreur** |
| `unread-hiding-unproven-20873.test.ts` (neuf) | **8 verts** |
| le ROUGE, sur l'arbre d'avant | **7 des 8 tombent** ; le 8e garde le cas nominal, qui doit être vrai des DEUX côtés |
| `unread-unproven-20825.test.ts` | 17 verts (4 rouges après le correctif, avant de nommer les tables réelles) |
| `personalHistoryFilter.test.ts` | 28 verts (dont 1 neuf) |

Le ROUGE est prouvé par la forme RÉELLE de l'échec, et c'est ce que les témoins
de #20825 ne pouvaient pas voir : ils faisaient tomber la lecture des MESSAGES.
Ici c'est la lecture du MASQUAGE qui lève pendant que tout le reste répond — et
le témoin exerce les **deux** tables du masquage séparément, parce qu'elles
voyagent dans le même `Promise.all` et qu'un lot qui n'en garderait qu'une
laisserait l'autre moitié du défaut en place.

## Le second tour : ce que l'audit adversarial a cassé

Cinq constats, dont un BLOQUANT qui retourne la conception du premier tour.

### F2 (bloquant) — le resserrement détruisait chez l'autre public

Le premier tour faisait passer les trois axes par la porte PROPAGEANTE, pour
que leur panne atteigne le `catch`. Juste pour les cinq émetteurs temps réel,
qui savent se taire — **destructeur pour `GET /conversations`**, qui appelle la
PROJECTION, jette le verdict, et lit `unreadCountMap.get(id) || 0`. Côté web,
`conversation.unreadCount ?? 0` alimente la liste ET la pastille d'icône
d'application, et la liste tourne en `staleTime: Infinity`.

| avant le lot | après le premier tour |
|---|---|
| un badge un peu trop HAUT, qui s'éteint au premier défilement | **ZÉRO partout, pastille d'icône effacée, rien ne les remet** |

C'est la direction COLLANTE que #20825 existe pour fermer, réintroduite une
couche plus bas **par le correctif de #20873 lui-même**.

Deux choses auraient dû l'attraper, et les deux étaient déjà dans le dépôt :
le type le DISAIT (`unreadVerdict.ts` : « les lectures REST et la liste veulent
le repli d'AFFICHAGE […] rien ne change pour elles » — un CONTRAT, lu comme une
description), et **un témoin l'attestait**, hors de l'énumération de l'issue.

> **Servir et dire ne sont pas exclusifs.** La forme juste est une TROISIÈME
> porte, `provenPersonalHistoryHiding*`, qui rend `{ proven, value }` — la
> valeur étant le repli identique à celui de la courtoisie. Et la porte de
> courtoisie devient la **PROJECTION** de celle-là, verdict jeté, exactement
> comme `computeUnreadCounts` projette `measureUnreadCounts` : un seul `catch`
> par module, donc un repli qui ne peut plus diverger entre les deux phrases.

La question à poser à tout resserrement de posture d'échec : **qui lit ce
verdict, et qui le JETTE ?** Celui qui le jette ne peut pas se taire — il
reçoit la valeur, quelle qu'elle soit.

### F1a — le troisième témoin, et pourquoi il avait RAISON

L'issue nommait deux témoins à réécrire ; il y en avait trois, et le troisième
vivait dans un autre fichier :
`MessageReadStatusService.personalHiding.test.ts:344`, « sert le compte non
filtré si la lecture du masquage échoue ».

**Ce n'était pas un témoin de défaut : c'était le témoin du CONTRAT.** Le
premier tour l'a fait tomber ; le second l'a rendu VRAI, et lui a ajouté la
moitié qu'il ne pouvait pas voir — `complete: false`. Les deux assertions sont
disjointes et aucune ne subsume l'autre : « sert le compte non filtré » était
aussi, tant qu'il était seul, la preuve apparente que le compteur se taisait,
ce qu'il ne faisait pas.

> C'est la **leçon 261 appliquée à l'énumération d'une issue**. « Ces témoins
> gèlent le défaut » est vérifiable ; « ce sont les témoins qui le gèlent » ne
> l'avait pas été.

### F3 — un verdict GLOBAL punit ceux que la lecture ne concernait pas

`readPersonalHistoryHidingByUser` filtre les `userId` nuls **avant** de
requêter : un invité de lien de partage n'a aucune ligne à lire, et
`NO_PERSONAL_HIDING` est son masquage VRAI que la requête réponde ou non. Le
verdict global du premier tour retirait donc sa pastille à toute cette
population — celle dont `services/gateway/CLAUDE.md` dit qu'elle n'a « aucun
recours sur iOS/Android » — pour une panne qui ne la regardait pas.

`unproven` ne nomme désormais que les porteurs de compte. **Et
`emitUnreadCountsToRecipients` tait PAR DESTINATAIRE** au lieu de tout-ou-rien
sur `complete` : affiner un grain sans affiner son consommateur ne livre rien
(forme du cycle 122 — « qui AFFICHE ce que le résolveur élit ? »).

### F1b — la leçon du lot, non appliquée dans le fichier voisin

Le double de `MessageReadStatusService.test.ts` ne montait **aucune** des deux
tables réelles du masquage — mais `userPreference` ET `userPreferences`, deux
modèles inexistants. Mot pour mot la classe que ce lot venait de documenter.
Quatorze autres délégués fantômes vivent dans les doubles du gateway : #20941.

> **Écrire une règle ne l'applique pas au lot qui l'écrit** — le dépôt le dit
> déjà (§ « les cinq portes des liens de partage »), et c'est arrivé ici dans
> le même commit que la leçon.

### F1c — un témoin dont le NOM contredisait l'assertion

« should return map of zeros on database error » assertait `size === 0`. Le
`catch` rend maintenant ce que le témoin s'appelle.

### F1d — un cliquet de SOURCE nomme les symboles, donc un renommage le casse

`personal-history-hiding-surface-guard` fige les marqueurs d'application en
mémoire. Il nomme désormais `proven…(` — et gagne le TROISIÈME axe, qu'aucun
marqueur ne gardait. Le fichier vivant à 999 lignes sur un plafond de 1 000,
l'entrée du troisième axe l'a fait rougir : sa raison vit dans le doc-comment
existant, pas dans trois lignes de plus (forme de #20888).

## Ce que ce lot ouvre, et ne corrige pas

- **#20939** — le compte est composé de TROIS lectures, pas deux : les avis de
  capture (`uncountedCaptureNotices`) avalent leur panne en fail-CLOSED, donc
  SOUS-comptent et certifient. Direction inverse, et c'est la pire : un
  `unreadCount: 0` certifié vaut `bridge: null`, donc l'effacement.
- **#20940** — le PONT voyage dans la même charge et garde la courtoisie
  (leçon 275). Le doc-comment de parité de `ConversationBridgeService`, rendu
  faux par ce lot, est corrigé dans ce lot et porte le renvoi.
- **#20941** — quinze délégués Prisma inexistants dans les doubles du gateway.
- **#20942** — `/sync` court-circuite le filtre entier sur `size === 0` : piège
  armé pour le premier client qui demandera la collection `messages`.
