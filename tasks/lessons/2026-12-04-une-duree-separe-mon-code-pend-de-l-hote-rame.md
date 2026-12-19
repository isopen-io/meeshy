## Leçon — une DURÉE sépare « mon code pend » de « l'hôte rame » (2026-12-04)

Cycle 229 de la routine temps réel, lot #20306 / PR #21463, issue ouverte en
chemin : #21472.

Un lot **gateway seul** — zéro fichier sous `apps/` ou `packages/`, mesuré par
`git diff origin/dev...HEAD --name-only` — a rendu quatre rouges en CI : la
tranche de tests 2/3 tuée deux fois, la couverture fusionnée, `Tests · web` à
200 rouges, et le verdict.

J'ai d'abord conclu « hôte dégradé », sur la foi d'un `SIGTERM` dans un
journal, et je l'ai écrit sur la PR. Le rejeu a rendu **exactement les mêmes
200 rouges web**, ensembles identiques. Déterministe. Mon hypothèse était donc
fausse, ou incomplète, et j'ai arrêté de fusionner — ce que j'avais promis de
faire dans ce cas précis.

Ce qui a tranché n'est pas un journal mais **deux horodatages**. La tranche 2/3
a mis **9 min 8 s sur `dev`** et **35 min sur ma branche avant d'être tuée**,
pendant que ses deux sœurs gardaient leurs 8 à 10 minutes. Confinée à la
tranche qui porte mes fichiers : j'ai cru avoir introduit un blocage, et
j'avais de quoi le croire — j'avais ajouté un `await` là où la ligne voisine
détache délibérément sa promesse. Rejouée localement sur la même tête :
**4 min 49 s, 1 091/1 095 suites, 16 208/16 214 témoins**, les quatre rouges
étant ceux que le `CLAUDE.md` documente pour un conteneur sans binaires média,
plus le cliquet `tsc`. Facteur sept avec l'hôte de CI. Aucun blocage.

**Devant un job rouge ou tué, lire sa DURÉE avant son journal, et la comparer à
celle de la base.** `started_at` et `completed_at` sont dans l'API. « Mon code
pend » et « l'hôte rame » rendent le même symptôme et se distinguent par un
rapport de temps — une commande, pas une intuition.

**Et un rouge DÉTERMINISTE n'est pas forcément un rouge de code.** Il se
reproduit quand sa CAUSE se reproduit, et un hôte lent est une cause
reproductible. Le discriminant n'est pas « ça retombe deux fois » mais « ça
retombe AILLEURS ».

Troisième règle, celle qui a coûté le plus long détour : **une amplification ne
se voit qu'à l'échelle où elle existe.** Les trois suites web incriminées
passent EN ISOLATION — je les ai rejouées et j'ai failli en conclure « hôte
lent, dossier clos ». Il a fallu rejouer les **37 356** témoins pour voir que
l'unique rouge réel (`top-band-hold.test.tsx`, qui sonde une bannière
500 × 20 ms = 10 s : 1 234 ms ici, 10 257 puis 11 097 ms en CI) en fait tomber
199 par la cascade `act()` que le dépôt documente déjà (#9481) — et que la
garde censée la borner est elle-même rouge, sur un fichier que le lot ne touche
pas. **Reproduire « la suite » veut dire la suite ENTIÈRE, pas les fichiers que
le journal nomme.**

Enfin, une erreur de manœuvre à ne pas rejouer : j'ai relancé
`workflow_dispatch` à chaque commit. Le groupe de concurrence annule le run
précédent, et son job d'agrégation rend `failure` sur des dépendances annulées.
**Chaque re-dispatch a donc publié un rouge qui ressemble à un verdict**, et
une session suivante aurait cherché un bug là où il n'y en avait pas. Grouper
ses commits avant de dispatcher.
