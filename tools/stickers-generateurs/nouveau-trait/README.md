# Mee et Meo « fait main » — proposition du 2026-12-07

Les deux colibris redessinés avec le moteur fait main (`../fait-main/kit.mjs`) : corps au pinceau,
bec-aiguille expressif, ailes floues qui battent. 41 scènes animées (boucle 2,25 s, 18 images à 8 i/s).

- `bird.mjs` : le personnage paramétrable (yeux, bec, sourcils, crête up/flat/fire, ailes, pattes, déformation sx/sy/fat, teinte).
- `scenes.mjs` : les 41 scènes + sémantique (id, titre, perso, humeur, catégorie, mots-clés).
- `page.mjs` : CSS des animations propres à Mee/Meo, planche HTML.
- `sheet.mjs` → `film.cjs` → `cut.py` : planche, filmage Playwright, découpe en WebP par sticker (ffmpeg).
- `model.mjs` : planche d'expressions. `gen.py` : artboard du canvas.
- `catalog.json` : les métadonnées.

Poids : SVG+CSS 7 Ko gzip en médiane (max 12 Ko). Canvas : https://claude.ai/artifact/4sXmm1T45J5SoafVxaKQZe
Chemins `/tmp/mfm` à adapter.

## Trois rendus (2026-12-08)
`bird.mjs` exporte `mode('pinceau' | 'cartoon' | 'synthese')` : le même dessin, trois rendus.
- pinceau : trait à pression (moteur fait main) ; cartoon : trait net uniforme, aplats, ombre franche ;
- synthese : modelé en dégradés, reflets, ailes translucides, gorge irisée, bec noir, ombre portée.
`scenes.mjs` choisit le rendu par catégorie (comic → cartoon, caricatures → synthese, émotions → pinceau) ;
chaque sticker porte son champ `rendu`. `compare.mjs` rend 4 scènes dans les 3 rendus (`globalThis.FORCE_MODE`).

## Lot 2 (2026-12-08) : en action, rendu « net »
`mode('net')` : contour lisse d'épaisseur constante, volume en dégradé doux, aucun tremblé.
`scenes2.mjs` : 42 scènes (bagarres, bouderies, jalousie, tristesse, départs/bagages, soins et compassion,
petites attentions, amour, coquin suggestif). `catalog-lot2.json` : leurs métadonnées.
`node sheet2.mjs 6 transparent 300` puis `film.cjs` et `cut.py <frames> ids2.json 6 300`.
