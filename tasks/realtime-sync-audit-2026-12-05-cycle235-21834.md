# Cycle 235 — Échap refermait TOUT le menu d'une ligne, et le coupable était une IMAGE (#21834)

**Date** : 2026-12-05 · **Branche** : `claude/exciting-planck-51m39y`

## Pourquoi ce cycle a pris ce lot

`scripts/ci/dev-verte.mjs` — l'outil du cycle 232 — a ouvert ce cycle en une
commande, et cette fois son verdict n'était PAS périmé :

```
dev : ROUGE — verdict failure du 2026-12-05T09:21:33Z (il y a 145 min), sha fc031279.
jobs rouges : Verdict CI, Web · gardes navigateur (Playwright) · tranche 3.
```

Un rouge de `dev` vieux de deux heures passe avant tout suivi. Le constat :

```
· Échap dans « Plus d’options » ramène au menu sans le fermer (null)
```

## Ce que le défaut avait d'illisible

Deux faits interdisaient la lecture naïve « le handler d'Échap est faux » :

1. **La FLÈCHE sortait du même sous-menu**, témoin vert trois lignes plus haut.
   Même handler, même `leave()`, même état.
2. **Un témoin `bun test` qui dispatche Échap sur le `[role="menu"]` passait** —
   avant le correctif. Le code d'Échap, lu, est juste.

## La mesure qui a tranché

Repro ciblé sur le `dist` construit (`launchChromium` + `startDistServer`),
focus instrumenté à CHAQUE étape — c'est l'instrumentation du focus, pas la
relecture du handler, qui a rendu la cause :

| étape | menu | focus | dans le menu ? |
|---|---|---|---|
| avant `ArrowRight` | Actions de conversation | bouton « Plus d’options » | oui |
| juste après `ArrowRight` | Plus d’options | **BODY** | **non** |
| après `Escape` | **null** | bouton ⋮ | — |
| après `ArrowRight` **+ 150 ms** | Plus d’options | bouton | oui |
| puis `Escape` | Actions de conversation | bouton | oui |

La chaîne, quatre maillons :

1. `ArrowRight` remplace les entrées du panneau → le bouton focalisé est
   **démonté** → `activeElement` retombe sur `BODY`.
2. `focusAt` différait le focus d'un `requestAnimationFrame` : **pendant une
   image, la couche est montée et le focus n'est nulle part.**
3. Échap qui arrive là a `BODY` pour cible : il ne traverse jamais le
   `onKeyDown` du menu, **seul site qui sait qu'un sous-menu est ouvert.**
4. Le seul écouteur qui le voit est celui du **DOCUMENT**, qui ignore les
   sous-menus et referme la couche entière.

La ligne « + 150 ms » explique d'un coup pourquoi le banc local passait et la
CI rougissait : l'image arrive en ~14 ms chez nous, avant l'aller-retour du
témoin.

## Le lot

1. **Le témoin ROUGE dispatche sur `document.body`, jamais sur le menu** —
   la seule façon d'interroger la loi du REPLI. Son jumeau (hors du menu,
   AUCUN sous-menu ⇒ la couche se referme) garde l'autre moitié.
2. **`onEscape?: () => boolean`** sur `useRovingMenu` : le repli au document
   DEMANDE à l'hôte au lieu de décider seul. Lu par un **ref** — l'effet ne
   court qu'à l'ouverture (`deps [open]`), donc un crochet capturé dirait pour
   toujours « aucun sous-menu », l'état du premier rendu.
3. **`escape()`, un seul site de décision**, appelé par le clavier du menu ET
   par le repli.
4. **`focusAt` ne diffère plus d'une image** : le focus se pose dans un effet
   de mise en page, au commit. Les refs sont assignées avant les effets de
   mise en page, donc l'effet voit les NOUVEAUX boutons.

## Preuve

| porte | avant | après |
|---|---|---|
| `row-actions-submenu.test.tsx` | **1 rouge** (`null`) | **11 verts** |
| `check-list-actions.mjs` (tranche 3) | 1 constat en défaut | **exit 0, 162 `ok`** |
| `tsc --noEmit` (apps/web) | — | **0** |
| repro navigateur, « juste après `ArrowRight` » | focus **BODY** | focus **bouton, dans le menu** |

## La population du défaut est d'UN site, et c'est mesuré

17 hôtes de `useRovingMenu`. **Trois** traitent Échap eux-mêmes
(`row-actions`, `message-menu`, `comment-row-menu`) ; **un seul** a des
sous-menus. Le défaut demande les DEUX, donc il n'existe qu'à un site — et un
`onEscape` absent rend exactement le comportement d'avant, donc les seize
autres ne bougent pas.

## La leçon

> **Une couche modale a des sorties de REPLI — un écouteur au document, un clic
> hors d'elle — et ces replis sont, par construction, les moins informés de son
> état interne. Tant qu'il existe une fenêtre où le focus n'est pas DANS la
> couche, c'est le repli le plus IGNORANT qui décide.**

Et la phrase du correctif était **déjà écrite, douze lignes au-dessus de
l'écouteur coupable** (`roving-menu.ts`, leçon de #6319) : « le correctif est
un ORDRE, jamais un délai de grâce ». Tirée pour le MONTAGE de la couche,
jamais appliquée à l'ÉCHANGE du sous-menu. Une leçon rangée dans le fichier de
son défaut ne couvre que le cas qui l'a produite ; sa FORME se rejoue un cran
plus bas. Détail :
`tasks/lessons/2026-12-05-une-couche-montee-dont-le-focus-n-est-pas-encore-pose-remet-sa-touche-au-repli-le-plus-ignorant.md`.

## Le suivi du cycle 233 est SOLDÉ — et il l'a été DEUX FOIS, en parallèle

Le cycle 233 avait nommé le discriminant du verdict planifié (#21661) :
« l'absence de run au créneau SUIVANT ». Relevé à 12:00 UTC — cron fusionné à
05:11, créneaux 06:15 / 08:15 / 10:15 passés, **zéro run `schedule` sur
`ci.yml`**, et **aucun événement `schedule` dans le dépôt depuis le
2026-11-18** (17 jours) alors que cinq workflows en portent un, les quatre
autres étant `disabled_manually`. `ci.yml` est `active` : ce n'est pas le
workflow, c'est le DÉCLENCHEUR dans ce dépôt.

**Le cycle 234 (#21721) a fait la même mesure dans la même heure**, et plus
complètement : il a parsé le YAML, écarté le `concurrency` en rappelant qu'un
run évincé EXISTE avec `conclusion: cancelled` (ici il n'y a aucun objet de
run), et daté l'extinction des quatre veilles au 2026-11-18. Sa leçon — **« une
veille éteinte est VERTE »**, et l'état d'un workflow ne vit PAS dans le dépôt,
donc aucun `git log` ni aucune relecture de `.github/workflows/` ne le montre —
est la bonne formulation ; la mienne n'ajoute que le TROISIÈME créneau manqué
(10:15) et l'heure du relevé.

Que deux cycles aient dépensé la même mesure le même matin est le coût normal
de la règle du cycle 233 (« c'est le cycle suivant qui est à la bonne place
pour le faire ») quand deux sessions reprennent le même suivi : le suivi
nommait une MESURE, pas un propriétaire.

Mesure et décision à prendre portées sur #21661 — je ne tranche pas la cause
(les réglages Actions du dépôt sont refusés par le proxy de session), et
réactiver des déclencheurs planifiés ou porter l'horloge hors d'Actions est
une décision du porteur, pas d'une session.

> **Un lot bâti sur un déclencheur se mesure d'abord au déclencheur.** Une
> requête — `runs?event=schedule&per_page=1` — aurait rendu `2026-11-18` avant
> la première ligne du lot du cycle 232. La garde qui vérifie qu'un cron est
> bien ÉCRIT ne dit rien de son ARRIVÉE : deux affirmations, et seule la
> seconde porte la valeur.

## Suivis ouverts

- **#21661** : le verdict planifié ne tourne pas — décision porteur attendue.
- **#21721** (les 375 globals non-prototypes), **#21625 point 2**, **#21683**,
  et les 79 fichiers au pas-de-deux manuel — hérités des cycles 232-233,
  intacts.
