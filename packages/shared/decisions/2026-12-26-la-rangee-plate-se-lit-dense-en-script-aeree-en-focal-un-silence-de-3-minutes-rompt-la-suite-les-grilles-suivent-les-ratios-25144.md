## 2026-12-26 : La rangée plate se lit dense en Script et aérée en Focal, un silence de 3 minutes rompt la suite, les grilles de médias suivent les ratios (#25144)

**Statut** : Accepté. Décision du porteur du 2026-12-20 (commentaire de #25144), bornes arrêtées le 2026-12-26. Les trois lois et leurs vecteurs sont livrés dans `packages/shared`. Les clients suivent : #26598 (iOS), #26599 (web), #26600 (Android).

### Contexte

Trois cotes de la rangée plate vivaient en dur, plateforme par plateforme :

- la **rupture du regroupement** ne regardait que le jour (même auteur, même jour) : une conversation reprise trois heures plus tard restait une seule suite ;
- le **rythme vertical** n'avait qu'un jeu de cotes, les cotes denses du resserrement du 2026-12-19 (`053cccb6eb`), servies à Script comme à Focal : rien ne distinguait les deux lectures ;
- les **grilles de médias** avaient des hauteurs fixes (180 pour une paire, 240 au-delà) et, sur Android, des cases carrées : une photo prise en paysage était rognée quelle que soit sa forme.

### Décision

Trois fonctions pures, un fichier de vecteurs chacune (`fixtures/reading-modes/*.vectors.json`), rejouées par le web, iOS et Android. Les vecteurs de la rupture et du rythme sont écrits à la main ; ceux des grilles le sont par un oracle Python indépendant de la loi, versionné à côté d'eux (`media-grid-oracle.py` : `check` les rejoue, `write` réécrit chaque attendu depuis son entrée). Aucun n'est généré en exécutant la loi :

1. **Rupture** : `message-grouping.ts`. Une rangée continue la suite quand c'est le même auteur identifié, sans avis système, le même jour du lecteur, et que `later.atMs − earlier.atMs < GROUP_SILENCE_WINDOW_MS` (180 000). La borne est exclue : trois minutes pile rompent. L'écart se mesure de voisin à voisin, jamais depuis la tête de suite, en millisecondes ENTIÈRES (179 999,6 ms tient, comme sur iOS qui arrondit avant de comparer) ; un écart négatif (horloge en avance) ne rompt pas, à toute amplitude (−200 s comme −5 s). Le décalage du lecteur est en minutes, entier ou non (+330 pour l'Inde), tant que le calendrier n'a pas d'heure d'été. La Rivière délègue sa propre rupture à `continuesGroup` ; un expéditeur sans identifiant ne groupe jamais (vecteur `un-expediteur-sans-identifiant-ne-groupe-jamais`).
2. **Rythme** : `row-rhythm.ts`. `rowRhythm(density)` rend la marge verticale d'une rangée, l'air ajouté en tête de suite et le retour de la ligne de drapeaux : **Script 2 · 4 · 2 pt**, **Focal 3 · 8 · 3 pt**. L'œil mesure 4 / 6 pt entre deux rangées d'une suite et 8 / 14 pt entre deux suites. Script garde les COTES du resserrement de #24725 et #24827 (2 · 4 · 2), donc les gardes qui les épinglent restent vraies ; le RENDU du web change pourtant, parce que le souffle de tête s'ADDITIONNE désormais au pas, comme sur iOS : une tête de suite y prend 6 px en haut (4 avant), et deux suites sont séparées de 8 px (6 avant). L'écart ne se lit que sur le web, que le resserrement avait réglé au plus juste.
3. **Grilles** : `media-grid.ts`. `mediaGridLayout({ width, ratios, spacing })` rend les cases d'une grille de 2 à 4 pièces, ou `null` (une seule pièce, aucune, une largeur nulle, négative ou illisible). Précondition de l'appelant : `0 ≤ interstice < largeur`. Le ratio de chaque pièce est borné entre 0,6 et 1,8, et vaut 4/3 quand il est inconnu. Une paire est une rangée justifiée, jamais plus basse que 0,3 × la largeur. Trois pièces : un héros à gauche (60 % de la largeur utile, au moins 0,55 × la largeur de haut) et deux cases empilées. Quatre pièces et plus : deux rangées justifiées de deux, chacune entre 0,3 et 0,5 × la largeur. Le solo garde ses lois.
4. **Mes messages** (par plateforme, sans loi partagée) : en rangée plate, un liseré de 2,5 pt au bord de tête, à l'accent de la conversation, continu sur toute ma suite, décoratif pour les lecteurs d'écran. L'opacité 0,7 d'un envoi en cours (#25133) reste.

### Alternatives écartées

- **Plancher de paire à 0,5 × la largeur** (premier jet) : deux paysages 4:3 étaient rognés en carrés (150 de haut à 300 de large, contre 111,75 au ratio). Le plancher passe à 0,3 ; il ne s'applique qu'aux paires dont la somme des rapports dépasse 298 ÷ 90 (≈ 3,31) : deux panoramas de 1,8 touchent 90 de haut (contre 82,78 au ratio), deux rapports de 1,75 aussi (contre 85,14).
- **Fenêtre mesurée depuis la tête de suite** : un échange suivi pendant huit minutes se couperait en son milieu. De voisin à voisin, un échange continu reste une suite.
- **Garder un seul rythme** (l'état d'avant) : rien ne distingue alors les deux lectures. **Aérer les deux** : Script perdrait des messages à l'écran, alors que c'est sa raison d'être.
- **Un repère par bulle** : en rangée plate il n'y a ni bulle ni côté, c'est la raison du liseré.

### Conséquences

- `FocalScrollPerspective` (iOS, Android) ne vit qu'en Focal : il lit le rythme `focal`, et `FOCAL_METRICS.glassVerticalInset` (2) ne dépasse pas la marge de Script (2), donc ni celle de Focal (3). Le web ne lit pas le rythme dans sa scène : son élection (`reading-mode/scene.ts`) mesure le DOM, et la rangée lit `rowRhythmOf(mode)` pour ses marges.
- Les miroirs natifs ne se génèrent pas : ils rejouent les vecteurs. Un cas ajouté au fichier de vecteurs est rejoué partout sans rien écrire d'autre.
- L'interstice d'une grille est de 2 pt/px/dp (la valeur par défaut de la loi) sur le web, sur iOS et dans la rangée plate d'Android ; **la bulle d'Android garde son interstice de 4 dp** (`MeeshySpacing.xs`, `BubbleAttachmentBuilder.kt`, qui compte `(252 − 4) / 2`), que la loi accepte comme interstice personnalisé. Écart consigné : #26619.
- Les constantes web comparées au Swift par `scripts/check-curve.mjs` suivent le Swift, littéral pour littéral.
