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

## Suivis ouverts

- **Le verdict planifié comme base de comparaison des zones touchées.**
  `resolve-docker-detect-base.mjs` ne retient que les runs de POUSSÉE ; un vert
  planifié teste l'arbre entier et serait une base légitime, donc moins de zones
  rejouées à chaque poussée. L'ignorer est sûr (plus de zones tournent) : c'est
  un suivi, pas un défaut.
- **#21663 / #21666** — le poids de la première peinture, dernier rouge vivant
  du verdict de `dev` au moment de ce lot. Porté par une PR ouverte, pas par
  cette branche.
- **#21658, #21625, #21638** — les rouges de `dev` relevés par les cycles
  précédents, qu'un verdict régulier permet enfin de confirmer ou de clore.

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
