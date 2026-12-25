# Les générateurs du catalogue de stickers (#22813)

Les dessins de `apps/web/public/stickers/catalogue/svg/` sont produits par du code. Ce dossier garde ce code, et non ses sorties : ni planches, ni SVG, ni films, ni WebP. Sans lui, on ne peut pas corriger un sticker.

`familles.json` relie chaque dossier du catalogue à son générateur. Le témoin `apps/web/scripts/stickers-generateurs.test.ts` rougit dans trois cas :
- un dossier du catalogue n'est pas déclaré ;
- un générateur déclaré manque ;
- un dossier sans générateur ne dit pas pourquoi.

| statut | ce qu'il veut dire |
|---|---|
| `sources` | le code est ici ; il écrit des planches, que la découpe et la normalisation transforment en SVG du catalogue |
| `atelier-v6` | le code vit encore dans l'atelier V6 du fil iOS, hors dépôt (#23804) |
| `gele` | des archives servies telles quelles, jamais régénérées |

## Les familles

| dossier | générateur | lancer (voir le README de la famille) |
|---|---|---|
| `fait-main` | `fait-main/` : plume, pinceau, bombe, craie, tampon ; 21 styles de texte | `node build.mjs`, puis `node film.cjs <planche>` |
| `instants` | `nets/` : les 390 Instants nets (65 types × 6 habillages), texte converti en tracés par opentype.js | `node build.mjs` |
| `monde-reel` | `nets/build2.mjs` : objets, animaux, scènes | `node build2.mjs` |
| `nouveau-trait` | `nouveau-trait/` : Mee et Meo redessinés par le moteur fait main | `node sheet2.mjs 6 transparent 300`, puis `film.cjs` et `cut.py` |
| `animes` | `animes/generateur/` : animés par morceaux, comptes à rebours, trajets, duos | copier dans `nets/`, puis `node build3.mjs` |
| `moqueurs` | `moqueurs/generateur/` : 478 moqueurs, net et fait main, dans 7 langues | voir `moqueurs/README.md` (`node build-mq.mjs`) |
| `moqueurs-dessins` | `moqueurs-dessins/` : les 45 illustrés | `node catalog.mjs`, puis `node sheet.mjs` |
| `instants-recettes` | les échelles exactes des pictogrammes des Instants (#23131) | `node recettes.mjs` |

Dépendances : Node 22, `opentype.js@2`, `@phosphor-icons/core@2` (pictogrammes MIT, à remplacer : #22812), Playwright et ffmpeg pour les films. Les polices sont les Google Fonts sous licence OFL que liste chaque `page.mjs` ou `kit.mjs`. Elles ne sont pas copiées ici.

**Ce qui manque encore pour régénérer le catalogue à l'identique en une commande** (la suite de #22813) :
- les chemins de travail écrits en dur (`/tmp/hm`, `/tmp/mfm`, `/home/user/stk-canvas`) ;
- l'étape qui découpe les planches en un SVG par sticker et normalise chaque fichier (texte en tracés, CSS élagué, métadonnées C2PA retirées). Cette étape vivait dans un conteneur de session et n'a pas été conservée : elle se réécrit.

## Un sticker s'ouvre sur son dessin complet (#26368)

Une `<img>` de SVG démarre ses animations au temps zéro. Un geste qui part de l'invisible (un tampon qui claque, un tag qui surgit, un trait qui se trace) donnait donc une case vide à chaque affichage. La garde `apps/web/scripts/check-sticker-first-image.mjs` rend chaque dessin tel qu'il s'ouvre puis au repos, et refuse une première image qui couvre moins de 70 % du repos, un repos vide, ou un trait caché au repos.

Un générateur qui produit un tel dessin se corrige à la source quand c'est possible. Sinon :

```
cd apps/web
node scripts/check-sticker-first-image.mjs --write     # avance le départ de chaque animation refusée (`--all` : celles en attente aussi)
bun scripts/catalogue-films.ts --only <dossier> --ids <noms>   # retourne les films des dessins changés
bun scripts/catalogue-instants.ts && bun scripts/sticker-rescale/run.ts
node ../../tools/stickers-generateurs/cadre/mesure.mjs --index
cd ../../packages/shared && bun run compose:sticker-pack-covers && bun run generate:sticker-packs --baseline origin/dev
```

Un dessin SANS film voyage en WebP 512, rendu sur la chaîne gravée dans `apps/web/scripts/sticker-webp/catalogue-webp.json` (un Mac). Le corriger demande cette chaîne : d'ici là il est nommé dans `apps/web/scripts/sticker-first-image-pending.json`, liste qui ne peut que raccourcir.
