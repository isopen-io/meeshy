## Un double qui applique le `select` À PLAT ne voit que la moitié des projections manquantes — et la moitié qu'il rate porte les REPLIS

**Mesuré le 2026-11-29**, en rapprochant #20906 de #20909, qui ont instruit le
même défaut en parallèle. C'est un cran plus fin que la leçon du jour même
(« une projection qu'une porte EXIGE vit avec la porte »), et c'est le cran qui
décide.

Le dépôt a maintenant TROIS générations de doubles de participants, et chacune
voit une classe de défaut de moins que la suivante :

| le double | ce qu'il voit d'une projection manquante |
|---|---|
| aveugle au `select` (le double PARTAGÉ, par défaut) | **rien** : il rend la ligne entière quoi que la production projette |
| qui applique le `select` à PLAT (`select?.[key] === true`) | les colonnes SIMPLES |
| qui applique le `select` avec ses RELATIONS | tout, replis compris |

Le deuxième est celui de #20909, et il a été écrit pour la bonne raison, en
citant la leçon qui l'exige. Il filtre :

```ts
Object.fromEntries(Object.entries(row).filter(([key]) => select?.[key] === true))
```

Une relation ne vaut jamais `true` — `anonymousSession: { select: { shareLinkId: true } }`
est un OBJET. Elle est donc **toujours** retirée de la ligne rendue, projetée ou
non. Le double ne peut par construction ni l'exprimer ni attraper son absence :
six témoins verts au-dessus d'un repli mort.

Et le repli mort était réel : la porte des liens lit l'id d'entrée par
`shareLinkId` **ou** `anonymousSession.shareLinkId`, les trois lectures
d'audience ne projetaient que la colonne, donc un porteur sans compte dont l'id
de lien ne vit que sur sa session était « sans lien » — admis, les quatre morts
du lien comprises.

> **Ce ne sont pas les colonnes simples qui ont besoin d'un double projetant.**
> Une colonne simple oubliée se voit souvent autrement (un type, un `undefined`
> qui casse un calcul). Un REPLI, lui, ne casse rien : il se contente de ne
> jamais se déclencher. La seule chose qui l'attrape est un double qui sait
> rendre — ou ne pas rendre — une relation.

### Le corollaire de rapprochement, et il vaut autant

Les deux lots ont conclu la MÊME chose sur la population d'un lien (l'inscrit
entré par lien n'est révoqué par rien, donc son sort est une décision produit),
sans se lire. La règle du dépôt tranche l'arbitrage sans négociation : **ce qui
est sur `dev` est gardé**, et #20909 était meilleur sur trois points mesurables
(`userId` requis par le type plutôt qu'un `type` lu, un type SOMME pour une date
d'admission non lue, la cause du refus nommée).

Ce qui reste d'un lot supplanté n'est donc pas sa version : c'est son
**complément mesuré**. Et le complément ne se trouve pas en comparant des
intentions — il se trouve en mutant l'arbre fusionné et en regardant quels
témoins tombent. Ici : *2 des miens, 0 des six de `dev`*.

> **Devant un lot supplanté, la question n'est pas « qui avait raison ? » mais
> « que mon arbre mesure-t-il que le leur ne mesure pas ? »** — et elle se
> répond par une mutation, jamais par une relecture de diff.

Détail : `tasks/realtime-sync-audit-2026-11-29-20906.md` § Second addendum.
