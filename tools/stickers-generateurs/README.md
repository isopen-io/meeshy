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
