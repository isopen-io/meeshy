# La table des noms de l'entrée et le coût d'un découpage (#25668)

Mesuré le 2026-12-22 sur `dev` à `2d2bf9a54f8` (avant) et sur `claude/web-chunk-noms-courts` (après), puis rejoué sur la branche fusionnée avec `dev` à `5b700905bd5` (arbre `apps/web` et `packages/shared` identique à `2d2bf9a54f8`). Agent performance.

## Matériel et charge

Conteneur Linux x86_64, 4 vCPU Intel Xeon 2,30 GHz, bun 1.3.14, Node 22. Construction de production (`bun run build`, fixtures), poids gzip -9. Déterministe : deux séries complètes ont rendu les mêmes octets.

## Commande

```bash
cd packages/shared && bun run build
cd apps/web
# les quatre constructions : {dev, lot} × {query-stories.ts découpé, non découpé}
# « non découpé » : les cinq importeurs de `@/lib/api/query-stories` lisent `@/lib/api/query`, qui le réexporte
git checkout origin/dev -- src/lib/build-preload-index-order.ts vite.config.ts && bun run build && node scripts/measure-weight.mjs --json
sed -i "s#'@/lib/api/query-stories'#'@/lib/api/query'#" src/lib/view/use-story-action-rail.ts src/lib/view/use-story-bookmark.ts src/routes/story.tsx src/routes/story-comment-settings.ts src/routes/story-removal.tsx
bun run build && node scripts/measure-weight.mjs --json   # rend CASCADE sur story_reader : attendu, seul first_paint est lu
git checkout HEAD -- src vite.config.ts
# puis les deux mêmes sur la branche
```

## Ce que coûte la table

Sur `dev` : l'entrée pèse 40 957 octets gzip, dont 12 171 pour la table `m.f` (981 noms : 906 scripts, 75 feuilles). Mesures faites en réécrivant la table de l'entrée construite :

| variante de la table | gain sur l'entrée |
|---|---|
| dossier `assets/` écrit une fois | 281 |
| + feuilles CSS à empreinte de 7 caractères (8 par défaut) | 59 |
| noms lisibles retirés (empreinte seule) | 5 060 |

## Avant / après

| construction | `first_paint_gzip_9_bytes` | entrée (`index-*.js`) |
|---|---|---|
| `dev` | 96 976 (94,70 Ko) | 40 957 |
| lot | **96 655 (94,39 Ko)** | 40 635 |
| `dev`, `query-stories.ts` non découpé | 96 877 | 40 858 |
| lot, `query-stories.ts` non découpé | 96 526 | 40 510 |

Le lot retire **321 octets** à la première peinture (351 sans le découpage). 38 des 186 chunks à table prennent la table factorisée, les autres gardent la forme la plus légère (`lighterPreloadIndexLists` compare les quatre formes au gzip -9).

Mêmes fichiers préchargés : les 736 appels `__vite__mapDeps` des 181 chunks à table, décodés dans les deux constructions, désignent les mêmes fichiers (noms comparés hors empreinte) ; `/chats`, `/c/c-amina` et `/story/st-video` montent sur `dist` sans erreur de page ni réponse 4xx/5xx sous `/assets/` ; `check-precache --navigateur` rouvre le fil hors ligne.

## Le coût d'un découpage

Le découpage de `query-stories.ts` crée six chunks (`query-stories`, `card-caches`, `text-segments`, `end-to-end-sealed`, `daily-gesture-limit`, `app-row-gestures`).

| | `dev` | lot |
|---|---|---|
| coût total sur l'entrée | 99 | 125 |
| les six noms seuls (retirés de la table, listes inchangées) | 74 | 68 |
| six noms pris au hasard, moyenne de 40 tirages | 67,6 | 66,5 |
| coût total si les noms lisibles étaient retirés | 75 | 83 |

Les noms coûtent un peu moins dans la table factorisée. Le coût total varie de ±25 octets selon le contexte gzip des listes, d'une construction à l'autre, sans tendance attribuable au lot.

**Le critère « moins de 30 octets par découpage » n'est pas atteignable tant que l'entrée porte une empreinte par chunk.** Une empreinte de 7 caractères base64 porte 42 bits, soit 5,25 octets que gzip ne compresse pas. Avec la ponctuation et les indices des listes, un chunk coûte au moins ~11 octets, et un découpage en crée plusieurs : six chunks coûtent 75 à 83 octets même sans aucun nom lisible.

## Écartés, avec la raison

- **Empreinte plus courte** : rolldown refuse 6 caractères (#9706).
- **Noms lisibles retirés des URL** : −5,0 Ko sur l'entrée, mais 187 motifs de `budgets.json` désignent les chunks par leur nom, et le gate de poids ne pourrait plus désigner un coupable. Suivi : #25747 (lire les noms dans un manifeste de construction).
- **Dossier par version (`assets/<build>/nom.js`), sans empreinte par fichier** : la table ne porterait plus d'empreinte, mais chaque déploiement invaliderait tous les chunks dans le cache `immutable` de nginx et le seau `meeshy-code` du worker. On gagnerait des octets une fois pour les reperdre à chaque mise en production.
- **Table hors de l'entrée** ou partagée avec le service worker : un aller-retour avant l'`import()` de la première route, ou un premier visiteur sans worker qui l'attend (#25658).
- **`modulePreload: false`** : chaque route découvrirait ses chunks niveau par niveau (#25658).

## Seuil de régression

`budgets.json › first_paint.kb` = 95 (ceil de 94,39). Le plafond n'était déjà qu'à 0,30 Ko de la mesure de `dev`, donc il ne descend pas d'un entier. `build-preload-index-order.test.ts` vérifie par exécution que la table factorisée précharge les mêmes fichiers, sous les deux formes de liste.
