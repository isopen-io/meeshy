## Un rouge de CI ne s'attribue pas contre « le dernier run de la base » mais contre le dernier qui a EXÉCUTÉ le job — et trois choses peuvent le faire disparaître sans le juger

**Date** : 2026-12-06 · **Lot** : #21946 (cycle 240) · **Voisins** : #22168, #21126, #21661, #21879, #22029

Attribuer deux rouges web sur une PR de passerelle a pris plus longtemps que
livrer le lot. Les trois pièges rencontrés ont la même forme : **une absence de
verdict qui se lit comme un verdict.**

### 1. Un run ANNULÉ rend `failure` sur son agrégateur

Le dépôt sait déjà qu'« une annulation n'est pas un verdict rouge, c'est
l'ABSENCE de verdict » (#21661, `dev-verte.mjs`). Sur une PR, il y a un cran de
plus : l'agrégateur `Verdict CI` tourne en `always()`, voit ses dépendances
annulées, et rend **`failure`** — que le webhook d'activité relaie en « CI check
failed ». Vu **deux fois** dans ce cycle, sur deux runs que j'avais moi-même
annulés parce que leur tête était dépassée.

> **Cancel-and-redispatch fabrique ses propres faux rouges.** Vérifier la
> `conclusion` du RUN (`cancelled`) avant de regarder celle du job, et préférer
> laisser un run dépassé finir plutôt que l'annuler.

### 2. Deux workflows peuvent porter un job du MÊME NOM

Un premier relevé donnait « `tranche 2` verte sur `dev` » pour deux runs du même
sha. **C'étaient les workflows `iOS` et `iOS SDK`**, qui portent chacun un job
nommé « tranche 2 » — un autre job, un autre sujet. Seul le workflow `CI`
répondait à la question posée.

> *Même job rouge n'est pas même échec* (#22029) a un petit frère :
> **même nom de job entre deux workflows n'est pas même job.** Filtrer sur
> `.name == "CI"` avant de comparer, jamais sur le nom du job seul.

### 3. Un run qui conclut `success` peut n'avoir lancé AUCUN test

Le run de `dev` sur le commit que ma branche fusionnait concluait `success`. Il
avait lancé **5 jobs : `Detect Changes`, `Build webapp`, `Summary`,
`Deploy to staging`, `Scan webapp`** — c'était le workflow **Deploy**. Aucun
test, donc rien à dire de `Tests · web`.

Et le filtre de ZONE ajoute la même chose à l'intérieur du workflow CI : une
série de commits Kotlin fait SAUTER les jobs web, si bien que « est-ce rouge sur
la base ? » ne se répond pas sur le dernier run de `dev` mais sur **le dernier
qui a exécuté ce job-là** (c'est #22168 qui l'écrit).

> Même famille qu'« une suite sautée est verte » (#21126) et qu'« une tranche
> annulée ne juge rien » (#21661), à l'échelle du job et du workflow.

### La méthode qui a fini par trancher

Pour chaque rouge, quatre mesures — et aucune n'est le nom du job :

| mesure | ce qu'elle établit |
|---|---|
| la **LIGNE** d'échec, comparée caractère par caractère | même défaut, ou non |
| le dernier run du workflow **CI** qui a **exécuté** ce job sur la base | rouge sur la base, ou non |
| `git diff --name-only base...HEAD -- <la zone du job>` | le diff peut-il même l'affecter |
| rejouer sous le runtime **que la CI ÉPINGLE** | flocon de version, ou défaut réel |

La quatrième a été décisive sur `Tests · web` : vert en local sous le bun du
conteneur (1.4.4) **et** sous celui de la CI (1.3.14) avec les flags exacts du
job (`--coverage --coverage-reporter=lcov`), 39 256 témoins — donc un flocon, ce
que le re-run a confirmé. Le binaire épinglé s'obtient par npm
(`npm pack @oven/bun-linux-x64@<BUN_VERSION>`), la voie que le `CLAUDE.md` décrit
déjà pour le lockfile (#21512).

### Et le verdict planifié de `dev` est l'instrument, pas un luxe

`ci.yml` porte un `schedule` toutes les deux heures (#21661) **parce que** la
cadence de fusion évince les runs de poussée. C'est ce run-là qui a donné la
base propre : 23 verts + `Playwright tranche 2` rouge. Sans lui, j'aurais
comparé ma PR à des runs partiels et à des annulations.

> **Avant de dire « ce rouge n'est pas à moi », produire le verdict de la base
> sur le MÊME job, exécuté, par le MÊME workflow.** Tout le reste est une
> intuition avec des numéros de run à côté.
