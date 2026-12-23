# Web : ce que le service worker précache, et ce qu'un premier visiteur télécharge (#25664, ligne 1)

Mesuré le 2026-12-22 en session cloud. Avant : `dev` à `1fd4848d5bd`. Après : la branche `claude/web-sw-precache-socle-hors-ligne` fusionnée avec `dev` `6cdb0620702` (D-269).

## Matériel et charge

- Conteneur Linux, 4 vCPU Intel Xeon 2,30 GHz, 15 Go ; Chromium 1243 (`/opt/pw-browsers/chromium-1243/chrome-linux64/chrome`) piloté par Playwright 1.65, sans bridage réseau ni CPU.
- Construction par défaut (`bun run build`, données de fixtures, variante A avec service worker).
- Serveur statique local qui sert `dist` comme une construction sans prérendu (`/` et toute adresse inconnue rendent `index.html`, la coquille), `/assets/*` en `immutable`, `/api/*` en 503. **En production, nginx sert la landing prérendue sur `/`, qui n'inscrit pas le worker** : le chemin anonyme réel est `/login`, `/join/…`, mesuré à côté.
- Octets = corps servis par le serveur (bruts), et leur gzip -9 recalculé fichier par fichier ; une requête servie depuis un cache du navigateur n'atteint pas le serveur et ne compte pas.

## Commandes

```bash
cd apps/web && bun run build
node ../../.amsf/benchmarks/web-precache-socle/manifeste.mjs dist
node ../../.amsf/benchmarks/web-precache-socle/premier-visiteur.mjs dist /
node ../../.amsf/benchmarks/web-precache-socle/premier-visiteur.mjs dist /login
node scripts/check-precache.mjs --navigateur   # le gate : plafonds, administration, fil rouvert hors ligne
```

## Avant / après

| mesure | avant | après |
|---|---|---|
| entrées du manifeste de précache | 2 145 | **555** |
| dont scripts | 2 019 (sur 2 027) | **488** |
| octets précachés, bruts | 16 302 Ko | **3 263 Ko** |
| octets précachés, gzip -9 | 5 034 Ko | **1 130 Ko** |
| chunks `admin-*.js` précachés | 61 (852 Ko bruts) | **1 (1,2 Ko)** — `lib/api/admin.ts`, le rôle du lecteur, que la ligne de liste importe pour tout membre ; aucun écran d'administration |
| premier visiteur de `/`, 30 s : requêtes | 2 170 | **748** |
| premier visiteur de `/`, 30 s : octets bruts (gzip) | 16 765 Ko (5 174) | **4 515 Ko (1 579)** |
| premier visiteur de `/login`, 30 s : octets bruts (gzip) | 16 774 Ko (5 176) | **4 587 Ko (1 607)** |
| premier visiteur, chunks `admin-*.js` téléchargés | 61 | **1** (le même 1,2 Ko) |

Avant la fusion avec `6cdb0620702`, la même branche mesurait 547 entrées et 1 131 Ko gzip : l'écart vient de `dev`, pas du lot.

Le hors-ligne : `check-precache.mjs --navigateur` ouvre un fil comme PREMIÈRE page d'un lecteur, vide le cache HTTP, coupe le réseau et recharge : le composeur se monte (« fil /c/c-amina rouvert hors ligne : OUI », quatre passages, dont un sur l'arbre fusionné). Mutations jouées : sans le réchauffage du code chargé avant le contrôle du worker, ou sans l'agrandissement du tampon Resource Timing, le même gate rend « NON ».

## Seuil

Le manifeste est déterministe pour un arbre donné : `budgets.json › precache` le plafonne (572 entrées, 1 165 Ko gzip -9, mesure + 3 %), lu par `apps/web/scripts/check-precache.mjs` dans le gate et en CI. Le premier visiteur dépend du temps (30 s) et du poste : il ne pose pas de seuil.
