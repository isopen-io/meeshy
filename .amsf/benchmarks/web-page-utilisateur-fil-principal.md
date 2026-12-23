# Web : le fil principal sur la page d'un utilisateur (#25254)

Mesuré le 2026-12-21 sur `dev` à `e51f17e39b` (aucun fichier de `apps/web` ni de `packages/shared` ne change jusqu'à `321f917957`), par l'agent performance.

## Matériel et charge

- MacBook Pro Apple M3 Pro, 12 cœurs, 18 Go, macOS 27.0.1 ; Chromium 151.0.7922.34 (celui de Playwright, `scripts/lib/browser.mjs`).
- Processeur ralenti ÷4 par CDP (`Emulation.setCPUThrottlingRate`), gabarit 390 × 844, `deviceScaleFactor` 3, tactile.
- `dist` construit en source fixtures avec ses cartes (`bunx vite build --sourcemap`), servi sans service worker par `scripts/lib/gate-server.mjs`.
- Profil ouvert : `/u/kwame-mensah` (fixtures : trois publications, conversations partagées, « En commun »). Chaque passe est un contexte neuf : c'est la PREMIÈRE ouverture d'un profil dans la session.
- Trois gestes par passe : ouvrir le profil depuis la liste (navigation dans l'application, pas un rechargement), toucher la face « Actions », revenir à la « Vitrine ». Neuf passes par construction, médianes.
- **La machine était partagée et chargée** (moyenne de charge 17 à 32 sur 12 cœurs : simulateurs et autres sessions). Les deux constructions sont donc servies ensemble et ALTERNÉES passe par passe (`DISTS=`), dans le même navigateur : la charge pèse sur les deux. Deux séries SUCCESSIVES de sept passes, lancées plus tôt sous des charges différentes, avaient rendu 714 → 492 ms puis 941 → 629 ms à l'ouverture : seule la mesure alternée compare.

## Commande

```bash
cd packages/shared && bun run build
cd apps/web
bunx vite build --sourcemap --outDir dist-apres            # l'arbre du lot
# les cinq sources du lot rendues à leur version de dev, puis :
bunx vite build --sourcemap --outDir dist-avant
RUNS=9 DISTS=dist-avant,dist-apres TOP=12 node scripts/measure-profile-main-thread.mjs
```

« visible » : du geste à la deuxième image après que l'élément attendu est visible. « longues images » : `long-animation-frame` au-delà de 50 ms dans les 1,5 s qui suivent. « bloquant » : leur `blockingDuration` cumulée.

## Avant / après

| geste | visible (médiane) | longues images | pire image | bloquant |
|---|---|---|---|---|
| ouvrir le profil — avant | 656 ms | 4 | 132 ms | 168 ms |
| ouvrir le profil — après | **543 ms** | 3 | 115 ms | **125 ms** |
| face Actions — avant | 286 ms | 1 | 165 ms | 115 ms |
| face Actions — après | **264 ms** | 1 | 140 ms | **90 ms** |
| face Vitrine — avant | 179 ms | 1 | 100 ms | 48 ms |
| face Vitrine — après | **140 ms** | 1 | 81 ms | **31 ms** |

Séries brutes (visible, ms) — avant : ouvrir 758, 643, 695, 656, 673, 678, 654, 634, 632 · Actions 340, 277, 301, 265, 302, 334, 286, 231, 247 · Vitrine 216, 159, 175, 179, 192, 184, 195, 136, 146. Après : ouvrir 502, 457, 543, 548, 612, 582, 450, 545, 502 · Actions 197, 205, 289, 273, 248, 264, 193, 283, 332 · Vitrine 120, 121, 161, 138, 154, 152, 140, 138, 189.

La face Actions gagne peu en temps visible : son image la plus longue reste le rendu de la face elle-même (style et mise en page des rangées), où aucun poste JavaScript ne dépasse 8 ms.

## Ce qui a été trouvé et changé

| constat | coût mesuré (÷4) | changement |
|---|---|---|
| `MeeshySegmentedPages` remontait la page QUITTÉE sous une clé neuve (`out-<id>-<génération>`) pour l'animer : toute la Vitrine (cartes, textes, images) se reconstruisait dans le toucher | `BUTTON.onclick` jusqu'à 122 ms ; texte des cartes redécoupé à chaque changement de face | clé stable par page : la page quittée sort avec l'arbre qu'elle avait |
| `RichText` redécoupait son texte (neuf expressions régulières) à CHAQUE rendu ; la page se repeint à chaque requête résolue | 54 `matchAll` par geste au lieu de 27 (ouverture), 54 au lieu de 0 (face Actions) | découpage mémoïsé sur `[blocks, render, text]` |
| les dix-huit rangées de la face Actions (`preloadRelationRows`) partaient ensemble dans l'effet d'ouverture : dix-huit `import()`, chacun relisant les ~600 `<link>` du document | 61 ms inclusifs d'un seul tenant | `preloadRelationRowsWhenIdle(browserIdle)` : un `import()` lancé par moment libre, sans attendre la réponse |
| `MembershipLine` construisait un `Intl.DateTimeFormat` à chaque rendu de l'en-tête | 8,9 ms propres par ouverture | un formateur gardé par langue |

## Ce qui reste, mesuré et non changé ici

- **Le préchargeur de Vite** (`preload-helper`) : ~100 ms de temps propre et ~50 ms d'`appendChild` par première ouverture. Chaque `import()` qui porte une dépendance neuve relit TOUS les `<link>` du document (426 à l'arrivée sur la liste, 627 après le profil) et y pose ses `modulepreload`. Coût de toute l’application, pas du profil : il relève de la construction (`vite.config.ts`, `src/lib/build-preload-deps.ts`) — #25259.
- La première compilation des expressions régulières de `text-segments` (~24 ms à froid) : un coût de démarrage partagé par toute surface qui affiche du texte riche.
- `meeshy-segmented.tsx:81` (`boxOf`, ~29 ms) : la mise en page forcée au montage, que le navigateur aurait faite de toute façon avant de peindre — pas un travail en plus.

## Seuil de régression

Le banc tourne sur des fixtures (trois publications) et un processeur ralenti : ses chiffres absolus ne valent que sur cette machine. Sur l'ouverture et la Vitrine, les séries alternées ne se recouvrent presque pas (ouvrir : 632–758 avant, 450–612 après) ; sur la face Actions, elles se recouvrent. Une passe isolée ne prouve rien. Aucun seuil automatique n'est posé ; les quatre témoins `bun test` du lot gardent les mécanismes :

- `src/components/kit/meeshy-segmented.test.tsx` — la page quittée n'est pas remontée ;
- `src/components/rich-text.test.tsx` — un texte inchangé ne se redécoupe pas ;
- `src/routes/user-profile-relation-rows-preload.test.ts` — une rangée lancée par moment libre ;
- `src/routes/profile-membership-line.test.tsx` — aucun formateur reconstruit.
