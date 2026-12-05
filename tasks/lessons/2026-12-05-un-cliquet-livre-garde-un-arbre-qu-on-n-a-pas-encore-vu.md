## Un cliquet livré garde un arbre qu'on n'a pas encore vu — sa justesse se vérifie sur l'arbre FUSIONNÉ, pas sur le sien (2026-12-05, #21721, #21795, cycle 234)

Le cliquet des globals du web (#21721) a été livré avec une table gelée à la
mesure de MA branche : 128 fuites dans 89 fichiers, et un refus de toute fuite
de plus. Vingt minutes après la fusion, `dev` était **ROUGE sur mon propre
cliquet** :

```
3 poses de global non rendues de PLUS que ce que le cliquet tolère :
  my-friends.test.tsx:139 · settings-e2ee-devices.test.tsx:49 · settings-security.test.tsx:49
    → navigator.onLine [non-rendu]
```

Trois fichiers de témoins écrits **en parallèle** par d'autres sessions, arrivés
dans `dev` pendant que mon lot y allait. Aucun des deux côtés n'avait tort :
mon cliquet mesurait juste, leurs fichiers étaient écrits comme le dépôt
l'écrivait partout. **C'est la FUSION qui était rouge, et personne ne l'avait
regardée** — le porteur a fusionné `dev` dans ma branche puis la PR neuf
secondes plus tard, et mon dernier verdict portait sur l'arbre d'avant.

### Pourquoi un cliquet est le seul lot qui ait ce problème

Un lot ordinaire livre du code qui coexiste. **Un cliquet livre une
INTERDICTION, et une interdiction s'applique à tout ce qui arrive après elle**,
y compris à ce qui était déjà écrit ailleurs au moment où on la gèle. Sa
surface n'est pas son diff : c'est le dépôt entier, pour toujours. Un lot
parallèle qui n'a rien à voir avec le mien peut donc le rendre rouge sans
commettre de faute, et le rouge tombe sur `dev`.

Le dépôt avait déjà la règle générale — fusionner `dev` dans sa branche et
**rejouer les gardes sur l'arbre FUSIONNÉ** (#18654) — et je l'avais appliquée :
j'avais fusionné `dev`, rejoué les gardes, tout était vert. Ce qui manquait
n'est pas la règle, c'est son **moment** : entre ma dernière mesure et la
fusion, `dev` a reçu 506 fichiers.

> **Un cliquet se remesure sur la tête de `dev` au moment de FUSIONNER, pas au
> moment de pousser** — et sur un export (`git archive origin/dev`), jamais sur
> un arbre de travail, qui porte le lot et donne donc un vert qui ne prouve
> rien. Sur un dépôt où quinze branches vivent, l'écart entre les deux instants
> est la fenêtre où la régression entre, et elle se mesure en minutes.

### Le corollaire qui coûte le plus cher si on l'oublie

**La question à se poser n'est pas « mon cliquet est-il vert ? » mais « sera-t-il
vert sur l'arbre que je ne contrôle pas ? »** Et puisqu'on ne peut pas voir cet
arbre avant qu'il existe, il reste deux obligations, et ce sont des obligations
de SUITE, pas de livraison :

1. **Remesurer sur `dev` APRÈS la fusion**, tout de suite — c'est ce qui a
   attrapé celle-ci, et c'est une mesure de trente secondes
   (`git archive origin/dev | tar -x -C …` puis le cliquet).
2. **Ne jamais tolérer la régression qu'on trouve.** La tentation est d'ajouter
   les trois fichiers à la table : le cliquet le refuse en propres termes
   (« ces poses se rendent, elles ne s'ajoutent pas à `TOLERES` ») et il a
   raison — tolérer un manquement NEUF le jour de la livraison vide
   l'instrument de son sens, et le prochain lecteur de la table ne saura plus
   si une ligne est une dette héritée ou une faute récente.

Le remède, ici, était le premier lot d'#21795 pris en avance : un helper pour
`navigator.onLine`, parce que les trois fichiers écrivaient la même ombre —
`onLine` est un ACCESSEUR de `Navigator.prototype`, donc `{ value: false }`
pose une propriété PROPRE qui le masque, et « remettre » `{ value: true }` ne
le démasque pas. La forme de l'ombre d'#21658, transposée du prototype à
l'instance.

### Et la mesure qui a failli manquer, pour la même raison qu'elle a servi

En vérifiant l'arbre de `dev`, `tsc` a rendu trois erreurs dans `src/lib/sos/*`
(`Cannot find module '@meeshy/shared/types/sos'`). Aucune ne venait de mon lot :
c'est l'artefact périmé que le `CLAUDE.md` documente, la fonctionnalité SOS
étant arrivée dans la même fusion. `cd packages/shared && bun run build` les
efface. **Le même instant — « dev vient de bouger » — produit les deux choses :
une régression RÉELLE de mon cliquet, et un rouge FAUX de `tsc`.** Les
confondre, dans un sens ou dans l'autre, coûte un cycle : l'un se répare chez
soi, l'autre se répare en reconstruisant un artefact.
