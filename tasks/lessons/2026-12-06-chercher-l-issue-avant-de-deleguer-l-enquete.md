## Chercher l'issue AVANT de déléguer l'enquête (cycle 240, #22166 fermée en doublon)

**2026-12-06.**

Le cycle 240 a relevé un rouge hérité de `dev` (`Tests · web`) et a délégué son
diagnostic à un sous-agent. Le rapport était bon : mécanisme exact, fichier
coupable, reproduction déterministe, témoin négatif, correction minimale. J'ai
vérifié ses constats, ouvert une issue (#22166), et commenté trois fois dessus.

**Trois issues antérieures portaient déjà tout cela**, et la quatrième était
fermée par le correctif :

| issue | créée | contenu |
|---|---|---|
| #21984 | 2026-12-05 16:19 | le mécanisme, **la victime exacte**, **et la garde structurelle** avec son précédent (`act-leak-guard`) |
| #22024 | 2026-12-05 17:46 | « la victime change à chaque exécution » |
| #22147 | fermée | le correctif, 13 fichiers, écrit **avant** que mon diagnostic ne commence |

Une requête d'une ligne les rend en première page :

```bash
gh api -X GET search/issues -f q='repo:isopen-io/meeshy is:issue "Tests · web"'
```

### La règle

Le `CLAUDE.md` racine dit **« ouvrir (ou RETROUVER) son issue »**. J'ai appliqué
la première moitié. La seconde n'est pas une formalité de pilotage : c'est une
recherche de littérature, et on ne lance pas une enquête sans la faire.

> **Un agent à qui l'on confie « diagnostique ce rouge » ne cherchera pas
> l'issue — il cherchera la CAUSE, et il la trouvera.** Correctement,
> longuement, et pour rien. Le coût d'une recherche de doublon est une requête ;
> le coût de son omission est une enquête entière, plus le fil de correction qui
> la retire, plus le temps du prochain lecteur qui croit tenir quatre défauts là
> où il y en a un.

### Le discriminant, et pourquoi il ne s'est pas déclenché

Ce qui aurait dû m'alerter : le rouge était **hérité**, pas apparu sous mon diff.
Un rouge hérité a, par définition, préexisté à ma session — donc quelqu'un a pu
le voir avant moi. C'est exactement l'inverse d'un rouge que mon lot vient de
produire, pour lequel aucune recherche n'a de sens.

> **« Ce rouge est-il à moi ? » et « ce rouge est-il connu ? » sont deux
> questions.** J'ai posé la première avec soin (comparaison à la base, étape par
> étape, relance à l'appui) et jamais la seconde. La première protège ma PR ; la
> seconde protège le temps de tout le monde.

### Ce qui, malgré tout, avait de la valeur

Une **correction** : le diagnostic antérieur (et le mien) affirmaient que toutes
les victimes sont des témoins « invité ». Faux — la session invitée est le
DÉCLENCHEUR, pas une propriété de la victime ; React relève l'erreur accumulée
dans le prochain `act()`, quel qu'il soit. Trouvé par un troisième point de
mesure qui cassait la généralisation faite sur deux.

Cela ne justifie pas l'issue. Cela justifie d'avoir vérifié les constats de
l'agent au lieu de les relayer — ce qui, séparément, était juste.
