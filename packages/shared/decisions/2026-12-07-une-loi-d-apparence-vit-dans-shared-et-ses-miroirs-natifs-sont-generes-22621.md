## 2026-12-07 : Une loi d'apparence vit dans `shared`, et ses miroirs Swift et Kotlin sont GÉNÉRÉS (#22621, #22622, #22623, #22624)

**Statut** : Accepté.

**Contexte** : la taille d'un point de présence, d'une humeur, d'une pastille de cercle, d'une batterie, d'une orbite « en écoute », et la hauteur d'une bannière étaient écrites écran par écran, sur trois clients. Mesuré avant le lot : neuf hauteurs de bannière sur le web (44, 48, 76, 96, 104, 120, 132, 150, 190) pour une image recadrée en 3:1, et des ratios de badge distincts par composant sur iOS et Android. Une loi à miroirs écrits à la main ne tient pas : chaque miroir est une énumération que rien ne garde à jour (leçon `tasks/lessons/2026-11-15-une-enumeration-corrigee-reste-une-enumeration.md`).

**Décisions** :

- **Une loi d'apparence est une fonction pure de `packages/shared/utils/`, écrite sur UN objet de constantes.** Deux existent : `resolveAvatarAdornments` (`AVATAR_ADORNMENT_LAW`, ce qu'un avatar porte, mesuré sur son EMPREINTE) et `resolveEntityBanner` (`ENTITY_BANNER_LAW`, la bannière d'une personne, d'une communauté ou d'une conversation, affichée au ratio où elle se recadre). Le web les APPELLE ; il n'a pas de miroir.
- **Les miroirs Swift et Kotlin sont générés, jamais retouchés.** `packages/shared/scripts/law-mirror-kit.ts` lit les constantes dans l'objet de la loi, les écrit dans chaque langage, et refuse un gabarit de formule qui cite une constante inconnue ou en oublie une. `bun run avatar-adornments:generate` et `bun run entity-banner:generate` écrivent `packages/MeeshySDK/Sources/MeeshySDK/Appearance/*.swift`, `apps/android/core/model/…/{avatar,banner}/*.kt` et les cas de référence `packages/shared/design/appearance/*-fixtures.json`. Un témoin vitest compare les fichiers du dépôt au rendu : il rougit sur un miroir retouché comme sur une loi changée sans régénération.
- **Les trois clients rejouent les mêmes cas.** vitest, Swift Testing et JUnit lisent le même fichier. Un écart d'arrondi ou de formule tombe sur le cas qui le montre, sans attendre une capture.
- **Un écran ne garde aucune cote à lui.** Chaque client a UN point de projection par loi (web : `lib/view/avatar-adornments.ts`, `lib/view/entity-banner.ts` ; iOS : `AvatarBadgeLayout` de MeeshyUI ; Android : `AvatarBadgeLayout` de `:core:model`), et une garde de source DÉRIVE ses hôtes par ce qu'ils rendent — jamais par une liste — pour exiger qu'ils le lisent sans hauteur ni débord chiffré à côté. Une exemption porte sa raison et rougit quand elle ne correspond plus à rien ; chaque garde a un témoin prouvant qu'elle peut tomber.
- **Une table nommée qui recoupe une loi en est une PROJECTION, vérifiée.** Les hauteurs du kit K27 (barre 96, carte 130, héros 318) restent écrites dans les trois recettes du kit, et un témoin les lit pour vérifier qu'elles sont trois points de `resolveEntityBanner`.

**Alternatives rejetées** :

- *Miroirs écrits à la main avec un test de parité par constante* (le régime de la présence) : le test garde les VALEURS, pas les FORMULES ; un plancher oublié dans un miroir passe.
- *Un fichier de tailles pré-calculées par contexte* : il fige la liste des tailles, et la première taille hors table revient à une cote locale.
- *Jetons CSS seuls* : ne servent ni Swift ni Kotlin, et ne portent ni seuil d'apparition ni ancrage.

**Conséquences** : changer une taille se fait à un endroit (la loi), suivi de `…:generate`. Ajouter une loi d'apparence = un objet de constantes, une fonction, un générateur de quarante lignes sur le kit, deux témoins natifs de rejeu. Les miroirs natifs ne sont compilés que par `ios.yml` et `android.yml` ; le Kotlin, pur, se compile aussi par `./apps/android/meeshy.sh jvm-check`.
