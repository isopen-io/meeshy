# Meeshy Android - CLAUDE.md

> ## ⛔ Aucune feature sans issue — règle de démarrage (directive 2026-08-26)
> **Avant d'écrire la première ligne d'une feature, d'une amélioration ou d'un correctif non trivial**, ouvrir (ou retrouver) son **issue** dans `isopen-io/meeshy`, la placer dans un **milestone précis** (nommé par le résultat attendu, avec échéance) et l'inscrire au projet « Meeshy — pilotage » (https://github.com/orgs/isopen-io/projects/1) avec `Status = In Progress`. Le commit qui livre la ferme (`Closes #n`) avec sa preuve (gate, mesure, PR). **Une tâche sans issue n'existe pas ; un travail sans milestone n'est pas planifié.** Ce qu'on découvre en chemin (dette, dimension non mûre, suivi) devient une issue à son tour — jamais une ligne dans un fichier ou une page. Détail : § « Pilotage du développement » du `CLAUDE.md` racine.

> ## 🟢 CE CHANTIER EST DÉGELÉ — objectif : l'ISO de l'application iOS (directive porteur 2026-10-22, #11570)
> **Le gel du 2026-09-16 est levé.** Lire le § « LE KOTLIN NATIF EST DÉGELÉ » du `CLAUDE.md` racine, qui fait foi. En résumé :
> - **La référence est `apps/ios` + `packages/MeeshySDK`**, pour la disposition, la hiérarchie, les états, les gestes et la sémantique. Une feature iOS absente ici est un écart à combler, par une issue.
> - **Les lois à miroirs se lisent de nouveau « touche les TROIS ».** Les miroirs Kotlin de `core/model/` suivent `packages/shared/` et le SDK Swift.
> - **Le seul gate est la CI `android.yml`** (`assembleDebug` + `testDebugUnitTest`). Les conteneurs n'atteignent pas `dl.google.com`, donc aucun lot ne se déclare vert sans run vert sur sa PR.
> - **`:core:model` se vérifie en local, en deux minutes : `./apps/android/meeshy.sh jvm-check`.** Le module est du Kotlin pur (aucun import `android.*`) et se compile sur une JVM nue, avec les dépendances de Maven Central. Une loi, un résolveur ou une réduction d'état placés là se prouvent en TDD local. Le reste (Compose, Hilt, Room) n'est prouvé que par la CI : on pousse donc la logique dans `:core:model`, et l'écran reste mince.
> - La coque Capacitor `apps/web/android` est une autre application, sous une autre directive. Ne pas confondre.
>
> *(Historique : le bandeau « CE CHANTIER EST GELÉ » a couvert la période du 2026-09-16 au 2026-10-22.)*

Application Android (Kotlin, `apps/android`). Les conventions générales, le Prisme Linguistique, la présence, la roadmap sur treize dimensions et le pilotage par GitHub sont dans le `CLAUDE.md` racine ; les sources de vérité partagées (types, événements socket, résolveurs de langue) vivent dans `packages/shared/` et leurs miroirs Kotlin dans `apps/android/core/model/`.

## Lois d'apparence — ce qu'un avatar porte, la bannière d'une entité (#22623, #22624)

Aucun écran ne garde de taille de badge ni de hauteur de bannière à lui : il lit la projection de la loi, ou sa garde rougit. Détail et règle de génération : `packages/shared/CLAUDE.md` § « Lois d'apparence ».

- **Badges d'avatar** (présence, « ici », humeur, cercle, batterie, téléphone injoignable, orbite « en écoute ») : `AvatarBadgeLayout(nominal)` (`:core:model`) projette la loi sur l'EMPREINTE de l'avatar ; côté Compose, un badge se pose dans `AvatarBadgeLayer(footprint, outerRadius)` par `Modifier.avatarBadge(frame)`, au-dessus du visage et HORS du contour équipé (#20532) ; sans contour, `outerRadius` est nul et rien ne bouge. Tout badge déborde donc l'empreinte, liseré du point compris : aucun hôte ne découpe un avatar. L'onde d'un appui arrondi se peint derrière (`PressRippleBehind`), un verre se pose derrière (`MeeshyGlassBackplate`), et un hôte serré réserve `avatarDecoratedSpill(design, footprint)`. `MeeshyAvatar` (par contexte ou par taille) passe par cette couche et prend le contour par `decorRing`.
- **Bannière d'une personne, d'une communauté, d'une conversation** : l'hôte déclare sa surface par `Modifier.entityBanner(EntityBannerSurface.CARD)` (hauteur = largeur ÷ 3, bornée par la surface) ; l'avatar qui la chevauche mord par `Modifier.entityBannerBite(avatar)`. `EntityBannerLayout` (`:core:model`) est le seul appelant de la loi.
- **`AvatarAdornments.kt` et `EntityBanner.kt` sont GÉNÉRÉS** depuis `packages/shared/utils/` : ne jamais les éditer. Changer une taille = changer la loi puis `bun run avatar-adornments:generate` / `bun run entity-banner:generate` dans `packages/shared`.
- **Gardes** : `AvatarAdornmentSourceGuardTest` et `EntityBannerSourceGuardTest` (`:core:model`, donc rejouables ici : `./apps/android/meeshy.sh jvm-check -PjvmCheckModelOnly --tests 'me.meeshy.sdk.model.banner.*'`) dérivent leurs hôtes par ce qu'ils peignent. Une exemption s'inscrit avec sa raison, et une exemption morte rougit.
- **Une garde ne sort jamais du cache** : `gradle/source-guard-inputs.gradle.kts` déclare en entrées de la tâche de test les sources `src/main` de tous les modules et les fixtures de `packages/shared/design/appearance/`. Un écran qui change rejoue donc les gardes, en local (`jvm-check`) comme en CI, sans `--rerun-tasks`. Sans cette déclaration, une cote en dur chez un hôte rendait exit 0 (mesuré le 2026-12-07).
