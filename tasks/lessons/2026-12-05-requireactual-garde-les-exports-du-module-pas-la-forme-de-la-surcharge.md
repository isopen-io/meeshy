## `jest.requireActual` garde les EXPORTS d'un module, pas la FORME de l'objet qu'une surcharge rend — un double partiel descend d'un cran et redevient invisible

**Date** : 2026-12-05 · **Lot** : #22036 (cycle 238) · **Voisins** : #22029, #21945

Ajouter `spend`/`giveBack` aux quatre handlers de réaction a fait tomber **dix
suites** d'un coup, toutes sur `limiter.spend is not a function`. C'est
l'inventaire de #22029 et le patron que le `CLAUDE.md` de la passerelle nomme
depuis le cycle 91 — « un double PARTIEL d'un module perd en silence tout ce que
le module GAGNE ». Rien de neuf jusque-là.

**Ce qui est neuf : une des dix appliquait DÉJÀ la forme prescrite, et elle est
tombée comme les neuf autres.**

```ts
// attachment-reaction-ack-ordering.test.ts, AVANT le lot
...(jest.requireActual('…/socket-rate-limiter') as object),
getSocketRateLimiter: () => ({ checkLimit: async () => true }),   // ← partiel
```

La prescription du dépôt est « `jest.requireActual` + surcharge ciblée », et
elle était respectée à la lettre. Mais `requireActual` prolonge le **module** ;
il ne dit rien de la forme de l'objet qu'une surcharge **rend**. Le double
partiel avait simplement descendu d'un cran — du module vers l'INSTANCE — là où
la règle ne regardait plus.

> **Une règle qui garde un niveau ne garde pas le niveau d'en dessous.** La
> question n'est pas « ai-je prolongé le module ? » mais **« ai-je prolongé tout
> ce que ma surcharge REMPLACE ? »**. Et la forme prescrite est ce qui rend
> l'angle mort coûteux : une suite qui porte le bon idiome ne se relit pas.

Deux corollaires mesurés dans le même lot.

**1. Réparer en fixant le verdict aurait rendu INERTES les témoins de refus.**
Un `spend` qui autorise toujours fait passer les dix suites — et six d'entre
elles pilotent `checkLimit` par `mockResolvedValueOnce(false)` pour exercer leur
chemin de refus. Elles seraient passées au vert **par le chemin nominal**, ce
que le `CLAUDE.md` nomme exactement (« un `mockRejectedValue` sur une méthode
que la route n'appelle plus passe au vert par le chemin nominal en croyant tenir
le chemin d'erreur »). `spend` doit donc DÉRIVER du pilotage que la suite écrit
déjà, pour qu'il n'y ait qu'une source de verdict par suite. Un handler qui
change de méthode oblige à **repointer** les témoins de l'ancienne, jamais à les
satisfaire autrement.

**2. La réparation se place à la RACINE, sinon elle se repose.** Prolonger les
dix doubles à la main aurait laissé dix énumérations de méthodes, donc le même
défaut à la onzième méthode du limiteur. `limiterModuleDouble`
(`src/__tests__/helpers/socket-rate-limiter-double.ts`) rend le module ENTIER
depuis le `requireActual` du site : les dix suites ne nomment plus aucune
méthode. *Une règle retapée à chaque suite est une règle qu'une suite finira par
ne pas avoir.*

Et un rappel de #4531 par le mauvais bout : **ces réparations de HARNAIS ont
fait franchir le budget de taille à trois suites** (999 → 1004, 1482 → 1484,
1015 → 1024), là où le cycle 237 s'était fait prendre par des témoins NEUFS. La
règle « on extrait d'abord, on ajoute ensuite » ne distingue pas un ajout de
valeur d'un ajout de plomberie — et c'est la forme à la racine qui a payé la
dette, les dix fabriques devenant plus COURTES qu'avant le lot.
