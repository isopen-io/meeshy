## 2026-12-08 : La taille d'un objet posé sur une scène suit une loi partagée, sans plafond (#22967)

**Statut** : Accepté (PR #23002, chantier #22411).

**Contexte** : le porteur a demandé le 2026-12-08 que tout objet posé sur une scène se zoome : sticker, GIF, média, lien, publication, réel, story. Le relevé du même jour montrait trois règles différentes.
- iOS (`SceneObjectScalePolicy`) n'a aucun plafond et arrête la réduction à un plancher.
- Android suit la règle d'iOS.
- Le web bornait encore l'échelle de 0,3 à 4 (`apps/web/src/lib/stories/studio-pose.ts`).

Le même objet ne pouvait donc pas atteindre la même taille selon l'appareil de l'auteur.

**Décisions** :

- **Une seule loi, dans `packages/shared/utils/scene-object-scale.ts`**, que le web consomme. Swift et Kotlin en sont des miroirs, avec les mêmes opérations dans le même ordre.
- **Agrandir n'a aucun plafond.** La seule garde est une échelle finie et strictement positive.
- **Réduire s'arrête quand le plus petit côté rendu vaut 5 pixels de la scène de référence 1080 × 1920.** Le plancher ne dépend pas de l'écran de l'auteur : la même échelle donne la même taille chez le lecteur, dans la vignette et dans l'export.
- **Le plancher est une règle du GESTE, jamais de la lecture.** Le lecteur, la carte, l'export et un brouillon relu passent par `sanitizedSceneObjectScale`, qui ne borne rien. Une échelle nulle, négative ou non finie y redevient 1, parce qu'aucun geste ne la produit.
- **Le média de fond n'est pas un objet posé.** Son pincement relève du cadrage et garde ses bornes 0,3 à 4 (`SCENE_BACKGROUND_SCALE_RANGE`).
- **Les vecteurs sont écrits à la main d'après la règle Swift**, jamais générés en exécutant la loi TS (`fixtures/scene-object-scale/`). Les générer depuis la loi ne prouverait que la loi contre elle-même.

**Conséquences** :

- Le studio web applique la loi : `clampPose` assainit, `committedPose` applique le plancher selon le côté de l'objet (`apps/web/src/lib/stories/studio-object-side.ts`). Sa borne 0,3 à 4 a disparu.
- Une ancienne story n'est pas touchée : une échelle déjà écrite se lit telle quelle, et aucune n'est réécrite.
- Les miroirs Swift et Kotlin rejouent les vecteurs partagés (#23045) : `SceneObjectScaleVectorTests` (MeeshySDK) et `SceneObjectScaleVectorParityTest` (`:core:model`). Le rejeu Kotlin a trouvé trois écarts, corrigés dans le même lot : l'échelle de départ n'était pas assainie dans `settled`, un côté non mesurable laissait encore réduire, et `settledBackground` manquait.
- Le zoom à la LECTURE (pincer ou tenir un objet pour le voir en grand, la story en pause) est un autre lot : #23000.
