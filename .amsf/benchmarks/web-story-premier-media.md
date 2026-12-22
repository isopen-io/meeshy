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
git stash && bun run build && cp -r dist dist-avant && git stash pop   # l'arbre de dev
bun run build && cp -r dist dist-apres                                   # l'arbre du lot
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
