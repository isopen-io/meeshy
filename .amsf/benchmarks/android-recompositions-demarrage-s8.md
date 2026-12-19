# Android : les 2e et 3e images du démarrage à froid recomposaient tout l'arbre, sur le S8 (#22232, #22233)

Mesuré le 2026-12-06 sur le Samsung Galaxy S8 (SM-G950F, série `ce10182a8c74ec3b03`, Android 9) par l'agent performance. Avant : `dev` à `2eef408a82`. Après : `claude/android-recompositions-demarrage`, sur la même base, avant fusion de `dev`. Les deux APK sont des debug réduites à `arm64-v8a`, compilées par `cmd package compile -m speed-profile -f me.meeshy.app.debug`. Compte `talkieun`, staging, liste en cache. Les deux séries sont prises dans la même fenêtre, l'une après l'autre.

## Commandes

```bash
./gradlew --no-daemon :app:assembleDebug -Pandroid.injected.build.abi=arm64-v8a
adb install -r -t app/build/intermediates/apk/debug/app-debug.apk
adb shell cmd package compile -m speed-profile -f me.meeshy.app.debug
# 5 démarrages à froid : force-stop, HOME, puis atrace + screenrecord + `am start -W`
adb shell atrace -a me.meeshy.app.debug -t 12 -b 16384 -z -o /data/local/tmp/rc.atr am wm view gfx sched dalvik
# durée des trois premiers Choreographer#doFrame du fil principal
python3 frames.py *.atr
# 1re rangée lue sur la vidéo
lrow *.mp4        # android-liste-chats-s8/lrow.swift
```

Un tampon atrace de 32 Mo est refusé sur ce S8 (« Out of memory ») : 16 Mo suffisent sur 12 s.

## Le goulot prouvé

Le diagnostic utilise un `CompositionTracer` temporaire (`Composer.setTracer`), qui compte les corps de composables exécutés par image. Il utilise aussi un `CompositionObserver` sur la composition racine, qui donne l'état qui invalide chaque portée. Rien de cela n'est commité.

- **2e image (4 459 corps exécutés, dont 307 `stringResource`).** À +4,1 s, la fenêtre réédite sa `Configuration` : nouvelle instance, mêmes ressources, seule la géométrie de la fenêtre ou la locale alignée par `followLocales` diffère. `LocalizedContent` refabriquait alors un `Context`. `LocalContext` est un local STATIQUE, donc tout l'arbre posé dessous se recomposait sans qu'aucun composable ne puisse sauter. Les cinq rangées visibles se sont exécutées avec un `ConversationRowModel` et des actions identiques.
- **3e image (3 558 corps exécutés).** Le catalogue d'apparence arrive après la première image. `LocalAvatarRingResolver` était STATIQUE, donc tout l'arbre se recomposait encore, rangées comprises, avec des modèles identiques.

La rangée elle-même était déjà juste : `ConversationRow` est `skippable`, avec ses paramètres `model` et `actions` stables (rapport du compilateur Compose). Ce qui l'empêchait de sauter, c'était le changement d'un local statique au-dessus d'elle.

## Correctif

- `LocalizedContent` garde la configuration déjà servie tant que la nouvelle se lit pareil (`Configuration.diff` hors géométrie de fenêtre et séquence d'assets). Le contexte n'est plus refait.
- Le thème de la racine (`MeeshyRootTheme`) lit cette configuration dédoublonnée : la racine ne se recompose plus.
- `LocalAvatarRingResolver` devient dynamique : l'arrivée du catalogue ne repeint que les avatars qui le lisent.

## Chiffres (n = 5, médianes en gras ; ms)

| | 1re image | 2e image | 3e image | fin de la 3e image (depuis `bindApplication`) | TotalTime | lancement → 1re rangée (vidéo) |
|---|---|---|---|---|---|---|
| avant | 2 520 · 2 548 · 2 551 · 2 840 → **2 550** | 1 130 · 1 238 · 1 255 · 1 333 → **1 247** | 515 · 788 · 828 · 1 017 → **808** | 5 996 · 6 615 · 6 704 · 7 213 → **6 660** | 5 422 · 5 679 · 5 708 · 5 848 · 6 072 → **5 708** | 6 186 · 6 680 · 6 855 · 6 941 · 7 220 → **6 855** |
| après | 2 525 · 2 608 · 2 610 · 2 773 · 2 825 → **2 610** | 748 · 757 · 773 · 814 · 1 312 → **773** | 500 · 541 · 547 · 597 · 624 → **547** | 5 621 · 6 003 · 6 140 · 6 440 · 6 454 → **6 140** | 5 041 · 5 316 · 5 494 · 5 760 · 5 762 → **5 494** | 5 881 · 5 984 · 6 401 · 6 466 · 6 683 → **6 401** |

La trace `avant-2` n'a pas capté les images (atrace coupé) : les colonnes d'images « avant » ont n = 4.

**Gain :** −474 ms sur la 2e image et −261 ms sur la 3e (médianes), soit −520 ms jusqu'à la fin de la 3e image. Le temps jusqu'à la 1re rangée baisse de 454 ms en médiane, dans une variance de 0,9 à 1 s par série. La 1re image ne bouge pas : elle compose tout l'arbre sous le rideau, ce lot n'y touche pas.

## Seuil de régression

La 3e image est stable (500 à 624 ms). La 2e l'est sauf une valeur isolée (1 312 ms sur cinq). Seuils proposés, en debug `speed-profile` sur ce S8 : **3e image ≤ 700 ms** et **médiane de la 2e image ≤ 900 ms**, sur cinq démarrages.

## Ce qui reste

- **La 1re image compose tout l'arbre en 2,5 s sous le rideau**, liste comprise.
- **La 2e image reste à 0,75 s** : le rideau se lève, les insets et la pile de navigation changent, et la liste reçoit ses données revalidées.
- Au défilement, la première composition d'une rangée coûte 30 à 100 ms en debug (mesure de l'agent de #21924). Ce lot n'y touche pas : il évite de recomposer une rangée inchangée, pas de composer une rangée neuve.
