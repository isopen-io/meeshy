## Mes gates locaux ne contenaient aucun cliquet de BUDGET, et éditer un témoin les touche (cycle 266, #23570)

**Mesuré le 2026-12-12.** J'ai rendu `dev` **ROUGE** en fusionnant le cycle 266.
Un seul témoin est tombé, sur 1 161 suites et 16 884 témoins de la tranche
2/3 — et le job « couverture fusionnée » avec lui, par conséquence :

```
FAIL src/__tests__/gateway-test-file-size-budget.test.ts
  ● règle 3 — le cumul des lignes hors budget ne remonte pas
    aGrossi: ["__tests__/unit/services/CallService.test.ts : 6145 → 6154"]
```

J'avais ajouté **neuf lignes de commentaire** à `CallService.test.ts`, un fichier
DÉJÀ hors budget. Le `CLAUDE.md` racine l'interdit en une phrase que je n'ai pas
appliquée : *« Ajouter à un fichier déjà hors budget est interdit : on extrait
d'abord, on ajoute ensuite. »*

### La cause n'est pas l'oubli de la règle, c'est la composition de mes gates

Mon jeu de gates pour ce lot était : les suites d'appel
(`--testPathPatterns "[Cc]all"`), la **voie de parité** passerelle, et
`tsc --noEmit`. Les trois étaient verts. **Aucun des trois ne contient un cliquet
de budget** : `gateway-test-file-size-budget.test.ts` vit dans la tranche 2/3 de
la suite ENTIÈRE, et la voie de parité ne la couvre pas.

> **La voie de parité est le PREMIER job de la CI, pas la CI.** Le dépôt la
> présente comme « celle qu'on regarde en premier », ce qui est vrai et ne dit
> rien de ce qu'elle laisse dehors. Un lot qui choisit ses gates par
> `--testPathPatterns` sur son DOMAINE ne peut pas, par construction, voir un
> cliquet TRANSVERSE — un budget, un inventaire, une comptabilité — dont le nom
> ne contient aucun mot de son domaine.

### Ce qui ARME le piège : la nature de l'ajout

Les neuf lignes étaient un **commentaire**, écrit pour expliquer pourquoi un
témoin historique changeait d'attendu. C'est exactement le genre d'ajout qu'on ne
pense pas à compter : il ne change aucun comportement, aucun témoin ne le
concerne, et il a l'air d'une amélioration. **Un cliquet de lignes ne distingue
pas un commentaire d'une fonction.**

Et le remède n'est pas de monter le cliquet : l'explication appartenait de toute
façon au fichier NEUF du lot, qui la portait déjà en entier. Deux lignes de
renvoi ont suffi à revenir à 6 145.

### La règle que j'en tire

Quand un lot **touche un fichier de témoins** — même pour un commentaire, même
d'une ligne — jouer les cliquets de budget AVANT de pousser :

```bash
cd services/gateway && npx jest src/__tests__/gateway-test-file-size-budget.test.ts \
                                src/__tests__/shared-file-size-budget.test.ts
```

Et plus généralement : **choisir ses gates par ce que le diff TOUCHE, pas par le
domaine dont il parle.** Un diff qui contient un fichier sous `__tests__/` touche
la comptabilité des témoins, quel que soit son sujet.

Apparenté : le cliquet `gateway-test-file-size-budget` porte une dette héritée
qu'il gèle par LIGNES. Découper `CallService.test.ts` (6 145 lignes) est le lot
de fond, et il n'existe pas encore comme issue.
