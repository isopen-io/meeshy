## 2026-12-05 — Un lot Android sans compilateur se relit contre les cliquets de ses modules avant de pousser (#21581)

### Ce qui s'est passé

Le bandeau du joueur Android (#21581, PR #21583) a été écrit sans compilateur : `jvm-check` ne tourne pas dans le
conteneur, Maven Central est refusé par le proxy. Il a fallu deux tours d'`android.yml`, deux heures de file chacun, et
le lot n'était faux qu'à des endroits qu'une lecture aurait trouvés.

- Tour 1 (`a7dbb557c`) : trois cliquets de textes, aucun défaut de logique.
  - `NavGraphRouteSetTest` : `MeeshyApp.kt` faisait 404 lignes pour un plafond de 400.
  - `SheetExitRatchetTest` : un `AnimatedVisibility(visible = x != null)` de plus. Il faut `MeeshyAnimatedVisibility(value = x)`.
  - `DirectIconUsageRatchetTest` : un import direct de `androidx.compose.material.icons`. Il faut `MeeshyIcons`, et un
    rôle neuf exige aussi la table des symboles iOS (`SfSymbolMapGuardTest`).
- Tour 2 (`e5856ddb0`) : `getOrNull` utilisé dans un témoin Compose sans son import `androidx.compose.ui.semantics.getOrNull`.

Gradle s'arrête au premier module rouge : au tour 1, les témoins de `:feature:game` et de `:core:model` n'avaient
même pas tourné.

### La règle

1. Avant de pousser un fichier Kotlin neuf, lister les cliquets des modules qu'il touche et les relire contre lui :
   `grep -rln "Ratchet\|budget\|isAtMost" <module>/src/test`. Un cliquet juge aussi le fichier qu'on vient d'écrire,
   pas seulement ceux qui existaient.
2. Une API de test Compose (matcher, `getOrNull`, `SemanticsActions`) se recopie avec ses imports depuis un témoin
   voisin qui compile déjà (`grep -rn "getOrNull(SemanticsProperties" --include=*.kt`), jamais de mémoire.
3. Le premier `android.yml` d'un lot ne prouve que le premier module rouge. Ne rien conclure des modules dont la tâche
   `testDebugUnitTest` n'apparaît pas dans le journal.
