## L'image d'aperçu d'une personne se compose au niveau Public, derrière le drapeau de la carte nommée (#19396)

Chantier #18857, planche `Apercu-Lien.dc.html` § 1 et § 4.

- `GET /api/v1/people/:username/og.png` (`?theme=dark`) compose un PNG 1200 × 630 : avatar (sinon initiales), nom, pseudo, ville d'un cercle PUBLIC, bio, adresse courte, QR du profil, orbes à la couleur d'accent (`profileAccentColor`, sinon l'accent calculé `authorAccentColor`).
- `PersonOgCard` est la liste FERMÉE de ce que l'image montre. Ni présence, ni pays, ni fuseau, ni ville d'un autre cercle, ni langues (aucune loi d'accès Public posée pour elles : suivi). L'avatar vient du stockage par sa clé, jamais d'une adresse.
- L'empreinte (`personOgVersion`) couvre la carte entière : un changement de bio, de nom, d'avatar, d'accent ou de ville Public donne un autre ETag ; le PNG est gardé sous `og-images/people/<id>/<empreinte>.png` (`createKeyedPngCache`, partagé avec l'image des contenus).
- Même loi que la page : drapeau `PERSON_UNFURL_NAMED_CARD` éteint ⇒ 302 vers l'image de marque SANS lire `User` ; pseudo inconnu, compte désactivé / supprimé / inactif, caché de la recherche ⇒ le MÊME 404. La fiche est relue à chaque requête.
- La page `/people/:username/og` annonce cette image en `og:image` (1200 × 630) dès que le drapeau est allumé — la bannière et l'avatar ne sont plus l'image de la carte. Tant que la décision #19193 n'est pas prise, les robots ne voient aucun changement.
