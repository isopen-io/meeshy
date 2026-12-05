# Cycle 232 — `dev` ne rendait plus de verdict, et c'est le critère de fusion de cette routine (#21661)

**Date** : 2026-12-05 · **Branche** : `claude/exciting-planck-jojlr5`

## Pourquoi ce cycle n'a pas cherché un défaut de messagerie

Le relevé d'ouverture a commencé par la question que le cycle 230 avait déjà
posée — **`dev` est-elle verte ?** — parce que la PHASE 15 de cette routine en
dépend. La réponse a été pire qu'au cycle précédent :

| fenêtre | mesure |
|---|---|
| 50 derniers runs de POUSSÉE sur `dev`, 7 h 25 (2026-12-04 19:23 → 2026-12-05 02:48) | 43 `cancelled` · 5 `failure` · 1 `in_progress` · 1 `pending` · **0 `success`** |
| dernier run vert de poussée sur `dev` | 2026-12-04 13:21 UTC — **13 h 30** plus tôt |

Le cycle 229 avait laissé #21463 ouverte faute de verdict ; le cycle 231 a dû
écrire dans son corps de PR « ce que ce lot NE corrige PAS, et qui est mesuré »
à propos d'un rouge de `dev` qu'il ne pouvait pas attribuer. **Deux cycles de
suite, l'absence de verdict a coûté plus que le lot lui-même.** C'est donc le
lot de celui-ci.

## Ce que le réglage de 2026-09-01 tenait, et ce qu'il ne pouvait pas tenir

`cancel-in-progress` est FAUX sur `dev` depuis #4395, et cette décision est
juste : le run EN COURS va au bout, donc la branche obtient un verdict. Ce que
le réglage ne garantit pas, c'est qu'un run **démarre**. La file d'un groupe de
concurrence ne garde qu'UN run en attente ; chaque fusion évince celui qui
patientait. Les 43 annulés n'ont aucun job : ils ont été écartés avant de
commencer.

> **Une file d'attente et une famine se ressemblent dans les chiffres et ne se
> réparent pas pareil.** L'en-tête de `ci.yml` porte, depuis le 2026-09-01, la
> mesure qui distingue les deux (`run_started_at - created_at` qui GRANDIT) et
> la conclusion « ne pas lire une file d'attente comme une panne ». Elle était
> vraie, et elle est restée vraie : ce n'est pas la file qui a changé, c'est la
> CADENCE de fusion. Un réglage juste à une cadence donnée cesse de l'être quand
> la cadence double, sans qu'une seule ligne du dépôt ne bouge — et rien dans le
> réglage ne dit de quelle cadence il dépend.

## Le lot

1. **`schedule: - cron: '15 */2 * * *'` dans `ci.yml`.** Un événement
   `schedule` tourne sur la branche par DÉFAUT du dépôt — et elle est `dev`.
   Le cron est donc littéralement « teste `dev` telle qu'elle est maintenant »,
   sans aucune mécanique de déclenchement à écrire.
2. **Un groupe de concurrence à part pour l'événement planifié.** Sans cela il
   serait évincé par la fusion suivante comme les 43 autres, et le lot n'aurait
   rien changé en ayant l'air de tout changer.
3. **`scripts/ci/dev-verte.mjs`**, la jumelle de `pr-verte.mjs` du côté de la
   branche d'intégration. Deux règles y sont portantes :
   - **une ANNULATION n'est pas un verdict rouge, c'est l'absence de verdict** —
     la leçon d'#18045 (`skipped` ne vaut pas vert) montée du check au run ;
   - **un verdict porte sur un SHA, pas sur une branche** : la sortie dit
     toujours de combien de commits la branche a avancé depuis, parce qu'un vert
     à neuf commits de la tête ne dit rien des neuf.
4. **`scripts/ci/check-verdict-planifie.mjs`**, qui garde les trois propriétés
   dont le verdict dépend (cron au moins horaire, groupe à part, jamais
   annulable) et relit la décision de #4395 que ce lot ne doit pas défaire.
5. La décision, son coût et le levier à tirer si la contention devient visible :
   `infrastructure/verdict-planifie-de-dev.md`.

### Pourquoi deux heures, et pas l'heure que l'issue demandait

Le critère de fin d'#21661 demande « au moins un verdict complet par heure ».
La mesure dit que c'est **physiquement impossible** : la durée de mur des cinq
derniers runs de `dev` allés au bout est de 19, 58, 102, 121 et 149 minutes
(médiane ~102), l'essentiel n'étant pas du calcul mais de l'attente de runners.
Une période de cron plus courte que la durée de ce qu'elle lance s'évince
elle-même — c'est la famine qu'on répare, rejouée à l'intérieur du remède.

> **Un critère de fin est une affirmation, et il peut être faux.** Celui-ci a
> été écrit par un cycle qui avait mesuré la cadence de FUSION sans mesurer la
> durée d'un RUN. Le corriger en annonçant « une par heure » aurait rendu un
> verdict toutes les deux heures et demie sous une promesse horaire, ce qui est
> pire que la promesse honnête.

### Le réglage est auto-régulé, et c'est ce qui le rend sûr

La file ne gardant qu'un run en attente, au plus un verdict planifié tourne
pendant qu'un seul patiente — quelle que soit la durée réelle, et quelle que
soit la dérive future. Le mécanisme qui a produit la famine est exactement celui
qui borne le coût du remède.

## Ce que la garde a appris au lot, et qui a changé le diff

La première forme protégeait le verdict planifié par un
`github.event_name != 'schedule' &&` dans `cancel-in-progress`. La mutation qui
l'enlève **n'a pas rougi** : un `schedule` tournant sur la branche par défaut,
la clause de `ref` rendait déjà `false`. La clause avait l'air d'une garde et ne
gouvernait aucun résultat — elle est partie, et la propriété est désormais tenue
par un oracle qui l'évalue dans un contexte planifié.

Deux mutations se sont taises juste après pour la raison OPPOSÉE : leurs
`String.replace` cherchaient des motifs que je venais de changer, et un `replace`
dont le motif est absent rend le texte inchangé sans rien dire. Le self-test
refuse désormais toute mutation identique à la forme juste.

Détail : `tasks/lessons/2026-12-05-une-mutation-qui-ne-rougit-pas-dit-une-clause-morte-ou-un-temoin-vide.md`.

## Ce que l'outil a dit dès sa première exécution

```
dev : ROUGE — verdict failure du 2026-12-05T02:01:03Z (il y a 53 min), sha 457d4a59, événement push, run 47464944953.
la branche a avancé de 9 commits depuis ce verdict — il ne dit rien d'eux.
jobs rouges : Gardes du dépôt, Qualité TS (bun), Verdict CI.
2 runs évincés depuis ce verdict (#21661).
```

Et les deux rouges ne sont PAS dans le même état, ce qu'aucun run n'aurait dit :
le cliquet du catalogue TS est **déjà réparé sur la tête** (#21675, fusionné
après ce sha — vérifié en le rejouant : « 268, conforme à la référence »), le
poids de la première peinture est porté par une PR ouverte (#21663, #21666).
C'est précisément la lecture qu'un verdict périmé ne permet pas, et pour
laquelle les cycles 229 à 231 ont chacun payé.

**Un verdict plus fréquent ne répare rien.** Il rend visible ce qui est à
réparer, et attribuable à qui l'a introduit.

## Le second lot : deux témoins de la tranche 4 qui ne mesuraient pas ce qu'ils nomment (#21625, #21683)

Le premier lot rend le verdict de `dev` VISIBLE ; celui-ci répare deux des
raisons pour lesquelles il est rouge. Les deux vivent dans le même fichier,
`apps/web/scripts/lib/check-media-transport.mjs`, et aucun n'a été trouvé par
lecture : ils sont tombés d'un harnais local qui ne joue que T1→T6, construit
pour instruire #21625.

### #21625 — la chaîne décrite n'était pas celle qui se produit, et c'est PIRE

L'issue (écrite par le cycle 230) dit : « `menuGone()` passe pour la mauvaise
raison, Échap atteint la visionneuse, le rouge tombe deux assertions plus loin ».
Mesuré, en arrêtant **en capture** le second clic sur le disque « ⋯ » — une
réouverture qui ne prend pas, sans dépendre du temps :

```
EXCEPTION locator.focus: Timeout 30000ms exceeded
```

Le gate **n'atteint jamais `menuGone()`**. `.focus()` sur un `menuitemradio`
absent attend trente secondes, lève, et **emporte les deux assertions de T5 et
les cinq de T6**, qu'aucune ligne n'évalue plus. Le rouge nomme `locator.focus`.

> **Un témoin qui ne peut pas tomber ne se contente pas de se taire : il peut
> coûter trente secondes et faire taire ses voisins.** Le diagnostic du cycle 230
> était juste sur la propriété perdue (« il est parti » et « il n'est jamais
> venu » rendent la même réponse) et faux sur la trace — parce qu'il a raisonné
> sur le code sans exercer la mutation. La mutation, ici, ne coûtait qu'un
> écouteur de capture posé dans un `addInitScript`.

| | avant | après |
|---|---|---|
| mutation « la réouverture est arrêtée » | `locator.focus: Timeout 30000ms`, **0** assertion de T5 et T6 évaluée | **1 échec NOMMÉ**, et les **5** de T6 mesurent |
| nominal | ok | ok |

**Le point 2 de l'issue — pourquoi la réouverture ne prend pas sur un runner
chargé — n'est PAS reproduit, et c'est une mesure** : sept exécutions locales,
bridage CPU par `Emulation.setCPUThrottlingRate` à 1×, 6× et 20×, toutes vertes.
L'hypothèse « le défaut dépend du temps » n'est donc pas confirmée par la seule
variable que ce conteneur peut faire varier. L'issue reste ouverte, et ce que le
point 1 lui apporte est que **le prochain rouge nommera sa cause**.

### #21683 — un sous-pixel décidait d'un rouge qui parle d'accessibilité

Trouvé par accident : l'exécution qui portait la mutation a rendu un SECOND
échec, sur une assertion que je ne regardais pas.

```
b.height >= 44     ⇒  44.000030517578125  ok
                      43.999969482421875  ECHEC
```

Même arbre, même bouton (le cinquième de la colonne d'actions), deux exécutions.
`getBoundingClientRect` rend la boîte APRÈS placement : un bouton de 44 px posé à
une ordonnée fractionnaire se mesure à ±3·10⁻⁵ de 44 selon l'arrondi. Les cinq
autres assertions géométriques de la MÊME fonction portent déjà une tolérance de
0,5.

> Ce rouge-là est le pire genre : il **DÉCRIT une violation d'accessibilité**.
> Quelqu'un ira chercher une régression de design là où il n'y a qu'un arrondi.

**Et la règle existait, mesurée à la dernière décimale, avec son issue.**
`check-calls-effects.mjs:735` porte exactement ce constat depuis #18607 — mêmes
valeurs, `44.000030517578125` et `43.999969482421875` — et la forme du remède,
`TAP_FLOOR - 0.5`. Mesuré : **ce fichier l'applique à 4 de ses 10 sites**, et
`TAP_FLOOR = 44` est redéclaré dans au moins quatre fichiers.

> **La constante a voyagé, la tolérance non.** C'est la leçon du dépôt sur les
> règles qui ne se propagent pas depuis leur énoncé — ici un commentaire de douze
> lignes qui démontre le phénomène n'a pas protégé la ligne voisine du même
> fichier. Un relevé brut rend 83 comparaisons de ce genre dans 31 fichiers de
> `apps/web/scripts/` ; **combien portent une valeur non arrondie n'est pas
> mesuré**, et c'est la question d'#21683, pas une affirmation de ce journal.

### Ce que ce lot NE fait pas

Il ne touche pas `budgets.json` ni le poids de la première peinture : #21657 et
#21679 y travaillaient depuis des branches vivantes, et la doctrine de la branche
poussée tôt dit que celui qui n'a rien écrit cède. **#21679 a fusionné pendant ce
cycle** et la mesure sur l'arbre fusionné le confirme : **101,83 Ko avant le
premier pixel**, sous le plafond de 103 — le rouge que le premier lot venait de
rendre visible est parti de lui-même, réparé par quelqu'un d'autre.

## Suivis ouverts

- **Le verdict planifié comme base de comparaison des zones touchées.**
  `resolve-docker-detect-base.mjs` ne retient que les runs de POUSSÉE ; un vert
  planifié teste l'arbre entier et serait une base légitime, donc moins de zones
  rejouées à chaque poussée. L'ignorer est sûr (plus de zones tournent) : c'est
  un suivi, pas un défaut.
- **#21625 point 2** — pourquoi la réouverture du menu ne prend pas sur un
  runner chargé. Non reproduit sous bridage CPU (7 exécutions, jusqu'à 20×) ;
  deux pistes restent, toutes deux à mesurer SUR un runner (le binaire Chromium
  n'est pas le même qu'en local ; la fin de la vidéo de 7 s peut s'ordonner
  autrement). L'issue le garde.
- **#21683** — les 82 autres comparaisons de cible sans tolérance, et le plancher
  PARTAGÉ qui empêcherait le prochain gate de repartir de `>= 44` nu.
- **#21658, #21625, #21638** — les rouges de `dev` relevés par les cycles
  précédents, qu'un verdict régulier permet enfin de confirmer ou de clore.

## État à la fin du cycle, et ce qu'il reste à faire pour fusionner

**La PR #21681 reste OUVERTE, et le blocage n'est pas dans son diff.** Dispatch
[47473255316](https://github.com/isopen-io/meeshy/actions/runs/47473255316) sur
`fa451300` (une tête qui contient `3cbf71b1e`, la tête de `dev`) :

| | mesure |
|---|---|
| jobs verts | **23** |
| jobs rouges | **2** — `Tests · web`, et `Verdict CI` qui l'agrège |
| job sauté | 1 — `Build`, en cascade du `test` rouge |

`Gardes du dépôt` (qui porte les deux étapes neuves), `Qualité TS (bun)`, les
**quatre** tranches Playwright — dont la **4**, celle que ce lot touche —,
`Tests · voie de parité`, `Prisma`, `Trivy`, `shared`, `agent`,
`gateway 3/3`, `Android coque` et les trois jobs du traducteur sont verts.

Le rouge de `Tests · web` est celui de `dev` (#21658), attribué par quatre
mesures dont deux mécaniques : le diff ne porte **aucun** fichier sous
`apps/web/src/` où vivent les 200 témoins rouges, et le seul témoin qui lit un
fichier du diff (`scripts/lib/check-media.test.ts`, par son inventaire
d'appelants) est **vert dans ce run même**.

**La séquence qui reste** — elle n'a pas été jouée parce que sa première étape
n'appartient pas à ce cycle :

1. **#21657 fusionne** (elle porte le correctif du budget d'horloge de
   `top-band-hold`, premier rouge du run, et la garde anti-cascade). Branche
   vivante : ce lot n'y touche pas.
2. `git fetch origin dev && git merge origin/dev` dans
   `claude/exciting-planck-jojlr5`, en gardant les corrections de `dev`.
3. Rejouer les préconditions de mesure (`prisma generate`, `bun run build` dans
   `packages/shared`, `bun run build` dans `apps/web`) puis les 25 gardes du
   dépôt, la voie de parité et le gate du transport.
4. **UN** `workflow_dispatch` — et un seul : ce cycle en a lancé trois, et les
   deux premiers, annulés par le suivant, ont produit trois faux « CI check
   failed » dont le `Verdict CI` nommait la totalité des jobs. C'est la leçon du
   cycle 230, que ce cycle a donc rejouée ; le discriminant reste la conclusion
   du RUN (`cancelled`), jamais celle du job de verdict.
5. Fusionner dans `dev` au vert.

### Ce que ce cycle a laissé en instruction plutôt qu'en code

**#21658** a reçu la mesure qui lui manquait, et elle change sa question. Les 200
rouges vivent dans **41** fichiers : **un** isolé au rang 734
(`top-band-hold`, un budget d'horloge, 1 991 fichiers verts avant le suivant — la
phrase « pas une cascade » de l'issue est CONFIRMÉE pour lui) et **40** dans une
fenêtre **CONTIGUË** des rangs 2726 à 2823. Dans cette fenêtre, tout fichier qui
monte React dans le DOM rougit ; les fichiers de logique pure qui l'encadrent
(rangs 2718-2723 et 2824+) sont verts, et les deux fichiers de composants juste
avant elle le sont aussi.

> Ce ne sont pas 41 défauts : c'est **un environnement global cassé pendant 98
> fichiers**, dont le symptôme unique est une requête DOM qui rend du vide sous un
> avertissement d'`act`. La question n'est donc pas « pourquoi ces témoins
> tombent-ils ? » mais **« qu'est-ce qui s'est cassé au rang 2726, et qu'est-ce
> qui l'a réparé au 2824 ? »** — et la réponse est à la frontière, pas dans les
> témoins. Deux pistes nommées et non vérifiées dans le commentaire de l'issue
> (la suppression de `IS_REACT_ACT_ENVIRONMENT` par un `afterAll` ; la sortie par
> `return` de `releaseHappyDomIfRegistered` qui saute sa décrémentation).

## Preuve

- `node scripts/ci/dev-verte.mjs --self-test` : **23 cas**, ROUGE prouvé avant
  l'implémentation (`choisirVerdict` renvoyait `null`).
- `node scripts/ci/check-verdict-planifie.mjs --self-test` : forme juste
  acceptée, **7/7 mutations détectées**, dont une qui n'a été retenue qu'après
  avoir éliminé celle qui n'était pas un défaut.
- `node scripts/ci/check-verdict-planifie.mjs` sur `ci.yml` réel : vert.
- `node scripts/check-ci-build-order.mjs` : 71 jobs de 25 workflows, 110
  exécutions, vert ; `check-ci-summary-coverage.mjs` : vert ;
  `scripts/ci/check-web-navigateur-read-set.mjs` : 133 fichiers lus, vert.
- `ci.yml` relu par un analyseur YAML : `on` porte bien `push`,
  `pull_request`, `schedule`, `workflow_dispatch` ; 18 jobs inchangés.
- `journal-one-file-per-entry-guard.test.ts` : **18/18**.

## CORRECTION du 2026-12-05 09:01 UTC — le cron n'a jamais tiré, et la prémisse était fausse

Ce journal annonçait, plus haut, que le verdict planifié tombait à 06:15 UTC.
**Il n'est jamais tombé**, ni à 06:15 ni à 08:15, et la cause n'est pas dans ce
lot : **aucun workflow planifié ne tire dans ce dépôt depuis le 2026-11-18**.

| workflow | cron | dernier run planifié | total |
|---|---|---|---|
| `revision-drift-check.yml` | `0 * * * *` | 2026-11-18 **18:40:51Z** | 340 |
| `beta-marker-audit.yml` | `7 * * * *` | 2026-11-18 12:51:45Z | 306 |
| `translation-benchmark.yml` | `17 2 * * *` | 2026-11-18 10:17:47Z | 45 |
| `pilotage-pages.yml` | `17 */6 * * *` | 2026-11-18 07:22:32Z | 273 |

Les deux premiers ne se déclenchent QUE par leur cron : aucun run, d'aucun
événement, depuis dix-sept jours — environ quatre cents exécutions manquantes
chacun. Écarté par la mesure : la latence d'un cron neuf (trois des quatre sont
antérieurs de plusieurs mois), le planificateur retardé (≈ 800 créneaux manqués),
la désactivation après 60 jours d'inactivité (`pushed_at` = l'instant), le fork,
l'archivage, la mauvaise branche par défaut. Mesure complète, pistes vérifiables
et ce que le proxy de session refuse de lire : **#21781**. **#21661 est
RÉOUVERTE** : son critère de fin n°1 n'est pas tenu.

### Ce qui survit du lot, et ce qui ne survit pas

| livré | état |
|---|---|
| `scripts/ci/dev-verte.mjs` | **fonctionne**, vérifié sur `dev` et sur `main` — c'est lui qui tient le critère n°2 |
| `scripts/ci/check-verdict-planifie.mjs` | **fonctionne**, 7/7 mutations, et garde une propriété qui restera vraie |
| le groupe de concurrence à part | correct, sans effet tant qu'aucun `schedule` ne tire |
| **le cron, donc le verdict toutes les deux heures** | **INERTE** |

### Ce que ce cycle doit s'écrire à lui-même

Une commande, avant la première ligne, aurait tout dit :
`gh api 'repos/<dépôt>/actions/runs?event=schedule&per_page=1'` → « le plus
récent : 2026-11-18 ».

> **Une capacité de plateforme n'est pas une propriété du code qu'on écrit : c'est
> un fait observable sur l'instance où il tournera.** Ce cycle a exigé des autres
> qu'une chaîne lue dans le code soit EXERCÉE (#21625), qu'une énumération dise sur
> quoi elle a été comptée (#21658), qu'un run annulé ne soit pas lu comme un rouge
> — puis il a déduit sa propre capacité de sa SYNTAXE. La rigueur appliquée aux
> affirmations des autres ne se transporte pas d'elle-même aux siennes, et l'écart
> est le plus grand là où l'on est le plus compétent : je savais exactement comment
> un `schedule:` fonctionne, et c'est ce savoir qui a remplacé la mesure.

Et le piège de forme : j'ai collé « `CI state=active` » comme preuve. C'est une
mesure VOISINE et VRAIE, qui ressemble à la mesure demandée bien plus qu'une
absence de mesure ne lui ressemblerait. Détail :
`tasks/lessons/2026-12-05-une-premisse-de-plateforme-se-verifie-sur-la-plateforme.md`.
