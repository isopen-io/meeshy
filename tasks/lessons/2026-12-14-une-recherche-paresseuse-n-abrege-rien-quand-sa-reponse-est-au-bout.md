## Une recherche PARESSEUSE n'abrège rien quand sa réponse est au BOUT de la liste (#23960)

**Date** : 2026-12-14 · **Issue** : #23960 · **PR** : #23961

### Le fait

`dev` était rouge sur un seul témoin de `packages/shared` :
`sticker-text-layout.vectors.test.ts` tombait en `TestTimeoutError` à 30 s.

En lisant l'oracle du témoin, un défaut SAUTE AUX YEUX — il cherche le plus long
début qui tienne ainsi :

```ts
Array.from({ length: parts.length - 1 }, (_, i) => parts.length - 1 - i)
  .map((length) => fit(`${kept(length)}${ellipsis}`, zone))   // ← ÉAGER
  .find((candidate) => candidate !== null);
```

`.map()` évalue **toutes** les longueurs pour que `.find()` n'en garde qu'une,
là où le code de production boucle et sort au premier (`for … return`). Sur un
texte de 60 grappes, 59 appels de `fit()` au lieu d'un. J'ai attribué les 11,6 s
à cette gourmandise, corrigé, et mesuré :

| | passe 1 | passe 2 |
|---|---|---|
| avant (`.map().find()`) | 12 326 ms | 12 335 ms |
| après (`reduce` + `??`) | 10 789 ms | 10 407 ms |

**14 %.** Le témoin restait très au-delà de ce que la CI lui laissait.

### Pourquoi c'était faux

La paresse ne paie que si la réponse arrive **TÔT**. Ici la recherche descend du
début le plus LONG au plus COURT, et un texte qui ne tient pas ne tient, par
construction, qu'à un début **COURT** : la réponse est au BOUT de la séquence.
Rendre la recherche paresseuse économise donc les deux ou trois longueurs qui
suivent la bonne — jamais les cinquante qui la précèdent.

> **Le coût d'une recherche est fixé par l'ENDROIT où se trouve sa réponse, pas
> par le fait qu'elle s'arrête en la trouvant.**

Et l'erreur de méthode, qui est la vraie leçon : **une inefficacité qu'on sait
NOMMER n'est pas une preuve qu'elle est LE coût.** `.map().find()` est un motif
qui a un nom, un remède connu et l'air d'une cause ; c'est exactement ce qui le
rend attrayant. La mesure de la répartition — faite seulement APRÈS — a dit
autre chose en une minute :

| appel | 1 004 cas |
|---|---|
| oracle `definition.layout` | 10 475 ms |
| oracle `definition.fit` | 726 ms |
| `layoutStickerText` + `fitStickerText` | **257 ms** |

### Le second piège, qui attendait derrière

Ce tableau dit aussi que **le témoin ne mesurait pas la lenteur d'une feature :
il payait sa propre RÉFÉRENCE.** Le code de production coûte 0,26 s là où
l'oracle en coûte 10,5. Lire le rouge comme « la mise en page des stickers est
lente » aurait envoyé optimiser `layoutStickerText` — déjà quarante fois plus
rapide que ce qui le juge.

Le dépôt traite une lenteur comme un BUG (§ *Performance* des treize
dimensions), ce qui est juste ; encore faut-il savoir **de qui** est la lenteur.
Un oracle naïf est naïf EXPRÈS — c'est sa naïveté qui le rend digne de foi,
puisque c'est lui qui dit ce que la production doit rendre. L'optimiser est donc
le mauvais axe : ce qui était faux, c'était son PLAFOND, posé à 30 s sans
regarder ce que la CI ajoute (`--coverage` seul : × 1,53 ; avec la contention
des workers : × 3,8, soit ≈ 40 s attendues).

### La règle que j'en tire

1. **Mesurer la RÉPARTITION avant d'attribuer un coût**, même — surtout — quand
   un coupable plausible est déjà sous les yeux. Le profilage qui a tranché a
   coûté une minute ; l'hypothèse a coûté un correctif et deux mesures.
2. Devant une recherche linéaire lente, demander **où est sa réponse** avant de
   la rendre paresseuse. Au bout ⇒ la paresse ne sauvera rien, et il faut soit
   changer d'algorithme, soit admettre le coût.
3. Devant un témoin lent, demander **qui est lent : le code jugé, ou le juge ?**
   Si c'est le juge, le plafond est le sujet, et il se pose sur une mesure du
   facteur de la CI — jamais sur un chiffre rond.

### Ce qui distingue ce lot de #23923

#23923 disait « ne rougit plus sous la charge du runner, **sans relâcher son
plafond** » : là-bas le plafond de 30 ms ÉTAIT la propriété gardée (un rendu
reste sous 30 ms), donc l'élargir aurait retiré le témoin. Ici le plafond est un
**mur d'horloge** sur un témoin de conformité — la loi gardée reste « le code de
production rend exactement ce que la définition dit » —, et le porter à 120 s ne
relâche rien. **Avant de refuser d'élargir un plafond, demander s'il est la
propriété ou seulement la patience.**
