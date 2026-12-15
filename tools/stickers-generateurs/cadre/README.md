# Le cadre d'un film de sticker (#23999)

Un sticker animé ne sort jamais de son cadre (demande du porteur du 2026-12-15).

`mesure.mjs` relève, dans Chromium, ce qu'un film Lottie dessine HORS de sa toile : la toile est agrandie trois
fois, le film décalé au centre par un calque nul parent, chaque image rendue par lottie-web, et la boîte de tout
pixel visible relevée image par image, en fraction de la toile (0..1 = dedans).

```
node tools/stickers-generateurs/cadre/mesure.mjs <liste.json> <sortie.json>
# liste  = [{ "id": "...", "file": "/chemin/absolu/x.lottie" }]
# sortie = [{ id, file, frames, box: [x0, y0, x1, y1], out: images qui débordent }]
```

Mesuré le 2026-12-15 : 52 films de Mee, Meo et Mee & Meo (sur 264) et 183 films du catalogue (sur 2 427) dessinent
hors de leur toile — un train qui traverse, une pluie qui tombe d'en haut, un avion qui entre, un bras levé.
lottie-android coupe à la toile (`clipToCompositionBounds`), le web aussi (le SVG de lottie-web) ; iOS ne coupait
pas, et le dépassement se dessinait par-dessus la bulle. `StickerFilmPlayer` coupe désormais à son cadre.

Un film ne se corrige pas en données : le profil de publication (`PUBLICATION_STICKER_FILM_BOUNDS`) n'admet ni
précomposition, ni masque, ni calque parent, et un redimensionnement déplacerait les zones de texte des Instants.
Redessiner les films dont le dépassement porte le sens (un bras, une tête) est une décision de dessin.
