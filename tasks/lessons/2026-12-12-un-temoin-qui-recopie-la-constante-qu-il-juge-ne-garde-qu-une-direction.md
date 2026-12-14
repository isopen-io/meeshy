## Un témoin qui recopie la constante qu'il juge ne garde qu'UNE direction (2026-12-12, #23429)

#23429 remplace un prédicat par son contraire : au lieu de reconnaître les
refus qui autorisent un geste, on reconnaît les refus qui PROUVENT qu'il est
inutile. Le jeu de preuve est une constante de trois codes, et le témoin du lot
l'exerçait dans les deux sens apparents :

```ts
const REFUS_SANS_PREUVE = ['RATE_LIMIT_EXCEEDED', 'INTERNAL', 'VALIDATION_ERROR', …];
const REFUS_QUI_PROUVE  = ['CALL_ENDED', 'CALL_NOT_FOUND', 'CALL_NOT_ACTIVE'];
```

Mesuré par un audit adversarial, sur quatre mutations :

| mutation de la production | verdict |
|---|---|
| revenir au prédicat d'avant (le défaut) | **4 rouges** ✓ |
| jeu de preuve VIDE | **5 rouges** ✓ |
| jeu de preuve **ÉLARGI** de trois codes que la passerelle rend réellement | **28 verts, 0 rouge** ✗ |

La troisième mutation est celle qui ROUVRE le défaut : un code mal classé
« preuve » fait renoncer au geste alors qu'il y avait quelque chose à faire.
Et rien ne la voyait, pour une raison structurelle : **la liste du témoin est
la même liste que la production.** Elle n'est pas importée — elle est recopiée,
ce qui a l'air plus sûr — mais elle est recopiée depuis le code qu'elle juge,
donc elle n'exerce que ce que le code affirme déjà.

> **Un témoin qui énumère les cas d'une constante garde le sens « ces cas-là
> sont bien traités ». Il ne garde JAMAIS « il n'y en a pas d'autres ».** Les
> deux sens sont des propriétés différentes, et le second est celui qui se perd
> en silence quand quelqu'un élargit la constante de bonne foi.

Le garde-fou qui l'attrape ne part pas de la constante mais de **l'autre côté
du contrat** : la liste des codes que le producteur PEUT rendre, relevée chez
lui, avec l'exigence que chacun — hors du jeu de preuve — tombe du bon côté.
Élargir le jeu fait alors rougir autant de témoins que de codes déplacés, ce
qui est exactement le but : un déplacement se décide, il ne se glisse pas.

> Même famille que la leçon 261 (« une énumération porte DEUX affirmations »),
> vue depuis l'instrument : quand l'énumération est dans un TÉMOIN, la seconde
> affirmation — « ce sont les seuls » — n'est pas seulement non vérifiée, elle
> est **invérifiable par construction** tant que la liste vient du code jugé.
