# Cycle 255 — mon correctif de témoin vidait le cache d'un voisin (#23493)

**Date** : 2026-12-12 · **Branche** : `claude/exciting-planck-vlzxx9` ·
**Issue** : #23493 · **Milestone** : #282 ·
**Instruit par** : #23487 (dont ce lot répare la régression), la leçon
`une-correction-systemique-se-mesure-sur-ce-qu-elle-prend-aux-voisins.md` — que j'ai
écrite cette nuit et que ce lot a violée —, #21431, #23488

## Comment ce cycle a choisi son lot

Le run `e037746d` — premier commit portant les six lots de la nuit — rend **24 jobs sur
25 terminés et UN seul rouge** : `Tests · web`, 40 536 verts, 1 rouge. Et le témoin rouge
n'est pas celui de #23487, qui passe : c'en est un AUTRE.

```
(fail) les quatre états > CACHE D’ABORD — une liste en cache, même PÉRIMÉE et relue
       en fond, se peint à la PREMIÈRE image, sans squelette
       (apps/web/src/routes/starred-messages.test.tsx:118)
```

## Le défaut, et la preuve qu'il est à moi

| run | sha | ce témoin |
|---|---|---|
| 48919150867 | `618edfbb` | **pass** (144.93 ms) |
| 48923907462 | `5796ff46` | **pass** (147.82 ms) |
| 48932033606 | `e037746d` | **FAIL** — premier commit portant mon `sessionStore.setState()` |

Mécanisme, mesuré dans le dépôt : `appQueryClient` **s'abonne à `sessionStore` et vide
TOUT le cache** à chaque changement d'identité (`lib/api/query-client.ts:342` →
`client.clear()`). Mon correctif de #23487 posait la session dans le CORPS du témoin **et
ne restaurait rien** : le magasin restait authentifié sur `u-moi` pour **tous les fichiers
suivants du processus**. Pas une fenêtre — un état permanent.

> **J'ai écrit cette nuit la leçon qui interdit ce geste**, puis j'ai corrigé un témoin en
> écrivant un singleton partagé sans le rendre. **Écrire une règle ne l'applique pas au
> lot qui l'écrit** : une règle fraîchement formulée se sent acquise, alors qu'elle n'a
> pas encore d'habitude pour la porter. Détail :
> `tasks/lessons/2026-12-12-ecrire-une-regle-ne-l-applique-pas-au-lot-qui-l-ecrit.md`.

## Le correctif, et ce qu'il NE ferme pas

L'écriture vit au **BORD du fichier** (`beforeAll`) et se **rend** (`afterAll`).

| mesure | résultat |
|---|---|
| sans la restitution (l'état d'avant) | un fichier voisin voit `authenticated` — **la fuite** |
| avec | `anonymous`, comme avant le fichier |
| les deux témoins ensemble, **dans les deux ordres** | 18 pass, 0 fail |
| la sabotage `status: 'guest'` d'un voisin | toujours attrapée — 1 pass |

**Et le doc-comment DIT ce qui reste ouvert** : les deux transitions d'identité que ce
témoin provoque vident encore le cache partagé, donc un fichier qui ensemence
`appQueryClient` et CHEVAUCHE celui-ci reste exposé (#21431). Fermer la classe demande un
cliquet, pas un épinglage de plus — **#23488**. Un correctif qui se présente comme complet
est pire qu'un correctif borné.

## Ce que ce run a confirmé par ailleurs

**Tous les jobs précédemment rouges sont VERTS** sur `e037746d` :

| job | était | est |
|---|---|---|
| `gateway · tranche 3/3` | mort à l'étape apt, 0 témoin joué | **vert** — 1 155 suites, 16 165 témoins |
| `gateway · tranche 2/3` | cliquet de budget | **vert** |
| `Tests · shared` | ma régression de cliquet | **vert** |
| `gardes navigateur · tranche 2` | `check-story-scene` | **vert** |

Ce dernier donne une mesure gratuite à **#23491** : l'échec est **intermittent** (rouge
sur `5796ff46`, vert sur `e037746d`, et aucun lot entre les deux ne touche les stories ni
le clavier). 1 sur 2 est un taux, pas un verdict — consigné sur l'issue, avec l'interdit
de corriger sur cette base.

## Le compte de la nuit

Trois des sept lots de cette session corrigent mes propres lots de la même session : un
diagnostic faux (#23487 ← #23475), une régression de forme (#23490 ← #23474), et celle-ci
(#23493 ← #23487). **Chacune trouvée par le verdict de CI suivant, jamais par moi.**

> Quand le seul détecteur d'erreur disponible est « fusionner et voir », le taux d'erreur
> observé n'est pas celui qu'on commet : c'est celui qu'une boucle d'une demi-heure laisse
> passer. C'est l'argument le plus concret pour **#23473**, et il ne vient pas d'une
> statistique sur les runs mais de trois corrections dans une nuit.
