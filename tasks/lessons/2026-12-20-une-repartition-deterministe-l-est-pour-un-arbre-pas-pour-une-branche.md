## Une répartition déterministe l'est pour UN ARBRE, pas pour une branche (cycle 315, #24931)

**Date** : 2026-12-20 · **Issues** : #24931, #24932 · **Cycle** : 315

### Le fait

Le lot ayant été fusionné pendant que les tranches de tests tournaient encore,
j'ai voulu savoir si ses six témoins neufs (`OutboxUnknownKindPurgeTests`)
avaient été EXÉCUTÉS. Les tranches SDK 2 à 5 étaient vertes — 10 874 tests — et
les tranches 1 et 6 annulées.

`scripts/ci/ios-test-shards.mjs` dit quelle classe va dans quelle tranche, sans
macOS, et son doc-comment promet : « la même arborescence donne toujours la même
répartition ». Je l'ai donc lancé, et il m'a rendu **tranche 4 — verte**. J'ai
rapporté le lot comme prouvé.

Rejoué sur un `git archive` de la tête **réellement testée** :

```
arbre courant de dev (b854c078b2a) → tranche 4 : -only-testing:…/OutboxUnknownKindPurgeTests
arbre testé          (29cae5dc1c9) → tranche 1 : -only-testing:…/OutboxUnknownKindPurgeTests
```

**Tranche 1 : ANNULÉE.** Les témoins du lot n'avaient jamais tourné.

### Pourquoi la promesse n'était pas fausse, et pourquoi je l'ai mal lue

« La même arborescence donne toujours la même répartition » est exacte, et c'est
tout ce qu'elle dit. La répartition est un GLOUTON sur l'ensemble des classes et
leurs poids mesurés : deux classes ajoutées n'importe où entre deux têtes
suffisent à déplacer la mienne de tranche. Le déterminisme porte sur
*arbre → répartition*, jamais sur *branche → répartition*.

> **J'ai lu une garantie de reproductibilité comme une garantie de stabilité.**
> Ce sont deux propriétés différentes : la première dit que deux exécutions sur
> le même arbre s'accordent ; la seconde dirait que deux arbres s'accordent, et
> personne ne l'a jamais promise.

Et l'erreur tombait **du côté confortable** : elle désignait une tranche VERTE.
Une erreur qui aurait désigné une tranche rouge m'aurait fait enquêter ; celle-ci
m'a fait conclure.

### La règle

- **Pour juger d'un run PASSÉ, toute mesure dérivée du contenu se rejoue sur un
  `git archive` du SHA testé**, jamais sur l'arbre de travail. C'est la règle
  déjà écrite pour les références de cliquets (`CLAUDE.md` § « Avant de proposer
  une PR ») — elle vaut pour toute question qui n'a pas l'air d'être une mesure,
  et « dans quelle tranche ma classe est-elle tombée ? » en est une.
- **Quand des tranches sont annulées, l'exécution d'une classe se PROUVE, elle
  ne se déduit pas.** Le moyen direct et bon marché : un `workflow_dispatch` avec
  `only_testing` sur les suites du lot — une tranche, quelques minutes.
- **Un `only_testing` qui ne matche rien rend un run VERT**, donc le verdict ne
  suffit pas : il faut compter. Le run cible a rendu 183 tests, et les sept
  suites demandées comptent `6+24+5+57+40+45+6 = 183` classe par classe sur
  l'arbre. L'égalité est la preuve ; le vert ne l'était pas.

### Ce qui se transfère

C'est la leçon #21126 (« une suite sautée est VERTE ») à l'étage au-dessus : non
plus « ma suite a-t-elle été sautée ? » mais **« l'outil par lequel je réponds à
cette question lit-il le même monde que le run que je juge ? »**. Un outil qui
lit l'arbre de travail répond toujours — il répond simplement sur un autre arbre,
et rien dans sa sortie ne le dit.
