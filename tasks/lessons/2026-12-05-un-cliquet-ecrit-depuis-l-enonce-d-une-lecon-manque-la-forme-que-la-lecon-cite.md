## Un cliquet écrit depuis l'ÉNONCÉ d'une leçon manque la forme que la leçon CITE (2026-12-05, #21718)

Le cliquet d'#21718 refuse les mutations de prototype non rendues dans les
fichiers de témoins du web. Il a été écrit en partant de l'énoncé de la leçon
« rendre une valeur héritée par affectation crée une ombre qui ne part plus »,
qui le formule ainsi :

> **Un `x.p = original` ne rend un état que si `original` venait d'une propriété
> PROPRE de `x`.**

J'ai donc cherché `X.prototype.p = …` — la forme de la PHRASE. Et la leçon, six
lignes plus haut, montre son code :

```ts
const proto = HTMLElement.prototype;      // ← un ALIAS
const originalAnimate = proto.animate;
proto.animate = monEspion;
```

**Le cliquet ne voyait pas l'exemple de la leçon dont il est issu.** Résoudre
l'alias (et l'alias d'alias) a rendu **19 manquements de plus dans 8 fichiers**,
dont `exit-presence.test.tsx` — le coupable d'origine des 200 rouges.

> L'énoncé d'une règle est une ABSTRACTION de ses occurrences, et une
> abstraction perd les enveloppes : un alias local, une parenthèse, une
> assertion de type. Un cliquet se mesure donc d'abord contre les EXEMPLES de la
> leçon, puis contre l'arbre entier — jamais contre la phrase qui l'a inspiré.

### Le symétrique, trouvé par le même moyen : un faux positif sur un fichier JUSTE

La première version accusait `confirm-dialog.test.tsx` de ne pas rendre
`showPopover`. Le fichier le rend, ligne 82 :

```ts
delete (HTMLElement.prototype as { showPopover?: unknown }).showPopover;
```

L'`as` posé pour satisfaire TypeScript empêchait la reconnaissance du retrait.
Le remède est une fonction de trois lignes, `deplier`, appliquée à CHAQUE
opérande avant lecture — parenthèses, `as`, `satisfies`, `!`, `<T>`.

> **Un faux positif sur un fichier juste coûte la créance du cliquet entier** :
> le premier développeur qui vérifie une accusation, la trouve fausse et le dit
> en revue a raison de se méfier des quatre-vingts autres. Un cliquet qui lit du
> TypeScript doit déplier ce que TypeScript pose autour des expressions, sinon il
> mesure la syntaxe des annotations et non le comportement.

### Comment les deux ont été trouvés

Ni par relecture ni par réflexion : en LANÇANT le cliquet sur l'arbre et en
lisant les 29 fichiers qu'il nommait. Les deux défauts sont apparus dans le même
mouvement, l'un comme un silence (8 fichiers manquants, invisibles par
construction) et l'autre comme un bruit (1 fichier accusé à tort, visible
seulement en ouvrant la ligne incriminée).

> **Un cliquet se vérifie dans les DEUX sens, et les deux vérifications ne se
> font pas de la même façon.** Les faux négatifs se cherchent en mutant le
> cliquet (« 16/16 mutations détectées » ne dit rien des formes qu'on n'a pas
> imaginées) ; les faux positifs se cherchent en OUVRANT ce qu'il accuse. Le
> premier sens se mécanise, le second non.
