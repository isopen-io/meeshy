## Une cause peut avoir DEUX symptômes, gardés par deux gates que rien ne relie — et l'énumération se fait sur la CAUSE, jamais sur le symptôme par lequel on l'a trouvée

**Date** : 2026-12-05 · **Lot** : #21993 (clôture du cycle 236) · **Trouvé par** :
une prédiction fausse — j'avais annoncé que la tranche 2 rougirait seule, et la
tranche 1 est tombée d'abord.

### Le fait

Une rangée d'actions de carte porte **six cibles de 44 px et cinq écarts de
8 px** — 304 px — dans un conteneur plus étroit, à 320 px de large. J'ai trouvé
le défaut par `check-profile.mjs` (tranche 2), qui le rend ainsi :

```
/u/ — chaque contrôle s'atteint et fait 44 de haut
  — [{"nom":"Imager","ok":false,"par":"main#contenu…","hauteur":44}]
```

J'ai ouvert l'issue sur ce constat : *« la sixième action d'une carte de
publication de profil est hors d'atteinte »*. Vrai, mesuré, et **sous-estimé
d'un facteur six**. `check-phone-frame.mjs` (tranche 1), que je n'avais pas
joué, rend du MÊME défaut :

```
check-phone-frame : 5 échec(s)
  ✗ /feed · /feeds/post/post-mine · /me/bookmarks · /mood/post-mine · /post/post-mine
    @ 320×568 : défile de côté (9 px de trop) — coupable : button…
```

Dont `/feed`, l'écran principal du produit.

### La règle

**Un débordement a deux symptômes, et ils ne se ressemblent pas :**

| symptôme | ce qu'on voit | le gate qui l'attrape |
|---|---|---|
| la cible sort de la zone hittable | un bouton peint, annoncé, **inerte** | `check-profile` (atteignabilité) |
| le conteneur prend la largeur du contenu | la **page glisse de côté** | `check-phone-frame` (débordement) |

Lequel des deux se manifeste dépend de l'ancêtre qui clippe, pas de la cause.
Rien ne relie les deux gates : noms différents, tranches différentes,
vocabulaires différents (« s'atteint » / « défile de côté »).

> **L'énumération d'un défaut se fait sur sa CAUSE, jamais sur le symptôme par
> lequel on l'a rencontré.** La question n'est pas « où ai-je vu ça ? » mais
> **« cette cause peut-elle se manifester AUTREMENT, et qui garderait cet
> autre symptôme ? »**. Chercher le second symptôme rendait cinq routes d'un
> coup ; chercher le premier n'a rendu que celle où je regardais.

### C'est la leçon 261, et je l'ai citée le matin pour la commettre l'après-midi

La 261 dit qu'une énumération porte DEUX affirmations — « ces sites l'ont » et
« ce sont LES sites » — et que seule la première est vérifiée. Je l'ai citée
dans deux documents de ce cycle, puis j'ai ouvert une issue dont le titre
énumérait un site.

**Ce qui rend la rechute instructive n'est pas l'oubli, c'est le MÉCANISME :**
la 261 se formule en termes de *types de contenu* et de *résolveurs* (« ce
Prisme gouverne-t-il un autre type de contenu ? »), et ce vocabulaire ne
déclenche rien devant un défaut de MISE EN PAGE. Une leçon énoncée dans le
vocabulaire d'un domaine ne se transpose pas d'elle-même à un autre domaine —
elle doit être réécrite dans le vocabulaire du domaine où elle doit mordre.
C'est ce que fait ce fichier.

### Le corollaire opérationnel, et il est cher

Le périmètre de RECETTE d'un correctif suit l'énumération. Tant que l'issue
nommait une vue, sa recette était « rejouer `check-profile` » ; elle est
désormais « rejouer `check-profile` ET `check-phone-frame`, plus
`check-feed-disc` et `check-floating-clearance` puisque la carte est partagée ».
**Un périmètre sous-estimé ne produit pas un correctif incomplet : il produit un
correctif qu'on croit vérifié.**

### Et la prédiction fausse valait mieux que pas de prédiction

J'avais écrit, avant que la CI rende : *« la tranche 2 sera rouge pour #21993,
les sept autres passeront »*. La tranche 1 est tombée d'abord. Une prédiction
nommée et datée se fait réfuter en une ligne de journal ; une intuition tue ne
se fait jamais réfuter, et laisse l'erreur en place. **Prédire le verdict d'un
gate avant de le lire est le moyen le moins cher de mesurer ce qu'on a compris
de travers.**
