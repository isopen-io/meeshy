# Cycle 302 — un budget DÉCLARÉ égal au global n'a rien choisi (#23960)

**Date** : 2026-12-14 · **Branche** : `claude/exciting-planck-p5v958` ·
**`dev` contenue** : `b076714db` · **Issue** : #23960 · **PR** : #23961

## Pourquoi ce lot, et pas un lot de messagerie

`node scripts/ci/dev-verte.mjs` au démarrage : **`dev` ROUGE** — verdict
`failure` du 2026-12-14T13:24:30Z, sha `ef3a4a1e`, run 49296560108, jobs
« Gardes du dépôt », « Tests · shared » et « Verdict CI ». Un rouge vivant
bloque tout lot. Deux causes, et une seule restait à corriger :

| job rouge | cause | état au démarrage |
|---|---|---|
| **Gardes du dépôt** | 18 désalignements `pnpm-lock.yaml` ↔ manifestes | **déjà corrigé** sur la tête par la fusion de #23952 — `scripts/check-lockfile-alignment.mjs` vert en local sur `b076714db` |
| **Tests · shared** | `TestTimeoutError: Test timed out in 30000ms` | **vivant** |

Le verdict portait sur `ef3a4a1e`, à **trois commits** de la tête — et les deux
runs suivants ont été **évincés** par la cadence de fusion (`cancelled`), donc
aucun verdict n'a jugé la tête. C'est exactement ce que `dev-verte.mjs` existe
pour dire (#21661), et c'est pourquoi la première cause n'était plus qu'un
fantôme au moment de la lecture.

## Le défaut, et l'erreur de diagnostic que j'ai commise en premier

```
FAIL __tests__/sticker-text-layout.vectors.test.ts
  > la loi, qui mesure chaque mot une fois, rend exactement sa définition (#23144)
  > sur six cents textes et zones tirés au sort, et sur les zones forgées hors du contrat
```

En lisant l'oracle du témoin, un coupable **saute aux yeux** : il cherche le plus
long début qui tienne par un `.map()` ÉAGER suivi d'un `.find()`, là où le code
de production boucle et sort au premier. 59 appels de `fit()` au lieu d'un, sur
un texte de 60 grappes.

J'ai attribué les 11,6 s à cette gourmandise. Corrigé, mesuré :

| | passe 1 | passe 2 |
|---|---|---|
| avant (`.map().find()`) | 12 326 ms | 12 335 ms |
| après (`reduce` + `??`) | 10 789 ms | 10 407 ms |

**14 %.** Très loin du compte.

> **La paresse ne paie que si la réponse arrive TÔT.** La recherche descend du
> début le plus LONG au plus COURT, et un texte qui ne tient pas ne tient, par
> construction, qu'à un début **COURT** : la réponse est au BOUT de la séquence.
> Le coût d'une recherche est fixé par l'ENDROIT où se trouve sa réponse, pas
> par le fait qu'elle s'arrête en la trouvant.

Et l'erreur de méthode, qui est la vraie leçon du cycle : **une inefficacité
qu'on sait NOMMER n'est pas une preuve qu'elle est LE coût.** `.map().find()` a
un nom, un remède connu et l'air d'une cause — c'est ce qui le rend attrayant.
La mesure de la répartition, faite seulement **après**, a tranché en une minute :

| appel | 1 004 cas (575 tronquent) |
|---|---|
| oracle `definition.layout` | **10 475 ms** |
| oracle `definition.fit` | 726 ms |
| `layoutStickerText` + `fitStickerText` | **257 ms** |

## Le second piège, derrière le premier

Ce tableau dit aussi que **le témoin ne mesurait pas la lenteur d'une feature :
il payait sa propre RÉFÉRENCE** — 0,26 s de production contre 10,5 s d'oracle,
un facteur 40. Lire le rouge comme « la mise en page des stickers est lente »
envoyait optimiser le code déjà quarante fois plus rapide que son juge.

Le dépôt traite une lenteur comme un BUG (§ *Performance* des treize
dimensions), ce qui est juste ; encore faut-il savoir **de qui** est la lenteur.
Un oracle naïf l'est EXPRÈS — c'est sa naïveté qui le rend digne de foi,
puisque c'est lui qui dit ce que la production doit rendre. L'optimiser est le
mauvais axe. Ce qui était faux, c'était son **plafond**.

| mesure du facteur de la CI | valeur |
|---|---|
| témoin, au repos en conteneur | 10,5 s |
| témoin, sous `--coverage` seul | **16,6 s** (× 1,53) |
| fichier entier, en CI sous `test:coverage` | 86 s |
| fichier entier, en conteneur | 22,9 s |
| **facteur total** (couverture + contention) | **× 3,8** ⇒ ≈ 40 s attendues |

Un plafond de 30 s n'avait donc **aucune marge**. Porté à 120 s, avec la mesure
écrite dans son doc-comment plutôt qu'un chiffre rond.

**Aucune propriété n'est relâchée**, et c'est ce qui distingue ce lot de
#23923 : là-bas le plafond de 30 ms ÉTAIT la propriété gardée (un rendu reste
sous 30 ms), donc l'élargir aurait retiré le témoin. Ici le plafond est un **mur
d'horloge** sur un témoin de conformité — la loi gardée reste « le code de
production rend exactement ce que la définition dit ». *Avant de refuser
d'élargir un plafond, demander s'il est la PROPRIÉTÉ ou seulement la PATIENCE.*

## Ce que la lecture a ajouté à l'issue — la continuité avec le cycle 275

Le même défaut, **deux fois en deux jours**, par les deux bouts :

| date | lot | budget qui a lâché | comment il avait été posé |
|---|---|---|---|
| 2026-12-12 | #23616 (cycle 275) | 5 000 ms | **HÉRITÉ** du défaut de vitest |
| 2026-12-14 | #23960 (ce cycle) | 30 000 ms | **DÉCLARÉ**, à l'identique du global |

#23616 a fermé le premier bout en exigeant que chaque PROJET **choisisse** le
budget de ses témoins, tenu par `__tests__/ci/witness-budget-chosen-gate.test.ts`.
Son titre dit la règle : *un budget se CHOISIT, il ne s'hérite jamais.* Le
cliquet ne pouvait pas voir le second bout, et la chronologie dit pourquoi :

- le global `testTimeout: 30_000` entre dans `dev` le **2026-12-12 à 22:09**
  (`efc3feffb`, #23616) ;
- le `}, 30_000)` du témoin tombé entre le **2026-12-12 à 23:22**
  (`3d6ee0c3a`, #23634) — **1 h 13 plus tard**.

> **Un budget DÉCLARÉ égal au budget global n'est pas un budget choisi : c'est
> l'héritage réécrit à la main.** Et il échappe aux DEUX mesures — au cliquet,
> parce qu'il est déclaré ; au dimensionnement du global, parce que les témoins
> déclarés en sont exclus par construction (#23616 avait dimensionné 30 s contre
> le témoin NON déclaré le plus lent, 1 391 ms, ce qui était juste).

Relevé : **cinq témoins de `shared` déclarent exactement le global**, et leur
part mesurée sous la suite entière va de **0 %** à **36 %** :

| témoin | durée en suite | part du budget |
|---|---|---|
| `sticker-text-layout` « sur six cents textes et zones » | **10 939 ms** | **36 %** ⇒ TOMBÉ |
| `sticker-text-layout` « cinq fois plus vite que sa définition » | 1 599 ms | 5 % |
| `sticker-ref.vectors` « sur tout l'Unicode » | 634 ms | 2 % |
| `sticker-text-layout` « quatre-vingt-trois tailles » | 91 ms | 0,3 % |
| `e2ee-content` « le clair se lit aussi bien en octets » | **0 ms** | **0 %** |

La dernière ligne dit le fond mieux que la première : **un plafond de 30 s sur
un témoin qui coûte 0 ms.** La déclaration ne porte aucune information — ni un
choix, ni un signalement de coût ; elle rend seulement le témoin invisible au
dimensionnement du global. Et `sticker-ref.vectors` est **le témoin même que
#23616 a réparé** : son `}, 30_000)` est le « quatorzième site » de #23416, donc
le remède de site a recopié le global lui aussi.

C'est #23964, ouverte plutôt que corrigée ici : un cliquet qui mesure la **PART**
du budget consommée ne se dérive pas du texte des sources (une durée ne s'y lit
pas) — il se dérive du rapport que la suite produit déjà, et son seuil se choisit
sur la distribution mesurée. Un autre lot.

## Ce que je n'ai PAS corrigé, et pourquoi

Le relevé des témoins lents de `shared` en a montré un troisième, **mesuré mais
non retenu** : `sticker-packs-registry.test.ts:86` prend **12,8 s** sous la
contention de la suite entière pour le plafond global de 30 s, alors qu'il ne
coûte que **1,5 s** lancé à part — un écart de contention de **× 8,7**, et une
marge (2,35×) plus étroite encore que celle qui vient de tomber (2,59×).

Mais **il est PASSÉ en CI**. Ce n'est donc pas un défaut constaté, et son profil
n'est pas celui d'ici : il lit et hache les actifs du magasin, donc il est lié
aux **E/S**, pas au CPU — l'instrumentation de couverture ne le multiplie pas
(mesuré : 1 465 ms avec `--coverage` à part). Élargir son plafond au jugé aurait
été poser le chiffre que ce lot reproche. C'est #23962.

## Preuve

| gate | résultat |
|---|---|
| suite `packages/shared` ENTIÈRE | **554/554 fichiers, 13 946/13 946 témoins verts**, 86,6 s |
| `node scripts/ci/gates-transverses.mjs shared` | **vert** — 45 cliquets, 840 témoins, 23,6 s |
| `node scripts/check-lockfile-alignment.mjs` | **vert** (la 1re cause du rouge de `dev`) |
| `tsc --noEmit` sur le fichier touché | vert |
| `node scripts/ci/lot-libre.mjs 23960` | LIBRE avant la première ligne |

Les 175 témoins du fichier restent verts, **vecteurs compris** — c'est ce qui
atteste que la recherche paresseuse rend la même valeur que l'éagère (un `.find`
sur un tableau évalué en entier retient le même premier non-`null`).

Les deux témoins de PERFORMANCE du même fichier comparent la production à
`definition.**fit**`, que ce lot ne touche pas (seule la troncature de
`definition.layout` change) : le rapport « au moins cinq fois plus vite » n'est
pas affecté, et la suite verte le confirme.

## Note de CI

La CI des PR est **GELÉE** au niveau du dépôt (`vars.PR_CI_GEL`, lu dans le `if`
du job `changes` de `ci.yml`) : tous les jobs d'une PR rendent `skipped`, ce que
les PR #23949 et #23956 montrent aussi. Le verdict de ce lot a donc été obtenu
par `workflow_dispatch` sur la branche.

## Dimensions (treize)

| dimension | état |
|---|---|
| **Maintenabilité** | mûre — le budget porte sa mesure et sa provenance, et l'oracle emploie l'idiome de recherche paresseuse que `fit()` utilise déjà douze lignes plus haut |
| **Performance** | mûre côté témoin (12,33 s → 10,5 s) ; **sans objet** côté produit — aucune ligne de production touchée, 257 ms / 1 004 cas mesuré inchangé |
| **Complétude** | **partielle** — #23962 (marge étroite mesurée, non constatée) et #23964 (la PART du budget, classe entière) ouvertes |
| les dix autres | sans objet — un fichier de test, aucune route, aucune donnée, aucune surface |
