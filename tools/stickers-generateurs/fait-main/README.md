# Stickers « fait main » — générateur (proposition du 2026-12-07)

683 stickers animés tracés par code, sans forme géométrique : plume, pinceau, bombe, craie, tampon.

- `kit.mjs` : tracé (plume à bec large, pinceau à pression, splines), filtres (tremblé image par image, craie, tampon, découpe), animations (boucle 2,25 s, 18 images à 8 i/s).
- `styles.mjs` : 21 styles de texte, chacun accepte n'importe quel texte (`STYLES.tag('TKT', i)`).
- `doodles.mjs` : cœurs à la plume, croquis et visages au pinceau.
- `instants.mjs` : Instants pilotés par une donnée (heure, lieu, durée, distance, météo, température, saison, mois, batterie, événement, monument, combinaisons).
- `content.mjs` : 416 textes pour 19 profils, au format `texte|humeur|mots-clés[|style]`.
- `build.mjs` : assemble le catalogue et les planches HTML (`out/*.html`, `out/catalog.json`).
- `film.cjs` : filme chaque planche avec Playwright puis encode en WebP animé (ffmpeg).
- `live.mjs` : planche des contenants vides du prototype « Écris ton Instant ».
- `boards.py` : génère les planches du canvas.
- `catalog.json` : id, titre, humeur, catégorie, mots-clés, style, donnée dynamique, planche, index.

Polices : Google Fonts sous licence OFL (liste dans `page.mjs`).
Lancer : `node build.mjs && node film.cjs tags amour …` (chemins `/tmp/hm` à adapter).
