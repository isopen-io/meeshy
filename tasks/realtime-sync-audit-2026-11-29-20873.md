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
