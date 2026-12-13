# Instants nets (V3) : générateur vectoriel

390 Instants (65 types en 10 familles, 6 habillages chacun), dessinés en SVG sans filtre ni police embarquée.

- `kit.mjs` : polices (opentype.js, texte converti en tracés), palettes, gabarit autocollant.
- `skins.mjs` : 32 habillages (widget, billet, plaque, cadran, cassette, carte d'embarquement...).
- `types.mjs` : les 65 types avec donnée source, humeur, mots-clés et textes d'exemple.
- `build.mjs` : écrit `out/nets-<famille>.svg` (6 colonnes, tuile 240), `out/nets-scene.svg` et `out/catalog.json`.
- `boards.py <octets gzip>` : écrit les planches du canvas (scène et discussion, trois catalogues).
- `shot.cjs` : captures de contrôle.

Dépendances : `npm i opentype.js@2.0.0 @phosphor-icons/core@2.1.1` (pictogrammes Phosphor, licence MIT, à remplacer par des dessins maison avant livraison).

Limites de l'hébergeur du canvas : un SVG envoyé comme asset est plafonné à 2 Mo et perd ses balises `<style>` et d'animation. D'où une planche par famille et un mouvement appliqué en CSS par la planche.

## Monde réel (objets, animaux, situations)

414 stickers : 54 objets rendus en six manières (324), 8 animaux en 6 humeurs (48), 30 situations légendées, 12 tuiles de preuve.

- `draw.mjs` : formes en points, six manières (aplat, trait, papier, bombe, craie, néon) plus `cartoon` pour les personnages.
- `objects.mjs` : les 54 objets, chacun avec humeur et mots-clés.
- `animals.mjs` : têtes par humeur et corps par pose.
- `scenes.mjs` : les 30 situations (personnage, objets, légende, humeur, mots-clés).
- `build2.mjs` : écrit `out/obj-*.svg` et `out/objects.json`. `boards2.py` : écrit les planches `Reel*.dc.html`.
