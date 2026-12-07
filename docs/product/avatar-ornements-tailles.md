# Ce que porte un avatar : tailles et placement

Planche de design du lot #22621 (2026-12-07). Elle montre la cible ; l'état des tâches vit dans les issues (#22621 web et loi, #22622 iOS, #22623 Android, #22624 bannières).

## La règle

Une seule loi dimensionne ce qu'un avatar porte : `resolveAvatarAdornments` (`packages/shared/utils/avatar-adornments.ts`). Les valeurs de référence pour iOS et Android sont dans `packages/shared/design/appearance/avatar-adornments-fixtures.json`.

1. **Tout se mesure sur l'empreinte de l'avatar**, jamais sur le visage peint. L'empreinte ne change pas quand on change de décoration : une liste d'avatars reste alignée.
2. **Les badges sont une couche à part, posée au-dessus de la décoration** : anneau de story, filet, contour animé, halo, cadre illustré fixe ou animé. Ils ne rétrécissent pas avec le visage et ne passent pas sous un film.
3. **Chaque badge a un plancher de lisibilité** et n'apparaît qu'à partir de la taille où il se lit.
4. **Au-delà de 56, la croissance est amortie** (pente 0,45) : sur un grand avatar, les badges restent des accessoires.
5. **La hiérarchie tient à toutes les tailles** : point de présence < cercle ≤ humeur.

## Seuils d'apparition

| Empreinte | Ce qui se pose |
|---|---|
| 20 à 27 | présence, humeur |
| 28 à 35 | + cercle |
| 36 à 39 | + batterie (sans niveau chiffré), téléphone injoignable |
| 40 et plus | + orbite « en écoute » |
| 48 et plus | + niveau chiffré dans la batterie |

## Tailles calculées par la loi (px = pt = dp)

| Empreinte | Liseré | Présence | Humeur | Cercle | Batterie | Téléphone | Orbite |
|---|---|---|---|---|---|---|---|
| 22 | 1,5 | 6 | 12 | — | — | — | — |
| 28 | 1,5 | 7,3 | 14 | 14 | — | — | — |
| 32 | 1,5 | 8,3 | 14 | 14 | — | — | — |
| 36 | 1,5 | 9,4 | 15,1 | 14 | 18 × 8,6 | 12 | — |
| 40 | 2 | 10,4 | 16,8 | 14,4 | 18,4 × 8,8 | 12 | 8 pt |
| 44 | 2 | 11,4 | 18,5 | 15,8 | 20,2 × 9,6 | 13,2 | 8 pt |
| 48 | 2 | 12,5 | 20,2 | 17,3 | 22,1 × 10,5 + niveau | 14,4 | 8 pt |
| 52 | 2,5 | 13,5 | 21,8 | 18,7 | 23,9 × 11,4 + niveau | 15,6 | 9 pt |
| 56 | 2,5 | 14,6 | 23,5 | 20,2 | 25,8 × 12,3 + niveau | 16,8 | 10 pt |
| 64 | 2,5 | 15,5 | 25 | 21,5 | 27,4 × 13,1 + niveau | 17,9 | 10 pt |
| 84 | 3 | 17,8 | 28,8 | 24,7 | 31,6 × 15 + niveau | 20,6 | 12 pt |
| 90 | 3 | 18,5 | 29,9 | 25,7 | 32,8 × 15,6 + niveau | 21,4 | 12 pt |
| 96 | 3 | 19,2 | 31,1 | 26,6 | 34 × 16,2 + niveau | 22 | 13 pt |
| 112 | 3 | 21,1 | 34,1 | 29,2 | 34 × 16,2 + niveau | 22 | 14 pt |
| 160 | 3 | 26,7 | 43,2 | 30 | 34 × 16,2 + niveau | 22 | 14 pt |

Ce tableau se recalcule depuis la loi ; en cas d'écart, la loi a raison.

## Placement

- **Présence** (ou humeur, qui la remplace) : bas, côté fin de ligne, centrée sur le cercle de l'empreinte à 45°.
- **Cercle de proximité** : bas, côté début de ligne, même ancrage.
- **Batterie ou téléphone injoignable** : haut, côté début de ligne, en léger débord.
- **Orbite « en écoute »** : autour de l'avatar, au-delà de l'anneau de story et de tout ce que la décoration peint.

## Vues

Colonnes : nu, anneau de story, filet, contour animé, halo (Lottie), cadre illustré portée 1,4, cadre illustré portée 1,2, cadre + story, cadre + humeur.

Petites tailles (36, 44, 52) :

![Tailles 36, 44 et 52](avatar-ornements-tailles/tailles-36-44-52.png)

Tailles 44 et 88 :

![Tailles 44 et 88](avatar-ornements-tailles/tailles-44-88.png)

Cadres illustrés animés à 160 :

![Décorations à 160](avatar-ornements-tailles/decorations-160.png)

Limites de ces captures : les films des cadres illustrés ne sont visibles qu'à 160 (aux petites tailles, le budget d'animations simultanées de la galerie ne les joue pas), et à 160 les colonnes de la galerie se chevauchent — c'est la mise en page de la galerie, pas le rendu en application.
