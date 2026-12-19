## La PORTÉE d'une mesure est une affirmation, exactement comme son résultat

J'ai rapporté, sur quatre lots d'affilée : « voie de parité + **toute la famille
mention** : 138/141 suites, les 3 rouges sont la famille documentée des binaires
absents ». Le chiffre était juste. La phrase était fausse, et l'audit adversarial
du quatrième lot a mesuré **8 témoins rouges de plus**, dans deux suites que mon
lot avait cassées.

La commande que j'avais lancée :

```
npx jest … src/__tests__/unit/services/MentionService …
```

`mention-non-member-14066.test.ts` et `mention-suggestion-decor-10945.test.ts`
vivent dans **le même répertoire** et ne commencent pas par `MentionService`.
J'avais mesuré un **PRÉFIXE DE CHEMIN** et je l'avais rapporté comme une
**FAMILLE**.

Le dépôt porte déjà la règle sur le résultat — « un compte est une AFFIRMATION :
il se compte, il ne s'hérite pas » (cycle 93) — et sur la portée d'un balayage
(#20091 : « une portée est une affirmation, et c'est celle que personne ne relit,
parce qu'elle ne ressemble pas à un inventaire »). Ce qui manquait est la
jonction des deux :

> **Un rapport de mesure contient DEUX affirmations : ce que j'ai trouvé, et
> sur quoi j'ai cherché.** La seconde se vérifie aussi peu que la première se
> vérifie souvent — parce qu'un motif `jest` *ressemble* à une intention, et que
> le résultat qu'il rend est toujours cohérent avec lui-même.

### Ce que ça coûte, et pourquoi c'est pire qu'un rouge

Un rouge non mesuré ne reste pas neutre : il devient une **affirmation de
propreté** sur laquelle le lot suivant s'appuie. Ici il a traversé un audit
adversarial, une PR, et le début d'un rapport à mon porteur, en disant chaque
fois « seule la famille documentée est rouge ».

### Les deux formes mécaniques qui l'évitent

1. **Nommer la famille par son RÉPERTOIRE, pas par un préfixe de nom** —
   `src/__tests__/unit/services/` plutôt que `…/MentionService` ; ou par un motif
   qui dit ce qu'on veut : `--testPathPatterns "(mention|Mention)"`.
2. **Dire la COMMANDE dans le rapport, pas son intention.** « Toute la famille
   mention » n'est pas vérifiable ; `--testPathPatterns "(mention|Mention)"`
   l'est, et quiconque la relit voit immédiatement ce qu'elle rate. Un rapport
   qui cite sa commande transforme une affirmation en mesure.

### Et le corollaire qui vaut au-delà des tests

La même erreur a produit, le même jour, trois autres constats du même audit : un
double qui n'honorait qu'UNE forme de `where` (donc rendait le verdict de
quelqu'un d'autre), un témoin indexé sur `calls[0]` (donc sur l'ORDRE des
lectures d'un service), et un raccourci qui jugeait la PRÉSENCE d'une clé `OR`
au lieu de ses branches. **Les quatre sont la même faute** : un instrument dont
on décrit l'intention au lieu de confronter ce qu'il regarde vraiment.
