# Un délai d'attente, sous concurrence, mesure le RUNNER et non le code

**Date** : 2026-12-12 · **Issue** : #23616 · **Cycle** : 274

## Le fait

`dev` ROUGE à sa tête sur `Tests · shared` (run 49020610657) :

```
FAIL __tests__/sticker-ref.vectors.test.ts
  > un point de code seul fait une clé … sur tout l'Unicode
  TestTimeoutError: Test timed out in 5000ms.
```

Le rouge nomme un témoin de **sticker**. Il n'y a aucun défaut de sticker : le
témoin passe en **1 462 ms** au repos, et la suite entière rend 540/540 fichiers
verts. Il a dépassé parce que la CI met 540 fichiers en concurrence sur le CPU
d'un runner — facteur mesuré **≥ 3,42×**.

## La leçon

**Un délai d'attente en temps de MONTRE, sous concurrence, n'est pas un
détecteur de défaut : c'est une mesure de la charge du runner.** Il a trois
propriétés qui le rendent coûteux à lire :

1. **Il ne rougit jamais seul.** Le témoin isolé est vert, donc la première
   reproduction innocente le lot — et renvoie chercher ailleurs.
2. **Son message désigne le témoin le plus LENT, pas la cause.** Le nom du
   fichier devient une fausse piste, d'autant plus crédible qu'il est précis.
3. **Il se resserre tout seul.** Chaque fichier de test ajouté au dépôt réduit la
   marge de tous les autres, sans que rien ne bouge dans le témoin qui tombera.

## Ce qui l'a laissé revenir quatre cycles

La classe était **déjà nommée** dans le dépôt, à un autre site : le commentaire
de `packages/shared/__tests__/vectors/behaviour-matrix.test.ts:467` la décrit mot
pour mot (cycle 61 bis, « piste n°3, restée ouverte quatre cycles ») et prévient
qu'elle est « une bombe à retardement pour tout lot un peu large ».

Elle a pourtant été soldée **site par site** : treize témoins déclaraient leur
budget, **9 506 héritaient le défaut de 5 000 ms de vitest**. Et au relevé, **deux
témoins non déclarés étaient plus LENTS que celui qui est tombé** (2 164 ms,
2 134 ms) : le rouge suivant était déjà chargé.

> **Une classe nommée dans un commentaire n'est pas une classe fermée.** Un
> commentaire explique le site où il vit ; il n'a aucun moyen d'atteindre les
> 9 505 autres. C'est la leçon 261 appliquée à un budget : l'énumération des
> sites corrigés porte une seconde affirmation — « ce sont LES sites » — que
> personne ne vérifie.

## La règle pour la prochaine fois

- **Un rouge « timed out » se confronte d'abord à la DURÉE AU REPOS du témoin,
  pas à son contenu.** Si le témoin isolé est largement vert, le défaut est dans
  le budget, pas dans le code — et aucune lecture du code ne le trouvera.
- **Un défaut de cadre n'est pas une décision.** 5 000 ms est la valeur que
  vitest donne à qui ne demande rien ; elle n'a été mesurée contre aucune suite
  de ce dépôt. Un budget se CHOISIT, avec sa mesure et sa marge écrites sur
  place.
- **Le site de la DÉCISION n'est pas forcément le fichier de configuration.** La
  passerelle choisit son budget dans `jest.setup.js`, pas dans
  `jest.config.json` : un relevé qui ne lit que les configurations l'accuse à
  tort. Résoudre l'EFFECTIF, jamais le déclaré d'un seul fichier.
- **Et ne pas resserrer une preuve pour verdir un runner.** Le balayage tombé
  coûte 1 114 112 appels parce qu'il prouve une propriété « sur tout l'Unicode ».
  Le borner aurait verdi la CI en échangeant une preuve contre un échantillon.

## Un détail de forme, payé pendant le lot

**« Ce témoin déclare-t-il un budget ? » ne se lit pas au `grep`.** Mon premier
relevé a répondu **faux dans les deux sens** : il manquait `60_000` (séparateur
`_`) et un `120_000` posé en troisième argument d'un `it(` multi-ligne. Il
annonçait donc des sites non déclarés qui l'étaient, et aurait pu annoncer
l'inverse. Le relevé juste passe par l'AST (`typescript`), et c'est ce relevé qui
a rendu les deux témoins plus lents que celui qui était tombé.
