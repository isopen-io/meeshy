## Un défaut qui se répète à N sites se répare à sa RACINE, ou pas

**Date** : 2026-12-19 · **Lot** : #24770 · **Mesuré** : 11 sites corrigés, 484 laissés muets, 4 harnais cassés, 14 témoins rouges.

### Ce qui s'est passé

Un audit adversarial a mesuré que `logger.error('…', error)` écrivait `{}` :
`MeeshyLogger.formatMessage` fait `JSON.stringify(arg)` pour un objet, et
`JSON.stringify(new Error(x))` vaut `{}` — `message` et `stack` ne sont pas
énumérables.

Le défaut touchait les **onze sites du lot**. J'ai converti ces onze appels en
`logError`, qui sérialise la cause en chaîne. Le symptôme visé disparaissait, et
le correctif était faux sur trois plans à la fois :

| plan | mesure |
|---|---|
| portée | **484 autres appels** de la même forme restaient muets |
| harnais | **4 suites** doublent `utils/logger` sans `logError` ⇒ `undefined`, `TypeError`, **14 témoins rouges** |
| bruit | là où l'appelant journalise déjà, **4 lignes et 2 piles** par exception, sous un libellé moins précis |

La réparation juste tenait en six lignes dans `formatMessage` : rendre une
`Error` au lieu de la stringifier. Les ~495 sites écrivent le détail d'un coup,
aucun site d'appel ne change, aucun harnais ne casse, et les onze conversions
sont rendues.

### La leçon

> **Corriger les sites qu'un lot touche fait deux choses, et la seconde est la
> plus chère : ça laisse les autres muets, ET ça fait croire la classe fermée.**
> Devant un défaut qui apparaît à plusieurs sites, la question n'est pas « quels
> sites dois-je corriger ? » mais **« qu'est-ce qui, en UN endroit, rend tous
> ces sites faux ? »**.

Le signe qui l'annonce est arithmétique : si le nombre de sites à corriger est
proche du nombre de sites qui emploient la forme, le correctif est au bon
niveau ; s'il en est une petite fraction, la racine est ailleurs. Ici : 11 sur
495.

### Le corollaire qui coûte le plus cher : un correctif de site PEUT CASSER

Un correctif de racine ne change aucun site d'appel, donc il ne peut pas casser
un double de module. Un correctif de site change la SURFACE que le site
consomme — et chaque harnais qui double partiellement ce module perd en silence
ce que le module gagne (`CLAUDE.md` § « Un double PARTIEL d'un module perd en
silence tout ce que le module GAGNE »). Mon lot en a fourni le cinquième
exemplaire du dépôt.

**Et le rouge n'était pas le pire.** Une cinquième suite portait le même double
partiel et restait **VERTE**, parce que ses quatre témoins de chemin d'erreur
n'assertaient que `statusCode` : le handler crashait, le gestionnaire global
répondait 500 lui aussi, et le témoin était satisfait. La leçon du dépôt — *un
témoin qui n'assert que `statusCode` couvre une route morte sans jamais
rougir* — s'est réalisée dans le lot qui la citait.

### Ce qui a rattrapé tout cela, et ce que ça dit du procédé

Aucun de mes gates locaux n'a vu les 14 rouges : les trois suites ne sont pas
dans la voie de parité, et mon relevé « 137/140 » était vrai de sa portée. Ce
sont les tranches de `ci.yml` qui les auraient attrapées — **après** la fusion.

C'est l'audit adversarial qui les a trouvées, en relançant les suites du
VOISINAGE des fichiers touchés plutôt que la liste de gates du dépôt.

> **Une liste de gates répond « mon lot casse-t-il ce que le dépôt garde ? ».
> Elle ne répond pas « mon lot casse-t-il ce qui TOUCHE à ce que j'ai
> changé ? »** — et la seconde question se pose par `--testPathPatterns` sur le
> voisinage, pas par une liste.
