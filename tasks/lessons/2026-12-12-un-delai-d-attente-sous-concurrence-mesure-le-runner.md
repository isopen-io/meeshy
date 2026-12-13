## Un délai d'attente, sous concurrence, mesure le RUNNER et non le code (cycle 275, #23616)

**Date** : 2026-12-12 · **Issue** : #23616 · **Cycle** : 275

### Le fait

`Tests · shared` a dépassé les 5 000 ms **deux fois** sur `dev` sans qu'une ligne
de `packages/shared` ait changé (runs 48856868778 et 49020610657) :

```
FAIL __tests__/sticker-ref.vectors.test.ts
  > un point de code seul fait une clé … sur tout l'Unicode
  TestTimeoutError: Test timed out in 5000ms.
```

Les deux fois, 13 587 témoins sur 13 588 étaient verts. **Le rouge nomme un
témoin de sticker ; il n'y a aucun défaut de sticker.**

### La mesure

Sur 4 cœurs, le même jour : un témoin de `packages/shared` à **185 ms isolé**
(`sticker-catalogue.test.ts`) rend **2 164 ms** quand la suite tourne — facteur
**11,7×**. Et le facteur n'est ni uniforme ni prévisible : deux de ses voisins ne
prennent que 1,1× et 1,2×. **Il dépend de ce qui tourne en même temps**, donc il
se tire au sort à chaque run, et un runner plus étroit tire plus haut.

### La leçon

**Un délai d'attente en temps de MONTRE, sous concurrence, n'est pas un détecteur
de défaut : c'est une mesure de la charge du runner.** Trois propriétés le rendent
cher à lire :

1. **Il ne rougit jamais seul.** Le témoin isolé est vert, donc la première
   reproduction innocente le lot — et renvoie chercher ailleurs. Ici la suite
   complète reste verte en LOCAL (541/541) pendant que la CI tombe.
2. **Son message désigne le témoin le plus LENT, pas la cause.** Le nom du
   fichier devient une fausse piste, d'autant plus crédible qu'il est précis.
3. **Il se resserre tout seul.** Chaque fichier de test ajouté au dépôt réduit la
   marge de tous les autres, sans que rien ne bouge dans le témoin qui tombera.

### Ce qui l'a laissé revenir quatre cycles

La classe était **déjà nommée** dans le dépôt, à un autre site : le commentaire de
`packages/shared/__tests__/vectors/behaviour-matrix.test.ts:467` la décrit mot
pour mot (cycle 61 bis, « piste n°3, restée ouverte quatre cycles ») et prévient
qu'elle est « une bombe à retardement pour tout lot un peu large ».

Elle a pourtant été soldée **site par site** : relevé par AST, **14 blocs sur
9 522** déclarent leur budget — les **9 508 autres héritent**.

Et la démonstration est arrivée pendant le lot : **une autre session a soldé le
quatorzième site le même jour** (#23416, sur le témoin tombé), pendant que ce
lot-ci fermait la classe. Deux remèdes au même défaut, le même jour, l'un sur le
site et l'autre sur la classe.

> **Une classe nommée dans un commentaire n'est pas une classe fermée.** Un
> commentaire explique le site où il vit ; il n'a aucun moyen d'atteindre les
> 9 508 autres. C'est la leçon 261 appliquée à un budget : l'énumération des
> sites corrigés porte une seconde affirmation — « ce sont LES sites » — que
> personne ne vérifie.

### La règle pour la prochaine fois

- **Un rouge « timed out » se confronte d'abord à la DURÉE ISOLÉE du témoin, pas
  à son contenu.** Si le témoin isolé est largement vert, le défaut est dans le
  budget, pas dans le code — et aucune lecture du code ne le trouvera.
- **Un défaut de cadre n'est pas une décision.** 5 000 ms est la valeur que
  vitest donne à qui ne demande rien ; elle n'a été mesurée contre aucune suite
  de ce dépôt. Un budget se CHOISIT, avec sa mesure et sa marge écrites sur
  place.
- **Le site de la DÉCISION n'est pas forcément le fichier de configuration.** La
  passerelle choisit son budget dans `jest.setup.js`, pas dans
  `jest.config.json` : un relevé qui ne lit que les configurations l'accuse à
  tort. Résoudre l'EFFECTIF, jamais le déclaré d'un seul fichier.
- **Ne pas resserrer une preuve pour verdir un runner.** Le balayage tombé coûte
  1 114 112 appels parce qu'il prouve une propriété « sur tout l'Unicode ».

### Deux détails de forme, payés pendant le lot

**1. « Ce témoin déclare-t-il un budget ? » ne se lit pas au `grep`.** Mon premier
relevé a répondu **faux dans les deux sens** : il manquait `60_000` (séparateur
`_`) et un `120_000` posé en troisième argument d'un `it(` multi-ligne. Il
annonçait donc comme non déclarés des sites qui l'étaient. Le relevé juste passe
par l'AST (`typescript`).

**2. Une durée lue dans le journal d'une SUITE n'est pas le coût d'un témoin.**
J'ai d'abord cité 2 164 ms comme « le coût au repos » du témoin le plus lent : ce
chiffre venait du run COMPLET, donc il portait déjà la contention qu'il servait à
mesurer. Isolé, ce témoin coûte 185 ms. **Le raisonnement était circulaire, et il
m'a fallu une mutation qui ne tombait pas pour m'en apercevoir** (budget resserré
à 1 000 ms, témoin vert quand même). Un facteur de contention se mesure en
comparant DEUX mesures — isolée et en suite — jamais en lisant la seconde seule.
