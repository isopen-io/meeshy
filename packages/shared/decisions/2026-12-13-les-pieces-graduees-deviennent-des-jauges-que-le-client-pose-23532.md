## 2026-12-13 : Les pièces graduées d'un Instant deviennent des jauges que le client pose à la valeur écrite ; le film publié ne les porte plus (#23532)

**Date** : 2026-12-13 · **Issue** : #23532 · **Statut** : appliqué

### Contexte

Les dessins d'Instants du catalogue marquent leurs pièces graduées (`data-f` :
l'anneau d'une batterie, l'aiguille d'un compteur, la barre d'un sondage). Le
film publié d'un Instant à zones (#23796) est son film SANS donnée : le texte y
est retiré, mais la pièce restait à sa valeur d'exemple. Un thermomètre écrivait
« −2° » avec une aiguille à 38°, une batterie « 12 % » avec un anneau presque
plein.

### Décision

1. **Une jauge est une donnée du manifeste, `gauges` sur l'item**
   (`types/sticker-gauge.ts`) : l'emplacement dont elle lit la valeur (`slot`,
   une zone de l'item), une LECTURE (`nombre`, `pourcentage`, `fraction`,
   `duree` en minutes, `heure` en minutes depuis minuit, `distance` en
   kilomètres), des bornes (`min`, `max`, `log` pour une échelle
   logarithmique, `invert` quand elle se remplit à mesure que la valeur
   baisse), une fraction bornée (`floor`, `ceil`), la matrice du dessin et une
   à quatre pièces : `arc`, `barre`, `aiguille`, `bouton` (posé au bout d'une
   pièce précédente). Une peinture est une couleur ou un dégradé posé sur la
   boîte de la forme ; des `bands` la changent selon la fraction (la pile
   rougit sous 20 %).
2. **Le client pose la pièce, le film ne la porte plus.** C'est un écart
   assumé avec le texte de l'issue, qui gardait la pièce nommée dans le film
   publié : un film Lottie ne se déforme pas à la valeur d'un texte saisi sans
   réécrire son arbre, et le client peint déjà le texte des zones par-dessus.
   La jauge se peint SOUS ces textes, à la valeur que la zone écrit : celle de
   l'expéditeur, sinon le texte par défaut. Un texte qui ne dit aucune valeur
   (« bientôt ») ne pose rien. La loi est une : `stickerGaugeValue`,
   `stickerGaugeFraction`, `stickerGaugeShapes`, miroir Swift
   `StickerValueGauge+Value.swift` et `StickerValueGauge+Shapes.swift` (le nom `StickerGauge` est déjà le gabarit de taille du SDK, #22875), vecteurs écrits
   à la main dans `fixtures/sticker-gauge/`. L'heure se lit par la loi des
   aiguilles d'un cadran (`catalogueInstantClockTime`, 12 heures comprises).
3. **La lecture est indulgente** (`readStickerGauges`, `StickerValueGauge.read`) :
   une jauge d'un genre inconnu, ou qui lit un emplacement sans zone, se
   retire sans refuser le manifeste ; au plus deux par item.
4. **Le relevé décrit la jauge, une fois.** `apps/web/scripts/catalogue-instants.ts`
   relève dans Chromium la pièce graduée (géométrie, matrice, peinture,
   opacité) et lui associe sa lecture (`scripts/catalogue-instants/gauge.ts`,
   `GAUGE_READINGS`, un dessin par ligne). Une lecture n'entre que si le texte
   d'exemple, lu ainsi, pose la pièce là où le dessin la montre, à 5 % de sa
   course près. Le film sans donnée d'un dessin à jauge n'a plus sa pièce
   (`blank.ts`) ; `catalogueInstantGauges` passe la jauge sur la toile de 512
   (matrice agrandie, clé `ligne1`), et `zonedCatalogueGauges` ARRÊTE la
   génération si une jauge du relevé ne passe pas : aucun dessin ne se publie
   sans sa pièce.
5. **Les bornes sont des conventions, une par dessin**, choisies pour
   reproduire le dessin d'exemple : pourcentage de 0 à 100 (batteries,
   énergies, jauges, progressions, sondage, itinéraire) ; fraction (listes,
   anneau de progression) ; battements 0 à 180 ; écran 0 à 120 et 0 à 360
   minutes ; série et flamme 0 à 30 ; indices 0 à 140 et 0 à 10 ; pages 0 à
   380 ; pas 0 à 10 000 et 0 à 28 ; ressenti −10 à 40 ; minuteurs 30 minutes,
   cuisine 60 et 50 minutes, pomodoro 50 minutes, sommeil 500 minutes, mode 22
   minutes ; arrivée 36 minutes et réponse 10 minutes, retournées ; compte à
   rebours 0 à 30 jours retourné ; soleil de 5 h à 19 h ; distance de 100 m à
   10 000 km en échelle logarithmique.

### Conséquences

- 49 dessins portent une jauge ; 47 entrent dans onze packs d'Instants, qui
  changent de version (l'ancienne reste servie, `retained.json`). Les deux
  cadrans de minuteur et de pomodoro n'écrivent pas par zones : seul le chemin
  natif d'iOS les pose, depuis le relevé.
- Neuf pièces graduées ne suivent aucune valeur écrite et restent dans leur
  dessin : minuteur-barre, maree-jauge, sommeil-anneau, boisson-anneau,
  musique-lecteur, episode-lecteur, lecture-anneau, appel-lecteur, colis-barre.
- Un client livré ignore `gauges` et joue le film sans la pièce : le texte
  reste juste, la pièce manque. Les clients qui jouent `films-instants/` (iOS
  depuis #23591) reçoivent le lecteur de jauge dans le même lot.
- Android n'a pas encore de lecteur de zones : il recevra les jauges avec lui.
- Une pièce d'un genre nouveau s'ajoute au schéma, au miroir Swift et aux
  vecteurs ; un client qui ne la connaît pas retire la jauge, il ne refuse pas
  le pack.
