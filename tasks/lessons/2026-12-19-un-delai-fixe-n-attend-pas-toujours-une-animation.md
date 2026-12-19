## Un délai fixe n'attend pas toujours une animation — on l'AJOUTE avant de le remplacer (cycle 309, #24609)

**Date** : 2026-12-19 · **Issue** : #24609 · **Cycle** : 309

### Le fait

Le critère de fin de #24609 dit : *« un `waitForTimeout` fixe posé pour laisser
l'animation finir est remplacé par `auRepos`, jamais rallongé »*. Trois délais du
lot répondaient à cette description, et l'un d'eux s'appelait même `settled` :

```js
const settled = async (page) => {
  await page.waitForSelector(DISC);
  await pause(page, 260);     // ← remplacé par auRepos(page)
  return face(page);
};
```

Mesuré : `check-feed-disc` passe de **220 invariants verts** à **ROUGE** —
`[data-feed-card]` n'apparaît plus de tout le budget (30 s), sur un arbre dont la
seule différence est cette ligne. Les deux autres remplacements
(`check-join-first-screen`, `check-long-message`) sont restés verts.

### Pourquoi

Un délai est **opaque sur ce qu'il attend**. Celui-ci couvrait deux faits à la
fois : la fin d'une animation, et l'arrivée d'une vue. `auRepos` répond
exactement au premier — et rend la main *immédiatement* quand rien n'anime, ce
qui est son mérite. Le second fait n'était attendu par personne d'autre, donc il
a disparu avec la pause.

> **Un délai qui tient deux promesses n'en déclare aucune.** Son nom —
> `settled`, « posé » — nommait la promesse qu'on croyait remplacer, pas celle
> qui comptait.

### La règle

Devant un délai fixe à côté d'une mesure :

1. **Ajouter** la mise au repos, garder le délai, et faire tourner le gate ;
2. ne **retirer** le délai que si l'on peut dire ce qu'il attendait d'autre — et
   le prouver en rejouant le gate sans lui.

L'ordre importe : l'ajout ne peut rien casser (la mise au repos ne fait
qu'attendre), le retrait le peut. Dans ce lot, l'ajout seul aurait suffi aux
trois, et seul le gate rejoué a distingué les cas.

### Ce qui l'a attrapé

Le gate lui-même, joué dans un vrai navigateur, **et le rejeu de la version de
`dev` du même fichier** — c'est lui qui a tranché « mon lot » contre « l'arbre »
en une commande, sans rien supposer.
