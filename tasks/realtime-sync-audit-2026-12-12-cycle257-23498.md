# Cycle 257 — un garde qui ne peut pas mesurer ne doit pas rendre un verdict de garde (#23498)

**Date** : 2026-12-12 · **Branche** : `claude/apt-403-gardes-navigateur-23498` ·
**Issue** : #23498 · **Milestone** : « La CI de dev rend son verdict sans jamais caler
sur un miroir » ·
**Instruit par** : le cycle 256, qui a trouvé ce défaut **sans le chercher** — en allant
lire pourquoi `dev` n'avait pas de verdict frais à opposer à son propre lot

## Comment ce cycle a choisi son lot

Il ne l'a pas choisi : le cycle 256 l'a heurté. Cherchant un verdict de CI à opposer à sa
propre mesure, il a trouvé le premier verdict COMPLET rendu sur `dev` depuis 90 minutes
(run 48937323880, sha `e616a94b`) — **rouge, pour une cause extérieure au dépôt**.

> **Aller chercher le verdict qu'on espérait favorable est la façon la moins coûteuse de
> trouver ce que personne ne regarde.** Ce lot n'existe pas parce qu'un audit l'a visé ;
> il existe parce qu'une vérification de routine a été faite au lieu d'être supposée.

## Le défaut

```
- name: Install Playwright browsers
  run: npx playwright install --with-deps chromium
```

`--with-deps` lance `apt-get update` **avant** de télécharger le navigateur. Un 403 de
`packages.microsoft.com` — un dépôt tiers de l'image du runner GitHub, dont aucune garde
n'installe rien — fait sortir apt non nul, et **Chromium n'arrive jamais**.

| le job `Web · gardes navigateur (Playwright) · tranche 2` | compte |
|---|---|
| gardes déclarées pour la tranche 2 | **16** |
| gardes ROUGES, toutes sur « Executable doesn't exist at …/chromium_headless_shell-1255 » | **16** |
| gardes ayant réellement MESURÉ un invariant | **0** |

> **Correction d'une mesure de ce cycle.** La première rédaction de #23498 comptait
> « 75 gardes, 16 rouges, 59 sautées, 0 mesurée ». Les 59 sautées appartiennent aux AUTRES
> tranches (`matrix.tranche == N`) : c'est le filtrage normal de la matrice, pas un
> symptôme. Vérifié — `ci.yml` déclare exactement 16 gardes en tranche 2, et les 16 ont
> rougi. L'issue a été corrigée avec la raison de la correction. Le chiffre faux faisait
> croire à une famille entière morte.

## L'hypothèse fausse, testée avant d'être abandonnée

La première explication était une **version de Playwright désaccordée** : la trace réclame
`chromium_headless_shell-1255`, et le workflow installe par `npx`, qui n'est épinglé par
rien. Mesuré, dans cet ordre :

| ce qui a été vérifié | résultat |
|---|---|
| `@playwright/test` dans le `package.json` racine | **épinglé** à `1.65.1` (#19480) |
| `node_modules/.bin/playwright` | lien vers le paquet LOCAL, donc `npx` ne va pas chercher au loin |
| `npx playwright --version` | **1.65.1** |
| `playwright-core@1.65.1/browsers.json` | attend `chromium` et `chromium-headless-shell` **révision 1255** |

**Rien n'est désaccordé.** La révision réclamée est exactement celle que la version
épinglée attend ; c'est l'étape apt qui tombe, et le navigateur n'est jamais téléchargé.

## La forme était DÉJÀ tranchée — ce lot n'invente rien

#23474 a fermé cette classe pour la passerelle dix heures plus tôt, et la phrase de
`scripts/ci/apt-install.sh` est celle à reprendre : **« le rafraîchissement des listes
cesse d'être un verdict ».** Ce lot fait entrer Playwright dans cette forme.

`scripts/ci/playwright-install.sh`, site unique, trois étages :

| étage | ce qu'il fait | qui tranche |
|---|---|---|
| 1 | `playwright install-deps` — les dépendances système | **personne.** C'est le seul étage qui touche apt : un refus de tiers est DIT (`::warning::`), jamais propagé |
| 2 | `playwright install` — le binaire | lui-même : aucun apt sur ce chemin, le téléchargement vient de chez Playwright |
| 3 | le **LANCEMENT** du navigateur | **le verdict** |

L'étage 3 est l'ajout qui n'était pas dans le jumeau de la passerelle, et il a sa raison :
**un téléchargement qui rend 0 ne prouve pas qu'un navigateur DÉMARRE.** Sans lui, une
dépendance système réellement absente laisserait l'étape verte et ferait rougir les gardes
une par une — le symptôme exact qu'on vient de fermer, déplacé d'un cran.

Le script **ne nomme aucun dépôt fautif**, pour la raison qu'#23474 écrit : une
énumération de tiers porte la seconde affirmation que personne ne vérifie (leçon 261). On
ne liste pas les tiers ; on cesse de leur laisser le verdict.

## L'autre moitié : les gardes SAUTENT au lieu de mentir

Les **75** gardes du job `web-navigateur` exigent désormais
`steps.navigateurs.outcome == 'success'`.

> **Un garde qui ne peut pas mesurer ne doit pas rendre un verdict de garde.** En
> rougissant sans navigateur, les 16 gardes se présentaient comme seize invariants cassés.
> C'est la forme INVERSE de la leçon #21126 (« une suite sautée est VERTE ») : là-bas le
> silence prenait la couleur d'un succès, ici celle d'un échec de produit. Dans les deux
> cas, **ce que le verdict DIT n'est pas ce qui a été mesuré** — et c'est cela, et non la
> couleur, qui est le défaut.

Le `!cancelled()` du job existe pour qu'un rouge n'en cache pas neuf (#6137) ; la
précondition le préserve et ajoute « mais pas sans navigateur ».

## Pourquoi le cliquet d'#23474 n'a pas vu venir celui-ci

Son cliquet cherche `/apt-get[^#\n]*\b(install|update)\b/` dans les workflows. **La ligne
fautive ne contient pas la chaîne `apt-get`** : `--with-deps` lance apt à l'intérieur de
la CLI Playwright.

C'est la leçon du cycle 256 — *un garde de FORME ne garde que les formes qu'il connaît* —
rencontrée **par l'autre bout** : au cycle 256 le garde refusait du code JUSTE (et montrait
ainsi son trou) ; ici il laissait passer du code FAUTIF, donc il ne montrait rien. Même
cause, et le second sens est le pire, parce qu'un garde silencieux a l'air d'un garde
satisfait. Leçon :
`tasks/lessons/2026-12-12-un-site-unique-ne-ferme-que-les-orthographes-que-son-cliquet-connait.md`.

Le cliquet neuf juge donc la PROPRIÉTÉ — « cette étape laisse-t-elle apt décider du
verdict ? » — nomme les deux formes déguisées connues de la CLI Playwright
(`install --with-deps`, `install-deps`), et **dit que cette liste se remesure** à chaque
montée de Playwright.

## La fréquence, mesurée et non supposée

#23498 interdisait de conclure sur deux runs. Mesuré sur les runs `CI`/`push` de `dev`
que l'API rend :

| mesure | compte |
|---|---|
| runs rendus par l'API | 43 |
| dont **annulés** (éviction par la cadence de fusion, #23473) | **26** |
| runs ayant rendu un VERDICT | **17** |
| runs où une tranche de gardes navigateur est rouge | 4 |
| **dont l'étape d'installation est la cause** | **1** |

Soit **1 sur 17** sur cette fenêtre. Les 3 autres ont une installation saine : ce sont de
vrais rouges de garde, famille d'#23491. **Une panne rare dont chaque occurrence coûte
seize verdicts faux n'est pas une panne mineure** — mais le dire à 1/17 et non « ça tombe
tout le temps » est ce qui permettra de mesurer si le correctif a servi.

## Preuve

| mesure | résultat |
|---|---|
| `node --test scripts/__tests__/playwright-install.test.mjs` | **4 invariants, 0 rouge** |
| sabotage : une étape revient à `--with-deps` | **rouge**, « apt déguisé dans un workflow », ligne nommée |
| sabotage : une garde perd sa précondition | **rouge**, la garde nommée (`ci.yml:905 Gate cache institutionnel`) |
| sabotage : l'étage des dépendances devient bloquant (`::error::`) | **rouge**, « seul le premier est advisory » |
| le site unique joué POUR DE VRAI en local, étage 1 | passe (toutes dépendances présentes) |
| étage 2, téléchargement refusé par le proxy du conteneur | **rend bien le verdict** — `::error::playwright install a échoué`, sortie 1 |
| étage 3, sur le Chromium préinstallé | **démarre** — `navigateur joignable : chromium 158.0.8127.88` |
| `scripts/__tests__/apt-install.test.mjs` (le jumeau d'#23474) | 7 pass |
| `check-ci-build-order.mjs`, `check-ci-summary-coverage.mjs` | verts |
| les 75 gardes du job, relues par le YAML chargé | **75 avec précondition, 0 sans** |

Le témoin des trois étages a **rougi à sa première écriture**, et pour une raison qui
valait d'être gardée : il cherchait `playwright install-deps` dans le texte ENTIER du
script, donc il trouvait l'étage 1 **dans son propre doc-comment**, qui nomme les trois
étages avant de les écrire. Il lit désormais le CODE, pas la prose — le commentaire le dit.

## Cycle 257 bis — trois défauts de ce lot, trouvés APRÈS sa fusion

En vérifiant les **deux sites d'appel que ce lot avait réécrits sans les lire**, trois
défauts, tous à moi, corrigés par PR #23500 (`a5368e2f`) :

| # | défaut | ce qu'il aurait coûté |
|---|---|---|
| 1 | chemin RELATIF, alors que `glory-frames` pose `defaults.run.working-directory: docs/product/cadres-de-gloire/generateur` | l'étape meurt sur « No such file or directory » |
| 2 | `./node_modules/.bin/playwright` (1.56.1, épinglé) remplacé par `npx` | ce job compare des PIXELS, et sa référence vient du Chromium 141.0.7390.37 de cette version — son commentaire le disait |
| 3 | `run: "$CHEMIN" argument`, qui n'est **pas du YAML valide** | **aucun job du fichier ne tourne** |

**Le (3) est celui qui enseigne.** Les cinq témoins du cliquet sont restés VERTS : ils
comparent des chaînes dans le workflow, et les chaînes étaient justes.

> **Un témoin qui lit un fichier de configuration par recherche de texte atteste de son
> CONTENU sans rien dire de sa VALIDITÉ.** Et le pire n'est pas que la CI aurait rougi :
> **elle n'aurait pas tourné.** Un garde dont le mode de défaillance supprime le mécanisme
> qui l'exécute ne peut pas se signaler lui-même — le remède est de charger le fichier
> avec son vrai parseur, pas de mieux chercher dans son texte.

Correctif : les trois sites en `"$GITHUB_WORKSPACE/…"` et en scalaire de BLOC, le site
unique honore `PLAYWRIGHT_CLI` (que `glory-frames` nomme), et **deux invariants neufs** —
chaque appel est absolu, chaque workflow du dépôt se PARSE. Six invariants, et le sabotage
de la forme YAML exacte que j'avais commise rougit.

La règle de geste : **un lot qui route N sites d'appel vers un site unique doit LIRE les N
sites, pas celui qui a motivé le lot.** Leçon :
`tasks/lessons/2026-12-12-un-temoin-de-texte-sur-un-fichier-de-configuration-atteste-du-contenu-pas-de-la-validite.md`.

## Cycle 257 ter — la sonde de l'étage 3 a cassé les QUATRE tranches, et comment elle a été vérifiée ensuite

Le verdict de `dev` sur `ed1eaa5d` (run 48942904663) rend les **quatre** tranches de gardes
navigateur ROUGES, alors qu'elles étaient vertes sur la base `6e76a975`. C'était mon étage 3.

**Les étages 1 et 2 avaient RÉUSSI** — le journal du job dit « Chrome Headless Shell
159.0.8154.6 (playwright chromium-headless-shell v1255) downloaded ». Puis :

```
Error: Cannot find module 'playwright'
```

Sous le layout **isolé** de bun, `playwright` est une dépendance **transitive**
d'`@playwright/test` : elle n'est pas résoluble depuis la racine du dépôt. L'étage 3
traitait l'absence du MODULE comme un navigateur cassé, et son message accusait « une
dépendance système manque » — un diagnostic faux sur un navigateur parfaitement installé.

> **C'est exactement le défaut que l'étage 3 existe pour fermer, commis par l'étage
> lui-même : rendre un verdict sur ce qu'on n'a pas mesuré.** Une sonde qui ne trouve pas
> son module n'a rien appris du navigateur ; elle le DIT et se saute.

### Pourquoi la vérification locale initiale était creuse

Le conteneur de session a un Playwright **préinstallé globalement** — son environnement
l'annonce, « require('playwright') works from any directory ». La sonde locale mesurait
donc ce Playwright-là, jamais celui du dépôt : **verte pour une raison qui n'existe pas en
CI.**

> **Une sonde dont l'OBJET est la résolution d'un module ne se vérifie pas dans un
> environnement qui fournit ce module par un autre chemin.** Le vert local n'était pas une
> preuve faible — c'était une mesure portant sur autre chose que ce qu'elle prétendait
> mesurer.

### La méthode qui a servi ensuite, et qui vaut d'être reprise

Puisque `dev` ne rendait plus de verdict (trois runs annulés après le correctif), la
vérification a été **fabriquée localement en reproduisant la résolution de la CI** :

```bash
mkdir -p sonde/node_modules/@playwright
ln -s "$(node -e "console.log(require('path').dirname(require.resolve('@playwright/test/package.json')))")"   sonde/node_modules/@playwright/test
cd sonde && env -u NODE_PATH node -e "…"   # `playwright` absent, `@playwright/test` présent
```

| sonde, dans cet environnement | résultat |
|---|---|
| l'ANCIENNE (celle qui a cassé `dev`) | `Cannot find module 'playwright'` — **le défaut reproduit** |
| la NOUVELLE, texte identique à celui du script | **résout `@playwright/test`, obtient `chromium`, et TENTE le lancement** |

La nouvelle rend ici `ECHEC … Executable doesn't exist at /opt/pw-browsers/…`, ce qui est
JUSTE dans ce bac à sable : il n'y a pas de navigateur à la révision attendue. En CI,
l'étage 2 vient de télécharger la révision **1255** et `@playwright/test@1.65.1` attend
exactement **1255** (lu dans son `browsers.json`).

**Ce que cette mesure prouve, et ce qu'elle ne prouve pas** : elle prouve que la
RÉSOLUTION de repli fonctionne là où l'ancienne échouait — le seul défaut constaté. Elle
ne prouve pas que le LANCEMENT réussit en CI, ce qu'aucun environnement local ne peut
prouver. Le dire est le minimum : un `env -u NODE_PATH` dans un répertoire temporaire est
une bonne reproduction d'une résolution, pas d'un runner.

**Et l'étage 3 est désormais une voie d'échec de plus pour ce job.** C'est assumé : son
unique échec était un défaut d'implémentation, maintenant reproduit et fermé par un
invariant (le sabotage qui refait de l'indisponibilité une erreur rougit). Changer la
CONCEPTION à cause d'un défaut d'implémentation serait la mauvaise leçon.

Correctif : `b1382120` (PR #23515).

## Ce que ce lot ne ferme pas

- **#23491** — les 3 rouges de garde à installation saine. Famille distincte, issue
  ouverte, et son interdit tient : ne pas corriger sur une base de 1 sur 2.
- **#23473** — les 26 runs annulés sur 43 (60 % de cette fenêtre) ne sont pas touchés par
  ce lot. La CI de PR reste gelée : les **18** check runs de la PR de ce cycle seront
  `skipped`, comme ceux du cycle 256.
