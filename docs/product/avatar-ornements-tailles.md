# Ce que porte un avatar, et la bannière qui l'accompagne : tailles et placement

Planche de design du lot #22621 (2026-12-07). Elle montre la cible ; l'état des tâches vit dans les issues (#22621 web et loi, #22622 iOS, #22623 Android, #22624 bannières).

Deux lois, une par objet : `resolveAvatarAdornments` pour ce qu'un avatar porte, `resolveEntityBanner` pour la bannière d'une personne, d'une communauté ou d'une conversation. Le web les appelle ; iOS et Android en lisent un miroir **généré**, jamais écrit à la main.

## La règle

Une seule loi dimensionne ce qu'un avatar porte : `resolveAvatarAdornments` (`packages/shared/utils/avatar-adornments.ts`). Ses miroirs sont `AvatarAdornments.swift` (`packages/MeeshySDK/Sources/MeeshySDK/Appearance/`) et `AvatarAdornments.kt` (`apps/android/core/model/…/avatar/`), et les valeurs de référence rejouées par les trois clients sont dans `packages/shared/design/appearance/avatar-adornments-fixtures.json`.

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

- **Présence** : bas, côté fin de ligne, centrée sur le cercle de l'empreinte à 45°.
- **Humeur**, qui remplace la présence : même coin. Son angle bas, côté fin, déborde l'empreinte de 6 % de l'échelle perçue (`mood.overhang`) : elle se pose dans le coin, pas sur le cercle.
- **Cercle de proximité** : bas, côté début de ligne, même ancrage.
- **Batterie ou téléphone injoignable** : haut, côté début de ligne, en léger débord.
- **Orbite « en écoute »** : autour de l'avatar, au-delà de l'anneau de story et de tout ce que la décoration peint.

## Vues des ornements

Colonnes : nu, anneau de story, filet, contour animé, halo (Lottie), cadre illustré portée 1,4, cadre illustré portée 1,2, cadre + story, cadre + humeur.

Petites tailles (36, 44, 52) :

![Tailles 36, 44 et 52](avatar-ornements-tailles/tailles-36-44-52.png)

Tailles 44 et 88 :

![Tailles 44 et 88](avatar-ornements-tailles/tailles-44-88.png)

Cadres illustrés animés à 160 :

![Décorations à 160](avatar-ornements-tailles/decorations-160.png)

Limites de ces captures : les films des cadres illustrés ne sont visibles qu'à 160 (aux petites tailles, le budget d'animations simultanées de la galerie ne les joue pas), et à 160 les colonnes de la galerie se chevauchent — c'est la mise en page de la galerie, pas le rendu en application.

## Bannières

Une bannière d'entité s'affiche **au ratio où elle se recadre** : 3:1 (`EntityImageFormat`, 1500 × 500). Avant ce lot, chaque écran du web avait sa hauteur (44, 48, 76, 96, 104, 120, 132, 150, 190, mesurées sur `3ca946695b`) et la même image était rognée différemment d'une vue à l'autre.

La loi est `resolveEntityBanner({ surface, width, avatar })` (`packages/shared/utils/entity-banner.ts`) : hauteur = largeur ÷ 3, bornée par la surface. Le plancher garde la bannière lisible dans une carte étroite ; le plafond l'empêche d'écraser le contenu sur un grand écran.

| Surface | Où | Plancher | Plafond |
|---|---|---|---|
| `ribbon` | ruban en tête d'une LIGNE de liste (vue amis) | 44 | 44 |
| `strip` | en-tête d'une petite carte d'entité (suggestion d'ami) | 44 | 64 |
| `link` | carte de profil, de groupe ou de lien dans une conversation | 64 | 96 |
| `card` | bannière en bloc d'une fiche (profil, communauté, invitation, réglages) | 96 | 176 |
| `hero` | héros du kit (K27 / K28) | 318 | 318 |

Hauteurs calculées par la loi (px = pt = dp) :

| Largeur | ribbon | strip | link | card | hero |
|---|---|---|---|---|---|
| 160 | 44 | 53,3 | 64 | 96 | 318 |
| 168 | 44 | 56 | 64 | 96 | 318 |
| 252 | 44 | 64 | 84 | 96 | 318 |
| 300 | 44 | 64 | 96 | 100 | 318 |
| 320 | 44 | 64 | 96 | 106,7 | 318 |
| 358 | 44 | 64 | 96 | 119,3 | 318 |
| 390 | 44 | 64 | 96 | 130 | 318 |
| 430 | 44 | 64 | 96 | 143,3 | 318 |
| 640 | 44 | 64 | 96 | 176 | 318 |
| 1024 | 44 | 64 | 96 | 176 | 318 |

**L'avatar qui chevauche une bannière y mord de la MOITIÉ de son empreinte** (`avatarOverlap`) : 44 → 22, 56 → 28, 72 → 36, 80 → 40, 90 → 45, 96 → 48. Le centre de l'avatar tombe sur le bord bas de la bannière, quelle que soit sa taille ; les badges de l'avatar, eux, restent ceux de la loi des ornements.

Les trois hauteurs du kit K27 (barre 96, carte 130, héros 318) ne sont pas une seconde table : ce sont trois points de cette loi (plancher de `card`, `card` à 390, `hero`), et un témoin le vérifie sur les trois clients.

![Bannières par surface](avatar-ornements-tailles/bannieres-surfaces.png)

## Ce qui tient dans la durée

La cohérence ne repose pas sur la discipline de celui qui écrit un écran, mais sur quatre mécanismes qui rougissent à sa place.

1. **Les miroirs natifs sont générés.** `bun run avatar-adornments:generate` et `bun run entity-banner:generate` (`packages/shared`) écrivent le Swift, le Kotlin et les valeurs de référence depuis l'objet de la loi. Un gabarit qui cite une constante inconnue, ou qui en oublie une, est refusé. Un témoin compare les fichiers du dépôt au rendu : un miroir retouché à la main, ou une loi changée sans régénérer, rougit (`packages/shared/__tests__/*-mirrors.test.ts`).
2. **Les trois clients rejouent les mêmes valeurs.** vitest, Swift Testing et JUnit lisent le même fichier de cas (131 pour les ornements, 143 pour les bannières, au 2026-12-07). Une divergence d'arrondi ou de formule entre deux plateformes tombe sur le cas qui la montre.
3. **Les hôtes sont DÉRIVÉS, pas listés.** Sur chaque client, une garde de source trouve tout fichier qui pose un badge sur un avatar ou peint une bannière (par ce qu'il rend, pas par une liste tenue à la main) et exige qu'il lise la loi, sans hauteur ni débord chiffré à côté. Un nouvel écran entre dans la garde le jour où il est écrit.
4. **Une exemption se justifie, et se périme.** Ce qui ressemble à une bannière sans en être une (aperçu de vignette, fond de carte d'humeur) est inscrit avec sa raison ; une exemption qui ne correspond plus à rien fait rougir la garde, et chaque garde a un témoin prouvant qu'elle PEUT tomber.

Changer une taille se fait donc à un seul endroit : la loi, puis `…:generate`. Tout le reste suit ou rougit.
