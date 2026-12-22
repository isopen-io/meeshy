# Les URL des chunks sans leur nom lisible (#25747)

Mesuré le 2026-12-22 sur `dev` à `d9618878776` (avant) et sur `claude/web-chunk-manifeste-empreinte` (après). Suite de `web-table-noms-entree.md` (#25668), qui chiffrait ce levier à −5,0 Ko sur la seule table de l'entrée. Agent performance.

## Matériel et charge

Conteneur Linux x86_64, 4 vCPU Intel Xeon 2,30 GHz, bun 1.4.4 (construction) / Node 22 (gates). Construction de production (`bun run build`, fixtures), poids gzip -9. Déterministe : deux séries complètes de chaque côté ont rendu les mêmes octets.

## Commande

```bash
cd packages/shared && bun run build
cd apps/web
for i in 1 2; do bun run build && node scripts/measure-weight.mjs --json > apres-$i.json; done
# avant : la même boucle sur origin/dev (d9618878776)
```

## Avant / après

| construction | `first_paint_gzip_9_bytes` | entrée (`index-*.js`) | précache (`sw.js`) |
|---|---|---|---|
| `dev` `d9618878776`, séries 1 et 2 | 96 655 (94,39 Ko) | 40 635 | 1 131 Ko gzip, 557 entrées |
| lot, séries 1 et 2 | **90 177 (88,06 Ko)** | **34 593** | **1 102 Ko gzip**, 557 entrées |
| `dev`, cible Capacitor (`MEESHY_TARGET=capacitor`) | 94,51 Ko | | |
| lot, cible Capacitor | **88,12 Ko** | | |

La première peinture perd **6 478 octets** (6,3 Ko) : 6 042 sur la table de l'entrée, le reste dans les imports des autres chunks critiques (`router`, `http`, `session`, `client`…), qui nommaient leurs voisins. Plus que les 5,0 Ko simulés par #25668, qui ne réécrivaient que la table.

## Ce qui ne change pas

- **Mêmes fichiers, mêmes noms** : les 2 197 fichiers de `assets/` de `dev` et leurs désignations dans le manifeste se correspondent un à un, nom sans empreinte (2 119 renommés ; entrées, workers, polices, binaires inchangés).
- **Mêmes préchargements** : les 736 appels `__vite__mapDeps` des 181 chunks à table, décodés dans les deux constructions et ramenés à leur nom par le manifeste, désignent les mêmes fichiers.
- `/chats`, `/c/c-amina` et `/story/st-video` montent sur `dist` sans erreur de page ni réponse 4xx/5xx sous `/assets/` ; `check-precache --navigateur` rouvre le fil hors ligne ; `check-shell-dist` (variante B) vert.

## Les gates gardent leur portée

- **Mutation** : 6 000 octets aléatoires ajoutés à `src/components/reader-loupe.tsx` ⇒ `measure-weight` rougit « DEPASSEMENT : « reader_loupe » 8.19 Ko > plafond 3 Ko », par son nom.
- **Manifeste périmé** : un fichier ajouté à `dist/assets/` ⇒ `measure-weight` refuse de mesurer (« manifeste de construction PÉRIMÉ »).
- Les sondes réseau retiennent toujours leur chunk : l'étage d'appel (`check-calls-stage-identity`), l'atelier des cadres (`check-calls-controls`), le moteur de scène (`check-story-scene`), un seul catalogue d'interface par langue (`check-interface-language`), le pont libsignal (`check-csp`), le relais `admin-screens` (34 écrans, `check-precache`).

## Constat hors lot

Sous la cible Capacitor, `measure-weight` rougit déjà sur `dev` (`story_reader.static_chunks` 127 > 126, `call_overlay.preload_entries` 70 > 66, `call_captions` 3,05 > 3 Ko) : les plafonds sont mesurés sur la cible web seule, et la CI ne joue que celle-ci. Le lot ne l'aggrave pas (`call_captions` y repasse sous son plafond). Suivi : #25751.

## Seuil de régression

`budgets.json › first_paint.kb` = **89** (ceil de 88,06), abaissé de 95. `budgets.json › precache.gzip_kb` = **1 136** (mesure + 3 %), abaissé de 1 165. Témoins : `vite/chunk-manifest.test.ts`, `scripts/lib/chunk-manifest.test.ts`, `vite/precache-socle.test.ts`.
