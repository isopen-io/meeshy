# Workflow « rail de sections des vues complexes » (#21605)

`meeshy-vues-rail-de-sections.js` tient à jour la liste des vues complexes de Meeshy et les aligne sur un principe : sous la barre de recherche, un rail de puces à défilement horizontal liste les sections ; « Tout », première puce et état par défaut, les affiche toutes ; une puce n'affiche que sa section. La planche `docs/product/vues-complexes-vue-finale.md` fait foi sur ce résumé.

Il ne réécrit ni l'audit ni la livraison : ces étapes sont celles de `meeshy-conformite-vues` (#17311), appelé sur la planche.

## Ce qu'il fait

| Étape | Ce qui sort |
|---|---|
| Inventorier | par plateforme, les écrans qui empilent trois sections ou plus, ou portent déjà onglets, filtres ou rail |
| Rapprocher | une ligne par vue, quel que soit son nom sur chaque client, marquée si la planche la décrit déjà |
| Qualifier | par vue : sections, puces, verdict (`s-applique`, `ne-s-applique-pas`, `a-trancher`), puis contradiction du verdict sous deux ou trois angles (usage, code, planche) ; un verdict réfuté par la moitié des contradicteurs devient `a-trancher` |
| Planche | ce que la planche doit ajouter, retirer ou corriger, et les questions pour le porteur ; le workflow n'écrit pas la planche |
| Aligner | `meeshy-conformite-vues` sur la planche, en `audit` ou en `livrer` |

## Les modes

- `inventaire` : s'arrête après « Planche ». Environ 5 agents, plus 1 à 4 par vue. N'écrit rien.
- `audit` (défaut) : ajoute l'audit de conformité de la planche. N'écrit rien, ni dans le dépôt ni sur GitHub.
- `livrer` : ajoute issues, développement, PR et fusion, selon `meeshy-conformite-vues`. **Refusé tant qu'une vue qualifiée manque à la planche** : on met la planche à jour, le porteur la valide, on relance.

## Lancer

Premier passage, pour voir la liste et les questions :

```json
{ "mode": "inventaire" }
```

Audit des trois vues de la maquette Amis, par famille :

```json
{ "mode": "audit", "seulement": ["Amis", "Mes amis", "Mes cercles"], "grain": "famille" }
```

Livraison, une fois la planche validée :

```json
{ "mode": "livrer", "chantier": 21605, "milestone": 306,
  "attribution": "Co-Authored-By: …\nClaude-Session: …" }
```

Arguments : `mode`, `plateformes` (défaut `["ios","web","android"]`, la première est la référence), `planche`, `seulement` et `sauter` (noms de vues), `votes` (1 à 3 contradicteurs, défaut 2), `consignes`. Transmis tels quels à `meeshy-conformite-vues` : `grain`, `seulementLots`, `sauterLots`, `chantier`, `milestone`, `attribution`, `enTetePr`, `date`, `run`, `base`, `devPar`, `maxFix`.

## Limites

- L'inventaire lit le code par recherches ciblées : un écran qu'aucun indice ne signale peut manquer. Les répertoires non parcourus sont dits dans le journal du passage.
- Les limites de `meeshy-conformite-vues` valent ici : ni Xcode ni SDK Android dans le conteneur, la preuve de compilation est la CI de la PR.
- Le résultat est daté. L'état vivant reste dans les issues.
