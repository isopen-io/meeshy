# Cycle 294 — la sortie d'un invité annonçait un effectif PLAFONNÉ à ceux qui ont droit à l'entier (#23832)

## D'où vient ce lot

Du balayage du cycle 293, qui a rendu quatre défauts prouvables là où il en
cherchait un. Celui-ci est le plus étroit des trois restants — il ne mord
qu'au-dessus de 199 membres vivants — et c'est aussi le plus net : un `select`
sur dix, sous un type qui l'autorise en silence et sous sept témoins qui ne
pouvaient pas tomber.

## Le défaut

`emitConversationMemberCountEvent` décide PAR DESTINATAIRE : au-dessus de
`MEMBER_COUNT_DISPLAY_CAP` (199), il sert l'effectif ENTIER à qui
`canViewExactMemberCount` autorise, et le plafond aux autres. Son verdict se lit
sur DEUX colonnes de la ligne qu'on lui remet — `role` (le rang dans la
conversation) et `user.role` (le rôle plateforme).

`announceGuestDeparture` ne les projetait pas :

```ts
select: { id: true, userId: true },
```

⇒ `seesExactCount` rend `false` pour **tout le monde**, `exactRooms` est vide,
toute l'audience tombe du côté plafonné. L'admin d'un groupe de 243 voyait son
en-tête passer de « 243 » à « **199+** » à chaque sortie d'un visiteur sans
compte, et y rester — les clients POSENT l'effectif absolu que cet événement
porte, et le prochain `GET` est le seul recours. Les quatre lectures REST lui
servent 243.

Neuf des dix appelants du fanout projettent les deux titres, **avec le même
commentaire mot pour mot**. La règle était donc connue, écrite, et récitée —
et c'est exactement la forme qu'un dixième site ne reçoit pas.

## Les trois choses que ce lot a apprises

### 1. Le harnais ne pouvait pas EXPRIMER le défaut, et six témoins verts le cachaient

Les sept témoins de la porte s'exécutent tous **sous** le plafond, où
`presentMemberCount` rend le même objet dans les deux branches : l'omission y
est strictement indiscernable. C'est la leçon 261 — **un témoin de RANG s'écrit
sur un rang AUTRE que le premier.**

Mais il y avait pire, et c'est ce qui a coûté une passe. Le double d'`io` du
harnais rend `{ emit }` sans `.to`, alors qu'`emitToRooms` compose
`io.to(a).to(b)…` avant d'émettre une fois. **À 243 restants, la chaîne levait
dès le deuxième maillon** — exception avalée par le `catch` best-effort de
l'annonce — et le premier jet du témoin observait **zéro** émission au lieu
d'une mauvaise. Six témoins ne l'avaient jamais vu parce qu'à un seul restant la
chaîne n'a qu'un maillon.

> **Un harnais calibré sur le cas minimal ne dit rien du cas qui compte, et il
> ne le dit pas en ÉCHOUANT — il le dit en rendant un verdict d'une autre
> question.** « Zéro émission » et « la mauvaise émission » se ressemblent dans
> un rapport de test et n'ont pas la même cause.

### 2. Les deux témoins ne se subsument pas, et une mutation l'a prouvé

La doctrine du dépôt veut deux témoins pour une lecture résolue : un de
PROJECTION sur la requête, un de VALEUR sur la réponse. On pouvait croire le
second suffisant ici. **Non** : la mutation qui ne retire que `user.role` laisse
le témoin de VALEUR **vert**, parce que l'admin du témoin est un admin de
CONVERSATION et non un MODERATOR plateforme. Seul le témoin de PROJECTION tombe.

Les deux titres se cherchent donc séparément, dans le témoin comme dans le
cliquet.

### 3. Le cliquet juge le FICHIER, et sa limite est la raison de son existence

Apparier chaque `participants:` au `select` qui l'a produit demanderait de
résoudre cinq formes d'argument (identifiant local, littéral avec spread, accès
de propriété, constante partagée, appel de fonction), dont deux ne se résolvent
pas statiquement — et deviner y fabriquerait des verdicts. Le balayage exige donc
qu'une projection du FICHIER nomme les deux titres, et sa limite est écrite :
un fichier qui les nommerait dans une projection sans rapport passerait.

Ce qu'il interdit n'est pas l'erreur, c'est l'**IGNORANCE** de la règle dans un
fichier qui appelle le fanout. C'est ce qui aurait attrapé le défaut mesuré, et
c'est ce qui posera la question au onzième appelant. Inventaire gelé **VIDE** :
il n'existe aucun appelant légitimement aveugle aux deux titres, puisque les
remettre coûte deux colonnes d'une ligne déjà lue.

## Gates

| gate | résultat |
|---|---|
| `npx tsc --noEmit` (passerelle) | **0** |
| famille effectif / sorties / arrivées (10 suites) | **127 / 127 témoins verts**, 2,4 s |
| `src/socketio/` + routes de conversation | voir le commentaire de clôture |
| témoins neufs | **5** — 2 sur la porte (valeur au-dessus du plafond, projection), 3 sur le cliquet |

### ROUGE prouvé quatre fois

| mutation | ce qui tombe |
|---|---|
| le `select` retire les DEUX titres (le défaut) | les 2 témoins neufs de la porte ; les **six** anciens restent verts, et c'est le constat qui a motivé le lot |
| le `select` ne retire que `user.role` | le témoin de PROJECTION, **et lui seul** — voir § 2 |
| un appelant perd ses deux titres | 2 des 3 témoins du cliquet, qui **nomment le fichier** |
| le balayage ne reconnaît plus l'appel | le témoin de non-vacuité, et lui seul |

## Ce qui reste, nommé

- **Cette porte, seule des cinq fins d'appartenance, n'APPENDE pas le sujet à
  l'audience.** Son commentaire reprend un raisonnement que
  `participant-removal.ts:205-210` a explicitement réfuté. La fenêtre est
  étroite (la porte invitée joint la room à l'authentification) et le geste est
  celui de l'invité lui-même : ce lot ne le tranche pas, et l'issue le dit.
- **#20051** — la lecture de `remaining` reste non bornée. Défaut distinct
  (borne, pas colonnes), issue ouverte.
- **#23833** et **#23834** restent les deux autres trouvailles du balayage du
  cycle 293, #23834 étant la plus grave des trois : un message de conversation
  de lien qui n'atteint pas un pair ayant fermé le fil, ni en direct ni au
  rejeu.
