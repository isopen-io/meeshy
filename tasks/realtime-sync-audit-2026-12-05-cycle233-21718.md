# Cycle 233 — le troisième critère de fin d'#21658 : un cliquet, pas une bissection (#21718)

**Date** : 2026-12-05 · **Branche** : `claude/exciting-planck-a8tgea`

## Pourquoi ce cycle a pris ce lot

Le cycle 232 a rendu `dev` LISIBLE (un verdict planifié toutes les deux heures,
`scripts/ci/dev-verte.mjs` pour le lire). La première chose que cet outil a dite
en ouvrant ce cycle :

```
dev : ROUGE — verdict failure du 2026-12-05T05:06:27Z, sha d1b24b6a.
jobs rouges : Tests · web, Verdict CI.
la branche a avancé de 99 commits depuis ce verdict — il ne dit rien d'eux.
```

Et le verdict était PÉRIMÉ : #21658 a été fermée à 05:43 sur un run VERT
(47480251847), trente-sept minutes après le sha que ce verdict juge. C'est
exactement la lecture que l'outil du cycle 232 existe pour permettre, et la
première fois qu'elle évite un cycle de diagnostic inutile.

**Mais #21658 s'est fermée en disant ce qui n'était PAS tenu** :

> | critère | verdict |
> |---|---|
> | un témoin empêche la réapparition | **PARTIEL, et c'est ce qui reste** |
>
> Les cinq coupables ont été trouvés par bissection, pas par un cliquet […]
> Issue à ouvrir par qui reprendra.

## La mesure d'ouverture

Les cinq fuites réparées étaient cinq *instances*. La population :

| population, fichiers de témoins de `apps/web` | compte |
|---|---|
| fichiers qui touchent un `.prototype` | **113** |
| sites `Object.defineProperty(<X>.prototype, …)` | **239** |
| sites `<X>.prototype.<p> = …` | **79** |
| fichiers qui écrivent déjà le pas-de-deux du descripteur à la main | **79** |
| helper partagé qui le ferait une fois | **aucun** |

Et le cliquet, lancé sur la tête de `dev`, a rendu **56 manquements VIVANTS dans
22 fichiers** : 24 ombres, 13 accesseurs sans mutateur, 19 descripteurs jamais
rendus. **Chacun est un incident à 195 rouges qui attend un ordonnancement de
fichiers** — et aucun ne se voyait, puisqu'une re-création de la fenêtre
happy-dom entre le coupable et sa victime efface la pollution par hasard.

## Le lot

1. **`src/test-support/prototype-patch.ts`** — le pas-de-deux écrit UNE fois.
   `patchPrototype` / `stubPrototype` / `patchPrototypes` capturent le
   descripteur d'origine, rendent par `Object.defineProperty` s'il y en avait un
   et par `Reflect.deleteProperty` s'il n'y en avait PAS, forcent
   `configurable: true` (sans quoi rien ne se rendrait), héritent de
   l'énumérabilité de ce qu'ils remplacent, et **posent un mutateur par défaut
   quand l'appelant n'en donne pas**.
2. **`scripts/check-test-prototype-restoration.mjs`** — quatre formes refusées,
   lues par l'**AST de TypeScript** : l'OMBRE, l'ACCESSEUR SANS MUTATEUR, le
   `defineProperty` ni capturé ni retiré, et le `rendre` du helper JETÉ.
3. **Les 56 manquements réparés chez eux**, dans 22 fichiers, par le helper.
4. **Le cliquet dans `ci.yml`**, étape « Gates web » des `Gardes du dépôt`,
   avant le build puisqu'il ne lit que des sources — et au composite
   `bun run gate`, mais c'est l'étape de CI qui le fait tourner.

## Ce que le lot a appris, et qui a changé le cliquet trois fois

### 1. Un cliquet écrit depuis l'ÉNONCÉ d'une leçon manque la forme que la leçon CITE

La leçon d'#21658 formule la règle ainsi : « un `x.p = original` ne rend un état
que si `original` venait d'une propriété PROPRE de `x` ». J'ai donc cherché
`X.prototype.p = …`. Et six lignes plus haut, la même leçon montre son code :

```ts
const proto = HTMLElement.prototype;      // ← un ALIAS
proto.animate = monEspion;
```

**Le cliquet ne voyait pas l'exemple de la leçon dont il est issu.** Résoudre
l'alias — et l'alias d'alias — a rendu **19 manquements de plus dans 8
fichiers**, dont `exit-presence.test.tsx`, le coupable d'origine des 200 rouges.

### 2. Le symétrique, et il coûte plus cher

La première version accusait `confirm-dialog.test.tsx` de ne pas rendre
`showPopover`. Le fichier le rend, ligne 82 :

```ts
delete (HTMLElement.prototype as { showPopover?: unknown }).showPopover;
```

L'`as` posé pour satisfaire TypeScript masquait la cible. **Un faux positif sur
un fichier juste coûte la créance du cliquet entier** : le premier développeur
qui vérifie une accusation et la trouve fausse a raison de se méfier des
quatre-vingts autres.

> Les deux défauts ont été trouvés dans le même mouvement, et **les deux sens ne
> se vérifient pas de la même façon** : les faux négatifs se cherchent en MUTANT
> le cliquet (16/16 mutations détectées ne dit rien des formes qu'on n'a pas
> imaginées), les faux positifs en OUVRANT ce qu'il accuse. Le premier se
> mécanise, le second non. Détail :
> `tasks/lessons/2026-12-05-un-cliquet-ecrit-depuis-l-enonce-d-une-lecon-manque-la-forme-que-la-lecon-cite.md`.

### 3. La pose par affectation suivie d'un `delete` est SAINE

La première règle refusait toute affectation sur une propriété héritée. C'est
trop : poser l'espion par affectation et le RETIRER par `Reflect.deleteProperty`
est correct, et c'est ce qu'`exit-presence.test.tsx` écrit depuis sa réparation.
Seule la « restauration » par affectation fabrique l'ombre.

## L'appartenance est MESURÉE, et la mesure a été vérifiée contre son autre forme

Savoir si `animate` est propre à `HTMLElement.prototype` ne se lit pas : le
cliquet instancie une fenêtre happy-dom de la version de la suite et interroge
les prototypes. Une table figée se périmerait EN SILENCE à la prochaine montée.

Un lot parallèle a soupçonné que `new Window()` et `GlobalRegistrator.register()`
ne rendent pas la même hiérarchie. **Mesuré, douze paires dont les trois qui
surprennent — `Document.prototype.hidden` et `Element.prototype.clientHeight`
héritées, `HTMLElement.prototype.click` propre alors que
`HTMLAnchorElement.prototype.click` ne l'est pas — : zéro écart.**
`scripts/compare-prototype-ownership-oracles.mjs` garde la mesure, parce que la
question se repose à chaque montée de happy-dom.

## Ce que ce lot NE couvre PAS, et pourquoi c'est volontaire

**Le cliquet ne lit que `apps/web`**, et c'est une conséquence mesurée du
RUNNER, pas un choix de périmètre : `apps/web` est le SEUL projet du dépôt qui
teste sous `bun test`, lequel partage UN processus entre tous les fichiers.
`services/gateway` et `services/agent` tournent sous Jest, `packages/shared`
sous Vitest — l'un comme l'autre isolent l'environnement par fichier, donc une
pollution de prototype n'y traverse pas. Le jour où un de ces projets passe à
`bun test`, le cliquet doit le suivre.

## Une vérification du lot du cycle 232, qui n'est pas encore concluante

Le verdict PLANIFIÉ d'#21661 (`cron: '15 */2 * * *'`) a fusionné dans `dev` à
05:11 UTC. **Son premier créneau, 06:15, est passé sans qu'aucun run
`schedule` n'existe** (relevé à 06:22 : `event=schedule` rend 0 run). Le cron
est bien sur la branche par DÉFAUT, et `dev` est bien la branche par défaut —
les deux conditions que #21661 nomme sont donc tenues.

Ce n'est **pas** un constat d'échec : GitHub retarde couramment les événements
planifiés de dix à trente minutes, et un cron fraîchement ajouté saute parfois
son premier créneau. Ce qui serait un constat, c'est l'absence de run au
créneau SUIVANT (08:15) — et alors #21661 se rouvre.

> Un lot dont la preuve est un ÉVÉNEMENT que personne ne déclenche ne se prouve
> pas le jour où il fusionne. Le cycle 232 a prouvé la FORME (self-test, garde,
> analyseur YAML) ; le FAIT se mesure au premier créneau, et c'est le cycle
> suivant qui est à la bonne place pour le faire. À reprendre au prochain
> passage.

## Suivis ouverts

- **Les 79 fichiers qui écrivent le pas-de-deux à la main** ne sont pas migrés :
  le cliquet les accepte, puisqu'ils sont corrects. Une migration serait de la
  cohérence, pas une réparation — et un diff de 79 fichiers de témoins achète
  peu pour ce qu'il coûte à relire.
- **Les globals qui ne sont pas des prototypes fuient par le même mécanisme et
  ne sont gardés par rien** — mesuré avant de le dire : **375 sites dans 150
  fichiers**, dont `window.matchMedia` (69), `globalThis.fetch` (40) et les deux
  jumeaux d'images `requestAnimationFrame` / `cancelAnimationFrame` (28), cette
  dernière famille étant EXACTEMENT celle des 199 rouges d'#21658. La population
  étant six fois plus grande que celle des prototypes, l'instrument n'est pas
  l'interdiction mais un cliquet à compte décroissant. **#21721**.
- **#21625 point 2**, **#21683** (les 82 comparaisons de cible sans tolérance) et
  le suivi du verdict planifié comme base de comparaison — hérités du cycle 232,
  intacts.
