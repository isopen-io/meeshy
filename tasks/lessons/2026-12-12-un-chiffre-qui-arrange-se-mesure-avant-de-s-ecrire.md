## Un chiffre qui ARRANGE se mesure avant de s'écrire (2026-12-12, #23409)

### Ce qui s'est passé

Le lot #23409 remplace une preuve relevée PAR MESSAGE par une preuve relevée UNE
fois pour la déclaration. Le gain de coût est réel et énorme. Mais la
contrepartie est que l'échec change de portée : une lecture qui lève refusait un
message, elle refuse maintenant les cinquante.

J'ai justifié cette contrepartie par un calcul :

> la perte est MOINDRE en espérance — un message était perdu dès qu'une de ses
> **quatre** lectures levait (~200p messages pour cinquante), la déclaration
> l'est dès qu'une des **trois** lève (~150p).

Je l'ai écrit dans le code, dans son témoin, dans le journal du cycle, dans
`services/gateway/CLAUDE.md`, dans le message de commit, dans le corps de la PR
et dans un commentaire d'issue. **Sept endroits.**

**C'est faux.** Le compte de lectures est le MÊME des deux côtés — c'est la même
loi et la même entrée d'écran. Avec `q = (L+E)·p` :

| forme | ce qui tombe | espérance |
|---|---|---|
| unitaire | chaque message, indépendamment, avec prob. `q` | **50·q** |
| groupée | les cinquante ensemble, avec prob. `q` | **50·q** |

Égal **par construction**. Le « ~150p contre ~200p » ne sortait que d'avoir
compté 3 d'un côté et 4 de l'autre — et les deux chiffres étaient faux : le
témoin du dépôt (`messageReadAccess.batch.test.ts`) fige **4** lectures de loi,
plus l'entrée d'écran, soit **5** ; 5 derrière un lien de partage, 2 à 3 pour un
invité anonyme.

La phrase honnête était disponible et restait défendable : *espérance inchangée,
variance accrue, gain de coût réel de ~250 lectures à ~5*.

### La leçon

> **Un chiffre produit pour défendre un choix qu'on a déjà fait ne se vérifie
> pas tout seul : il se relit comme une mesure parce qu'il a la FORME d'une
> mesure.** Et il est d'autant moins vérifié qu'il arrange — personne, soi
> compris, ne va chercher la contradiction d'un résultat qui va dans le bon sens.

Les deux symptômes qui l'auraient attrapé étaient là :

- **le chiffre n'était pas sourcé.** « quatre lectures » et « trois lectures »
  ne renvoyaient à aucun témoin, aucune commande, aucun fichier. Le dépôt FIGE
  ce compte dans un témoin de projection, à deux fichiers de là.
- **les deux membres de la comparaison n'étaient pas comptés de la même
  façon.** Le même paragraphe employait « lectures » au sens « lectures de base »
  pour son « deux cents » (50 × 4) et au sens « interrogations » pour son
  « trois ». Une comparaison dont les deux côtés n'ont pas la même unité ne
  compare rien.

### Et l'asymétrie de coût est la vraie raison d'être prudent

Une justification fausse est pire que l'absence de justification — le dépôt
l'écrit déjà (#23402). Mais une justification fausse **qui va dans le sens du
lot** est pire encore : elle ne sera relue que par quelqu'un qui cherche à casser
le lot, c'est-à-dire par personne, sauf audit adversarial. Et une fois dans
`CLAUDE.md`, elle devient la doctrine que les sessions suivantes citent.

C'est la deuxième fois **le même jour** que je livre un verdict juste avec une
raison fausse (l'autre : `tasks/lessons/2026-12-12-une-garde-qui-ne-nomme-pas-un-champ-ne-prouve-pas-qu-elle-l-ignore.md`).
Le point commun n'est pas l'inattention : dans les deux cas j'ai lu le code
exactement, et j'ai tiré une conclusion quantitative ou causale que je n'ai pas
mesurée.

### Règle pour la suite

Avant d'écrire un chiffre qui défend un choix :

1. **le sourcer** — la commande, le témoin ou le fichier qui le rend. S'il n'y
   en a pas, c'est une estimation, et elle s'écrit comme telle ;
2. **vérifier que les deux membres ont la même unité** — surtout quand l'un
   vient d'un témoin (qui compte des appels) et l'autre du code (qui fait des
   lectures) ;
3. **chercher activement le sens contraire**, une fois, à voix haute : *et si
   c'était égal ? et si c'était pire ?* Pour celui-ci, la réponse tenait en deux
   lignes d'arithmétique.
