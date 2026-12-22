# Les plafonds de poids tenus sous la cible Capacitor (#25751)

Mesuré le 2026-12-22 sur `dev` à `2548d6e08d6` (avant) et sur `claude/web-coque-poids-capacitor-budgets` fusionnée avec `dev` `1b939688899` (après). Suite du constat hors lot de `web-chunk-manifeste.md` (#25747). Agent performance.

## Matériel et charge

Conteneur Linux x86_64, 4 vCPU Intel Xeon 2,30 GHz, bun 1.4.4 (construction) / Node 22.23 (gates). Construction de production sur fixtures, deux cibles : web (`dist/`) et coque (`MEESHY_TARGET=capacitor`). Les chiffres sont des comptes de chunks et d'entrées de `__vite__mapDeps` lus dans la sortie construite : déterministes.

## Commande

```bash
cd packages/shared && bun run build
cd apps/web
bunx vite build --outDir dist-web && node scripts/measure-weight.mjs --dist dist-web
MEESHY_TARGET=capacitor bunx vite build --outDir dist-cap
MEESHY_TARGET=capacitor node scripts/measure-weight.mjs --dist dist-cap
# ou, d'un coup et comme la CI : node scripts/check-shell-dist.mjs
```

## Avant / après

| mesure | plafond | web avant | coque avant | web après | coque après |
|---|---|---|---|---|---|
| `story_reader.static_chunks` | 126 | 126 | **127** (rouge) | 126 | **126** |
| `call_overlay.preload_entries` | 66 (coque : 67) | 66 | **70** (rouge) | 66 | **67** |
| `call_captions` (Ko gzip -9) | 3 | | 3,05 sur `d9618878776`, sous 3 depuis #25755 | 2,48 | 2,99 |
| première peinture (octets gzip -9) | 89 Ko | | | 90 184 | 90 214 |

## Pourquoi la coque différait du web

Comparaison des deux constructions de `dev`, chunk par chunk, ramenés à leur nom par le manifeste :

- **`story_reader` +1 : `viewability`.** L'écoute des captures (`main.tsx`, branche `__SHELL__`, #10508) importait `@/lib/view/viewability` à part : Rollup en faisait une entrée à la demande, donc un chunk séparé, au lieu de le laisser dans celui de `reading-telemetry` qui l'importe déjà. Le web élague la branche, d'où l'écart. Correctif à la source : `visibleTargets` passe par `reading-telemetry`.
- **`call_overlay` +4 : `shell-call-runtime`, `shell-call`, `tap-navigation`, `open-target`.** L'écran d'appel lit la sortie audio native (`useShellRoute`) par `import('@/lib/calls/shell-call-runtime')`, qui tirait le pont d'appel entier. Correctif : le choix de sortie a son module (`lib/calls/shell-audio-route.ts`) ; reste **une** entrée, ce module lui-même, structurelle (la coque lit la route, le web n'en a pas). Plafond propre à la coque : `call_overlay.preload_entries.capacitor = 67`.

## Le trou de garde est fermé

- `check-shell-dist.mjs` passe son `dist-capacitor` à `measure-weight.mjs` sous la cible Capacitor (`shellWeightRun`) : la CI (job navigateur, tranche 3) et `bun run gate` mesurent les deux cibles sans seconde construction.
- **Mutation** : `import { bindShellCall } from '@/lib/calls/shell-call'` utilisé sous `if (__SHELL__)` dans `src/routes/story.tsx` ⇒ `check-shell-dist` rougit « CASCADE : « story_reader » fait charger 132 chunks statiques > plafond 126 » ; la même mutation sous la cible web mesure **126**, vert : c'est exactement ce que la CI ne voyait pas.
- Playwright sur le dist Capacitor : `/story/st-video` peint son média, `/c/c-amina` monte le fil, sans erreur de page ni réponse 4xx/5xx.

## Seuil de régression

`budgets.json` : `story_reader.static_chunks` = 126 sur les deux cibles ; `call_overlay.preload_entries` = 66 (web) et 67 (coque, = le plafond web + l'entrée structurelle, la marge du web étant consommée). Témoins : `scripts/lib/budget-cap.test.ts`, `scripts/check-shell-dist.test.ts`, `src/lib/calls/shell-audio-route.test.ts`, `src/routes/story-critical-path.test.ts`. Décision : D-272.
