# Android : ce qui garde l'écran de lancement au démarrage à froid, sur le S8 (#22012)

Mesuré le 2026-12-06 sur le Samsung Galaxy S8 (SM-G950F, série `ce10182a8c74ec3b03`, Android 9, `/data` plein à 91 %) par l'agent performance. Avant : `dev` à `47a75da82b`. Après : `claude/android-demarrage-froid` avec `dev` fusionnée à `4d8b735a2d`. Les deux APK sont des debug réduites à `arm64-v8a`, compilées par `cmd package compile -m speed-profile -f me.meeshy.app.debug`. Compte `talkieun`, staging, liste en cache.

## Commandes

```bash
./gradlew --no-daemon :app:assembleDebug -Pandroid.injected.build.abi=arm64-v8a
adb install -r -t app/build/intermediates/apk/debug/app-debug.apk
adb shell cmd package compile -m speed-profile -f me.meeshy.app.debug
# 5 démarrages à froid : force-stop, HOME, screenrecord, `am start -W` (TotalTime), puis la vidéo
mesure.sh <étiquette> 5
lrow <étiquette>-*.mp4        # .amsf/benchmarks/android-liste-chats-s8/lrow.swift
# trace : sections temporaires Trace.beginSection (non committées) + atrace
adb shell atrace -a me.meeshy.app.debug -t 10 -b 32768 -z -o /data/local/tmp/t.atr am wm view gfx sched dalvik binder_driver res
# profil par échantillonnage depuis bindApplication
adb shell am start -W -S --start-profiler /data/local/tmp/p.trace --sampling 500 --streaming -n me.meeshy.app.debug/me.meeshy.app.MainActivity
```

`mesure.sh` est celui de `android-liste-chats-s8`, plus `am start -W` à la place de `am start`.

## Ce qui garde l'écran de lancement

Aucune condition ne le retient : `installSplashScreen()` n'a pas de `setKeepOnScreenCondition`. L'écran de lancement système reste tant que la première image n'est pas dessinée. Le rideau Compose (`RootSplashGate`) se lève dès la première image : la session est déjà restaurée (`isRestoringSession = false`), et son plancher de 400 ms est passé.

**Le fil principal est occupé par du calcul, pas par de l'attente.** Il tourne 5,4 s sur les 6 s qui séparent le lancement de la première rangée. Atrace d'un démarrage à froid avant correctif (en ms depuis `bindApplication`) :

| tranche | début | durée |
|---|---|---|
| `bindApplication` | 40 | 1 039 |
|   injection Hilt de `MeeshyApplication` | 167 | 720 |
|   corps de `onCreate` (initialiseurs) | 887 | 189 |
| `activityStart` (injection de `MainActivity` : 85) | 1 080 | 268 |
| **1re image** : composition de tout l'arbre, liste comprise, sous le rideau | 1 400 | **2 365** |
| 2e image (fondu du rideau, recomposition de la racine) | 3 980 | 913 |
| 3e image (lignes recomposées, bandeau de jeu) | 5 068 | 628 |

Le profil ART découpe l'injection de l'Application ainsi :
- 55 % : construction des `AppInitializer`. Le seul `SessionRefusalInitializer` en prend 38 %, parce qu'il tire `AuthRepository`, donc le démontage de session et ses `Set<PerAccountCache>`.
- 25 % : ouverture de la base SQLCipher (clé lue au Keystore, puis `openPurged`), tirée par `SessionRepository` → `OutboxPendingProfileEdits` → `OutboxDao`.
- le reste : socket, OkHttp, Retrofit.

## Correctif retenu

La base s'ouvre sur un fil dédié, `meeshy-db-warmup`, lancé dès `attachBaseContext` (`EarlyDatabaseWarmUp`). C'est le même singleton et la même ouverture, faits plus tôt et ailleurs. La trace « après » montre que ce fil ouvre la base en 245 à 250 ms, hors du fil principal.

Un premier correctif, le démontage de session différé, a été **refusé** par l'auditeur adversarial : les caches par compte démarrent leurs écouteurs à la construction, et un retrait de partage de position resté en attente n'était plus rejoué au redémarrage.

## Chiffres

Les deux séries ont été mesurées dans la même fenêtre, l'une après l'autre. L'appareil était plus lent que le matin : une série « avant » du matin donnait 4,78 à 5,16 s de TotalTime.

| | `bindApplication` (atrace) | injection de l'Application | TotalTime `am start -W` (n = 5) | lancement → 1re rangée (n = 5) |
|---|---|---|---|---|
| avant | 1 039 ms | 720 ms | 5 377 · 5 409 · **5 444** · 5 730 · 5 867 | 6 468 · 6 485 · **6 548** · 6 812 · 7 150 |
| après | 926 · 931 ms | 612 · 615 ms | 5 238 · 5 270 · **5 335** · 5 411 · 5 816 | 6 503 · 6 587 · **6 616** · 6 656 · 7 137 |

**Le gain prouvé est de 110 ms sur le fil principal**, dans `bindApplication`, et la médiane de TotalTime baisse d'autant. Sur le temps jusqu'à la première rangée, il disparaît dans la variance : l'écart d'une série vaut 0,5 à 0,7 s.

## Ce qui reste (le gros du temps)

- **La première image compose tout l'arbre en 2,4 s.** La deuxième recompose la racine alors que ses valeurs (thème, langue, réseau, préférences média) n'ont pas changé : la `SideEffect` de la racine s'exécute deux fois avec des valeurs identiques.
- **Chaque rangée reçoit tout le `ConversationListUiState`.** Les lignes se recomposent donc entières aux images 2 et 3.
- **`SessionRefusalInitializer`** construit tout le graphe du démontage sur le fil principal. Le différer exige d'abord de sortir des constructeurs des caches par compte les écouteurs qu'ils démarrent.
- **Aucune mesure en release dans ce lot.**

## Seuil de régression

Le seul indicateur stable est l'atrace de `bindApplication`, à ± 5 ms sur trois passages : **injection de l'Application ≤ 650 ms** en debug `speed-profile` sur ce S8. Le temps jusqu'à la première rangée est trop bruité pour porter un seuil.
