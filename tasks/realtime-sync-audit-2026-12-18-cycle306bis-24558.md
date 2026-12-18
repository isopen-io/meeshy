## Cycle 306 bis — `dev` était rouge parce qu'un garde mesurait une cible PENDANT son entrée (#24558)

**Date** : 2026-12-18 · **Branche** : `claude/exciting-planck-9b3vnq` ·
**Issue** : #24558 · **Lot du même cycle** : #24541 / #24542

**D'où vient le lot.** Il n'a pas été cherché : la CI de la PR #24548 l'a mis sur
le chemin. Le job « Web · gardes navigateur (Playwright) · tranche 3 » a rougi sur
une PR dont le diff ne touche AUCUN fichier web.

**La première question n'était donc pas « qu'ai-je cassé ? » mais « est-ce
moi ? »**, et elle se répond par une comparaison, jamais par une lecture du diff :

| run | branche | SHA | tranche 3 |
|---|---|---|---|
| 50303411655 | `dev` | `e8cdab3a` (13:18 UTC) | vert |
| 50318308605 | **`dev`** | `cb6474ede` (14:43 UTC) | **ROUGE** |
| 50325192082 | la PR | `b1fc4c97a` | rouge |

`cb6474ede` était la tête de `dev` **quand la branche a été créée**, et les quatre
invariants rompus sont identiques mot pour mot des deux côtés. Le rouge est celui
de la BASE — la preuve forte, pas le simple « mon diff ne touche pas le web ».

**La cause, et elle est instructive.** `9a0038b0f` (#18318) pose sur la pastille
choisie d'« Ajouter des membres » une animation d'entrée
`CHIP_POP = { '--layer-scale': '0.85' }`, portée par le `<li>` qui enveloppe le
bouton. Le garde mesure par `getBoundingClientRect().height`, **qui rend la boîte
TRANSFORMÉE**, immédiatement après le clic qui fait naître la pastille :
`44 × 0,85 = 37,4` → **37**. La pastille déclare `minHeight: 44` et l'EST au
repos ; c'est le MOMENT de la mesure qui était faux.

**Et le dépôt avait déjà appris cette leçon — une fois, pour un sélecteur.**
`reach-at-rest.mjs` portait `modalesAuRepos` (#18362), dont le doc-comment dit
exactement la bonne phrase : *« UNE MODALE QUI ENTRE N'EST PAS AU REPOS »*. Son
prédicat ne regardait que `cible.matches('dialog')`.

> **Une règle écrite pour un SÉLECTEUR ne couvre pas la PROPRIÉTÉ.** « Ce qui
> entre n'est pas au repos » est vrai de tout élément qui se déclare en
> mouvement. L'avoir écrit pour `dialog` l'a laissée fausse pour la seconde
> famille d'éléments animés que le dépôt a introduite ensuite — les couches de
> `useLayerPresence` / `layerMotion` (#18327), qui posent `data-layer-motion`.
> C'est la leçon 261 appliquée à un sélecteur de garde : il ferme la classe dans
> la langue où on l'a énoncée.

Le correctif est donc un ÉLARGISSEMENT du site qui existait, pas un contournement
de l'assertion : `EN_MOUVEMENT = 'dialog, [data-layer-motion]'`, et
`modalesAuRepos` devient `auRepos`, exporté pour qu'un gate puisse l'attendre
avant SES propres mesures. Le prédicat passe de `matches` à `closest` — une
animation ne vise pas toujours la racine de ce qui entre, et le sens est le sûr
(on attend plus, jamais moins).

**Ce que le lot n'a PAS fait, et pourquoi.** L'alternative était d'animer un
enveloppeur interne pour que la boîte du bouton reste à 44 pendant l'entrée.
Écartée : le `pop` est la cible de design (#18318, loi d'apparition du milestone
#271), la pastille naît du geste de l'utilisateur lui-même, et le mouvement dure
200 ms. Ce que le garde doit affirmer est « la cible fait 44 », pas « elle n'a
jamais été mise en mouvement ».

**CONVERGENCE — une autre session a corrigé le même défaut en parallèle, et sa
correction est celle qui est gardée.** `5d0f6682d`, fusionnée dans `dev` pendant
ce lot, remplace `getBoundingClientRect().height` par **`offsetHeight`** : la
taille de MISE EN PAGE, qu'aucune transformation ne fait varier, donc sans
attente. La directive de fusion ne laisse pas le choix — *« là où les deux côtés
ont touché le même endroit, la correction déjà sur `dev` se garde et le lot s'y
adapte »* — et c'est ce que la résolution fait, en écrivant sur place ce que ce
choix ne voit plus.

Les deux corrections ne sont PAS équivalentes, et l'écart est relevé en **#24563** :

| mesure | une cible qui ENTRE | une cible DURABLEMENT réduite |
|---|---|---|
| boîte rendue, après `auRepos` | juste (44) | **rougit** |
| `offsetHeight` | juste (44) | **passe** |

**Ce qui reste de ce lot après la fusion est la moitié qui compte le plus
largement** : `EN_MOUVEMENT` dans `lib/reach-at-rest.mjs`, le site unique de
`reachAtRest`, que **sept gates** consomment — et ceux-là mesurent bien la boîte
rendue. `offsetHeight` répare UN site ; l'élargissement du sélecteur répare la
classe.

**Et le garde n'a pas été assoupli — c'est mesuré.**

| mesure | résultat |
|---|---|
| garde sur `dev` nu (4 couples thème × gabarit) | **ROUGE** — `[37,63]` |
| garde avec le correctif de la branche (`auRepos` + rect), navigateur RÉEL | **VERT** — `[44,63]`, exit 0, 4 couples |
| mutation « la pastille passe à `minHeight: 36` » | **ROUGE** — `[36,63]`, exit 1, 4 couples : le garde n'a rien perdu de ses dents |
| garde sur l'arbre FUSIONNÉ (`offsetHeight` de `dev`), navigateur RÉEL | **VERT** — `[44,63]`, exit 0, 4 couples |
| mutation « le sélecteur du garde resserré à `dialog` seul » | **ROUGE** — le témoin de couplage |

**Le témoin de couplage est la pièce qui manquait.** Les deux moitiés — le
composant qui se déclare en mouvement et le garde qui reconnaît cette
déclaration — pouvaient diverger en silence, et c'est exactement ce qui est
arrivé entre #18362 et #18318. `community-new-members.test.tsx` les attache
désormais : il échoue si l'enveloppe de la pastille cesse de se déclarer, comme
si quelqu'un resserre le sélecteur du garde.

**Dimensions.** **5** (facilité d'accès — la loi des 44 pt reste gardée, et elle
mesure maintenant la bonne chose), **11** (maintenabilité — un site unique de
plus au lieu d'une règle par sélecteur), **13** (complétude — la seconde famille
d'éléments qui entrent rejoint la règle).
