## Un VERT local que la CI contredit est aussi un artefact périmé — et ce sens-là ne prévient pas

**Date** : 2026-12-04 · **Lot** : PR #21500 · **Mesuré deux fois dans la même heure**

### Ce qui s'est passé

`Tests · voie de parité` a échoué en CI sur un témoin de `apps/web` :

```
(fail) liftEmailLinkSecret > chaque page que la passerelle vise est une page à jeton
+   "/kernel/destroy"
```

Rejoué en local : **19 pass, 0 fail.** Le témoin passait chez moi et tombait en CI.

La cause : `EMAIL_LINK_PATHS` vient de `@meeshy/shared`, et mon `packages/shared/dist`
avait été construit AVANT la fusion de `dev` qui ajoutait `/kernel/destroy`. CI
construit `shared` à chaque run ; mon arbre servait l'ancien `dist`.

Après `cd packages/shared && bun run build` : **18 pass, 1 fail** — la CI avait
raison, à l'identique.

### Pourquoi ce sens du piège est le pire des deux

`CLAUDE.md` § Local Test Parity documente le piège dans un seul sens : « un rouge
local que la CI ne reproduit pas est un rouge d'arbre jusqu'à preuve du
contraire », avec le tableau des trois artefacts et des commandes qui les
effacent. Ce sens-là **prévient** : on a un rouge, on cherche pourquoi.

Le sens inverse ne prévient pas. **Un vert ne pose aucune question.** J'avais
mesuré « voie de parité : 2 330 / 2 334 » et je l'avais écrit dans un corps de
PR — un chiffre juste sur mon arbre, faux sur l'arbre que la CI construit, et
rien dans ce chiffre ne demandait à être vérifié.

> Le tableau des artefacts périmés se lit dans les DEUX sens. Dans un sens il
> explique un rouge qu'on n'a pas mérité ; dans l'autre il explique un vert qu'on
> n'a pas gagné. Et seul le premier sens se signale tout seul.

### La règle que je m'applique

**Reconstruire `packages/shared` et régénérer le client Prisma APRÈS chaque
fusion de `dev`, avant de mesurer quoi que ce soit — et pas seulement quand un
rouge le réclame.** Les trois commandes du tableau de `CLAUDE.md` ne sont pas un
remède à un symptôme : ce sont les préconditions d'une mesure.

Concrètement, dans ce dépôt où `dev` bouge toutes les quelques minutes, l'ordre
est : `git fetch` → `git merge` → **`bun run build` dans `packages/shared`** →
`npx prisma generate` → *ensuite* les suites. Je l'avais fait au premier merge de
la soirée et pas au second, et c'est exactement là que l'écart est né.

### Le défaut lui-même, qui est un angle mort de forme

Le témoin gèle une liste EN DUR dans le test, face à un ensemble de production
importé de `@meeshy/shared`. Le lot qui a ajouté `/kernel/destroy` à l'ensemble
partagé n'avait aucune raison de savoir qu'une copie figée vivait dans un test
d'une autre application.

C'est la même forme que le cliquet des schémas de réponse qui a vu mes deux
routes d'épinglage déménager : **un inventaire figé est un contrat que le lot
d'en face ne lit pas.** Il a sa valeur — il force à déclarer un changement — mais
son coût tombe toujours sur quelqu'un d'autre, et c'est pour cela qu'il doit dire
dans son message D'OÙ vient la bonne réponse. Celui-ci ne le disait pas.
