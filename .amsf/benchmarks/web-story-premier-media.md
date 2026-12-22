# Web : le premier média d'une story ouverte à froid (#25610)

Mesuré le 2026-12-22 sur `dev` à `be080dc29ef` (avant) et sur la branche `claude/web-story-decor-ring-lazy` (après), par l'agent performance.

## Matériel et charge

- Conteneur de session Linux, 4 vCPU Intel Xeon @ 2,30 GHz, 15 Go ; Chromium for Testing 158.0.8127.88 (`/opt/pw-browsers/chromium-1243`, résolu par `scripts/lib/browser.mjs`).
- Processeur ralenti ÷4 par CDP (`Emulation.setCPUThrottlingRate`), gabarit 390 × 844, contexte neuf par passe (aucun cache, aucun service worker).
- `dist` construit en source fixtures (`bun run build`), servi par `scripts/lib/gate-server.mjs` (HTTP/1.1, six connexions par hôte).
- Stories : `/story/st-video` (vidéo) et `/story/st-amie-2` (photo).
- **La machine était partagée et chargée** (moyenne de charge 6 à 13 sur 4 vCPU : d'autres sessions compilaient). Les deux constructions sont servies ensemble et ALTERNÉES passe par passe (`DISTS=`).

## Commande

```bash
cd packages/shared && bun run build
cd apps/web
bun run build && cp -r dist dist-avant    # sur origin/dev à be080dc29ef, avant le lot
bun run build && cp -r dist dist-apres    # sur la branche du lot
RUNS=11 DISTS=dist-avant,dist-apres node scripts/measure-story-first-media.mjs
RUNS=7 NET=4g DISTS=dist-avant,dist-apres node scripts/measure-story-first-media.mjs
```

« monté » : premier instant où un `<video>` ou un `<img>` large d'au moins 80 % du gabarit est dans le document. « octets avant » : somme des `encodedBodySize` des ressources terminées avant cet instant, document compris (tampon de Resource Timing élargi : celui par défaut s'arrête à 250 entrées, et la story en charge davantage).

## Avant / après

| story | réseau | octets avant le média | fichiers | chunk des décors avant le média | monté (médiane) |
|---|---|---|---|---|---|
| st-video — avant | local | 2 689,0 Ko | 449 | 11/11 | 3 859 ms |
| st-video — après | local | **2 023,5 Ko** | 447 | **0/11** | 3 362 ms |
| st-amie-2 — avant | local | 2 689,0 Ko | 449 | 11/11 | 3 502 ms |
| st-amie-2 — après | local | **2 023,5 Ko** | 447 | **0/11** | 3 061 ms |
| st-video — avant | 4G émulée | 3 039,2 Ko | 489 | 7/7 | 6 549 ms |
| st-video — après | 4G émulée | **2 373,8 Ko** | 488 | **0/7** | 6 632 ms |
| st-amie-2 — avant | 4G émulée | 3 039,2 Ko | 489 | 7/7 | 6 512 ms |
| st-amie-2 — après | 4G émulée | **2 373,8 Ko** | 488 | **0/7** | 6 274 ms |

Séries brutes (monté, ms, réseau local, 11 passes) — st-video avant : 2772, 2580, 3469, 3859, 4039, 2604, 4264, 4564, 5568, 4614, 2851 · après : 2581, 2859, 2493, 3985, 2730, 3362, 4602, 3914, 3698, 4391, 2420. st-amie-2 avant : 3400, 3303, 3117, 3502, 3100, 3915, 4405, 5098, 4529, 3527, 2322 · après : 2473, 3061, 2582, 2654, 4300, 3983, 5069, 5705, 3841, 2974, 2580.

**Ce qui est prouvé** : 665 Ko de moins avant le premier média (−25 % en local, −22 % en 4G), et le chunk des dessins de décor n'est plus jamais chargé avant lui. **Ce qui ne l'est pas** : le temps de montage. Les médianes locales baissent d'environ 450 ms, mais les séries se recouvrent largement sur cette machine chargée ; en 4G émulée les deux constructions montent en ~6,5 s. Le temps est borné par la CASCADE (~450 fichiers avant le premier média, six connexions HTTP/1.1), pas par ce chunk, qui se téléchargeait en parallèle : c'est le goulot suivant, suivi à part.

## Ce qui a été changé

| constat | changement |
|---|---|
| `author-ring.ts` importait statiquement `use-decor-designs.ts` → `resolve.ts` → `catalog.ts` (~1 Mo de JSON, 667 Ko construit), atteint par l'avatar d'auteur depuis la story, le fil, la liste et le flux | la moitié lourde passe dans `ring-design.ts`, chargé par `import()` ; l'avatar se peint sobre dans la même empreinte, le contour se pose à l'arrivée ; une fois chargé, tout avatar monté ensuite porte son contour `builtin` dès son premier rendu |
| le fond d'un fil (`use-picker.ts`) et les packs n'empruntaient à `use-decor-designs.ts` que le chargeur de contrats, et payaient le catalogue avec | `sharedContractLoader` vit dans `shared-contract-loader.ts` |

## Seuil de régression

Les octets sont déterministes pour une construction donnée ; le temps ne l'est pas sur cette machine, et aucun seuil de temps n'est posé. La règle est gardée par deux témoins `bun test` :

- `src/lib/profile-decor/decor-critical-path.test.ts` — le graphe des imports statiques de `/story`, du fil, de la liste et du flux n'atteint pas `catalog.ts` ;
- `src/components/author-ring-arrival.test.tsx` — l'avatar est sobre au premier rendu, décoré à l'arrivée des dessins, dans la même empreinte.

---

# La cascade avant le premier média (#25632)

Mesuré le 2026-12-22 sur `dev` à `47fe12ec785` (avant) et sur la branche `claude/web-story-cascade-premier-media` fusionnée avec ce même `dev` (après), par l'agent performance. Même matériel et même charge que ci-dessus (conteneur 4 vCPU, Chromium ÷4, 390 × 844, contexte neuf, constructions servies ensemble et alternées ; moyenne de charge 2,4 à 3,7).

## Commande

```bash
cd packages/shared && bun run build
cd apps/web
git checkout --detach origin/dev && bun run build && cp -r dist dist-avant
git checkout claude/web-story-cascade-premier-media && bun run build && cp -r dist dist-apres
RUNS=11 DISTS=dist-avant,dist-apres node scripts/measure-story-first-media.mjs
RUNS=7 NET=4g DISTS=dist-avant,dist-apres node scripts/measure-story-first-media.mjs
```

## Goulot

Le manifeste de construction (`bunx vite build --manifest`) répartit les 447 fichiers chargés avant le premier média de `/story/st-video` : 20 de l'entrée, **215 du graphe statique de `routes/story.tsx`**, et **206 des `import()` que la coquille lance sitôt la première peinture** — temps réel (87 chunks atteints), chrome différé et ses vingt hôtes (48), pastille de synchronisation, menus flottants, file d'envoi. Tous passent par les mêmes six connexions HTTP/1.1 que la visionneuse, et aucun ne peint un pixel sur une story.

## Avant / après

| story | réseau | octets avant le média | fichiers | monté (médiane) |
|---|---|---|---|---|
| st-video — avant | local | 2 008,9 Ko | 447 | 1 983 ms |
| st-video — après | local | **1 417,8 Ko** | **280** | 1 543 ms |
| st-amie-2 — avant | local | 2 008,9 Ko | 447 | 2 018 ms |
| st-amie-2 — après | local | **1 417,8 Ko** | **280** | 1 525 ms |
| st-video — avant | 4G émulée | 2 391,8 Ko | 498 | 6 009 ms |
| st-video — après | 4G émulée | **1 417,8 Ko** | **280** | **3 725 ms** |
| st-amie-2 — avant | 4G émulée | 2 391,8 Ko | 498 | 6 001 ms |
| st-amie-2 — après | 4G émulée | **1 417,8 Ko** | **280** | **3 701 ms** |

Séries brutes (monté, ms) — local, st-video avant : 2032, 2042, 2124, 1924, 2139, 1956, 1983, 1793, 1885, 1782, 2166 · après : 1398, 1490, 1671, 2143, 1565, 1408, 1648, 1543, 1518, 1497, 1549. st-amie-2 avant : 2018, 2618, 1935, 2132, 2215, 2337, 2192, 1997, 2011, 1746, 1844 · après : 1995, 1693, 1466, 1778, 1523, 1670, 1525, 1486, 1302, 1993, 1443. 4G, st-video avant : 5995, 6046, 5951, 5923, 6155, 6012, 6009 · après : 3725, 3747, 3771, 3699, 3736, 3705, 3693. st-amie-2 avant : 6001, 6073, 6074, 5900, 5925, 6079, 5942 · après : 3622, 3789, 3639, 3715, 3720, 3701, 3681.

**Ce qui est prouvé** : 37 % à 44 % de fichiers en moins (447 → 280 en local, 498 → 280 en 4G) et 29 % à 41 % d'octets en moins avant le premier média — déterministes. En 4G émulée, les séries ne se recouvrent plus : le plus lent des « après » (3 789 ms) est plus rapide que le plus rapide des « avant » (5 900 ms). Le temps reste une indication sur cette machine partagée.

Le travail retenu repart à la libération : sur la construction « après », le chrome différé, la file d'envoi, le temps réel et les menus commencent 22 à 30 ms après le premier média.

## Ce qui a été changé

| constat | changement |
|---|---|
| la coquille lançait temps réel, chrome différé, pastille, menus, file d'envoi et préchargement des écrans à la première peinture, en concurrence avec la scène | `lib/view/content-first.ts` : arrivée sur `/story/$post`, ces chargements attendent que le lecteur montre son contenu, sache qu'il n'en montrera pas, ou soit quitté (`use-content-shown.ts`) ; plafond 10 s ; ailleurs, rien ne change |
| `story-chrome.tsx` importait `message-blocks.tsx` (la bulle de message) pour `prismToggleLabel` | `components/prism-labels.ts`, réexporté par `message-blocks.tsx` |
| `content-removal.ts` importait la loi d'actions des messages pour une table de rôles | lue à sa source, `@meeshy/shared/utils/platform-privilege` |

Essayé et non retenu : sortir les requêtes de story de `query.ts` (`query-stories.ts`) ramenait le lecteur à 149 chunks statiques et 247 fichiers avant le média, sans gain de temps mesurable (3,73 s en 4G), mais ajoutait 185 octets gzip à l'entrée — la première peinture passait à 100,13 Ko pour un plafond de 100. Le coût vient des listes de préchargement que l'entrée porte pour chaque écran (#25259) ; suivi à part.

## Seuil de régression

Déterministe, donc gardé en CI :

- `budgets.json › on_demand_chunks.story_reader.static_chunks` = **188** (214 avant), lu par `scripts/measure-weight.mjs` : les chunks que le lecteur fait charger avant de s'exécuter, hors première peinture ;
- `src/routes/story-critical-path.test.ts` : `message-blocks.tsx` et la loi d'actions hors du graphe statique de `/story`, plafond **505** modules source (574 avant) ;
- `src/lib/view/content-first.test.tsx` : la coquille attend sur `/story/$post`, part ailleurs, part à la libération, au départ du lecteur et au plafond.

Coût : la première peinture passe de 99,78 à 99,95 Ko (`budgets.json › first_paint`, plafond 100 inchangé).
