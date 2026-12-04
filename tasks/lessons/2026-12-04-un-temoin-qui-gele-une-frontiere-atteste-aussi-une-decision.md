## Un témoin qui gèle une frontière atteste aussi une DÉCISION — et peut donc devenir menteur

**Date** : 2026-12-04 · **Lot** : #20721 (suite de #20717) · **Correction du porteur**

### Ce qui s'est passé

Le lot #20717 a fermé la LECTURE d'une publication et laissé derrière un témoin :

```
it('laisse le verdict d’INTERACTION hors de ce lot', …)
```

Son commentaire disait : « l'asymétrie *voir ⊇ interagir* (décision 2026-07-08)
n'est pas touchée […] y ajouter la séparation ferait payer deux lectures aux deux
chemins chauds du dépôt ». Le témoin était VERT, son code JUSTE, sa mesure de coût
exacte.

Le porteur l'a retourné : « On ne réagit que sur ce qu'on peut voir. » La porte
« réagir à un commentaire » était grande ouverte à un lecteur bloqué par l'auteur
du post, et mon témoin **certifiait que c'était volontaire**.

### Pourquoi c'était faux, alors que rien dans le témoin n'était faux

Un témoin qui GÈLE une frontière affirme **deux** choses :

1. que le code la respecte — **vérifiable**, et c'était vérifié ;
2. qu'elle **doit** exister — **une décision**, que le témoin n'a pas qualité pour
   prendre.

J'avais déduit la seconde de la première, par un raisonnement de coût. Or un coût
ne décide jamais d'une règle d'accès : il décide d'une IMPLÉMENTATION. La bonne
conclusion de ma mesure était « la règle ne peut pas vivre dans `canUserInteractWithPost` »,
et je l'ai écrite « la règle ne doit pas exister ».

Quand la décision tombe, un tel témoin ne devient pas faux — il devient **menteur** :
il continue d'attester une décision abrogée, et le prochain lot qui lit la suite y
voit une frontière arbitrée.

### La règle que je m'applique

**Avant d'écrire un témoin qui gèle une frontière, dire laquelle de ses deux
affirmations je suis en mesure de faire.**

- Si je peux seulement mesurer que le code la respecte : le témoin décrit
  l'IMPLÉMENTATION, son nom le dit (« ne lit, par lui-même, aucun blocage ») et son
  commentaire nomme la contrainte qui l'y force.
- Si j'affirme qu'elle DOIT exister : il me faut une décision écrite — une issue
  `décision-produit`, un fichier de `decisions/`, une directive. Faute de quoi je
  n'écris pas le témoin : j'ouvre l'issue.
- **Un argument de COÛT ne fonde jamais la seconde affirmation.** Il oriente vers
  l'endroit où poser la règle, jamais vers son absence.

### Corollaire, trouvé dans le même lot

L'endroit où une règle peut vivre se détermine en **énumérant les appelants du
verdict** qui la porterait, pas en raisonnant sur son sens. `canUserInteractWithThread`
en a quatre, dont deux sont des chemins de RETRAIT que le porteur veut laisser
ouverts : c'est cette énumération — pas une intuition de conception — qui a montré
que la règle appartient à la loi des auteurs du fil. Les deux emplacements rendent le
même verdict sur le cas nominal et **divergent exactement sur l'exemption**.
