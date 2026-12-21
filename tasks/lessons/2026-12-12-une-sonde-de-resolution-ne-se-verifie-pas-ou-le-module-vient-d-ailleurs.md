## Une sonde dont l'objet est la résolution d'un module ne se vérifie pas là où le module vient d'ailleurs (2026-12-12, #23498, #23515)

*2026-12-12, cycle 257 ter — quatre tranches de gardes de `dev` rouges, par une sonde que
j'avais vérifiée verte.*

### Ce qui s'est passé

Le site unique Playwright (#23498) a un troisième étage dont la raison d'être est bonne :
**un téléchargement qui rend 0 ne prouve pas qu'un navigateur DÉMARRE.** Il sondait le
démarrage par `require('playwright')`.

Je l'ai joué en local, il a rendu `navigateur joignable : chromium 158.0.8127.88`, et je
l'ai fusionné. Le verdict suivant de `dev` a rendu **les quatre tranches de gardes
navigateur ROUGES**, alors que les étages 1 et 2 avaient réussi et que le journal du job
disait « Chrome Headless Shell 159.0.8154.6 (playwright chromium-headless-shell v1255)
downloaded ». La cause :

```
Error: Cannot find module 'playwright'
```

Sous le layout **isolé** de bun, `playwright` est une dépendance **transitive**
d'`@playwright/test` : elle n'est pas résoluble depuis la racine du dépôt.

### Les deux défauts, et le second est le pire

1. La sonde traitait l'absence du **module** comme un navigateur cassé.
2. Son message accusait « une dépendance système manque » — **un diagnostic faux sur un
   navigateur parfaitement installé.**

> C'est exactement le défaut que cet étage existe pour fermer, commis par l'étage
> lui-même : **rendre un verdict sur ce qu'on n'a pas mesuré.** Une sonde qui ne trouve
> pas son module n'a rien appris du navigateur. Elle le DIT et se saute.

### La règle

> **Une sonde dont l'OBJET est la résolution d'un module ne se vérifie pas dans un
> environnement qui fournit ce module par un autre chemin.**

Le conteneur de session a un Playwright **préinstallé globalement** — son environnement
l'annonce en toutes lettres, « `require('playwright')` works from any directory ». Mon vert
local n'était donc pas une preuve FAIBLE : c'était **une mesure portant sur autre chose
que ce qu'elle prétendait mesurer**. Elle aurait été verte même si le dépôt n'avait
contenu aucun Playwright.

Le discriminant, à poser avant de se fier à un vert : **par quel chemin l'objet de ma
sonde arrive-t-il ici, et est-ce le même qu'en CI ?** Si la réponse est « il est fourni par
l'environnement », la sonde ne mesure pas le dépôt.

### Le correctif, et sa forme à trois issues

Deux noms essayés — `playwright` (le job à version épinglée l'installe directement) puis
`@playwright/test` (dépendance DIRECTE de la racine, qui réexporte `chromium`) — et
**trois** issues là où il n'y en avait que deux :

| issue | effet | pourquoi |
|---|---|---|
| joignable | la version est dite | la sonde a mesuré |
| **INDISPONIBLE** | `::warning::`, l'étape **continue** | la sonde n'a rien appris ; le binaire est installé (étage 2 vert) |
| échec de DÉMARRAGE | `::error::`, sortie 1 | le seul cas où le navigateur a refusé |

C'est la distinction qui manquait, et elle est la même que celle de #21126 par un autre
bord : **« je n'ai pas pu mesurer » n'est ni un succès ni un échec.**

### La méthode de vérification quand le verdict de CI n'arrive pas

`dev` n'a rendu aucun verdict après le correctif (trois runs annulés de suite, #23473). La
vérification a donc été **fabriquée en reproduisant la résolution de la CI** :

```bash
mkdir -p sonde/node_modules/@playwright
ln -s "$(node -e "console.log(require('path').dirname(require.resolve('@playwright/test/package.json')))")" \
  sonde/node_modules/@playwright/test
cd sonde && env -u NODE_PATH node -e "…"   # `playwright` ABSENT, `@playwright/test` présent
```

| sonde | résultat dans cet environnement |
|---|---|
| l'ANCIENNE | `Cannot find module 'playwright'` — **le défaut reproduit** |
| la NOUVELLE | **résout `@playwright/test`, obtient `chromium`, et TENTE le lancement** |

**Et il faut dire ce que cela ne prouve pas.** Cela prouve que la RÉSOLUTION de repli
fonctionne là où l'ancienne échouait — le seul défaut constaté. Cela ne prouve pas que le
LANCEMENT réussit en CI, ce qu'aucun environnement local ne peut prouver. Un
`env -u NODE_PATH` dans un répertoire temporaire est une bonne reproduction d'une
résolution, pas d'un runner.

### Les signes

- Une sonde dont l'objet est la DISPONIBILITÉ de quelque chose, jouée dans un
  environnement qui la garantit par un autre chemin (binaire préinstallé, module global,
  service déjà lancé).
- Un message d'erreur qui NOMME une cause que la sonde n'a pas constatée.
- Une sonde à deux issues là où il en existe trois, la troisième étant « je n'ai pas pu ».
