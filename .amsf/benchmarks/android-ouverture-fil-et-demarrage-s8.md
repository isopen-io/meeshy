# Android : ouverture d'un fil et démarrage à froid, sur le S8 (#22009, #22012)

Mesuré le 2026-12-05 sur `dev` à `177efd5044`, par l'agent performance.

## Matériel et charge

- Samsung Galaxy S8 (SM-G950F), Android 9 (API 28), 4 Go de RAM, ~3,4 Go libres sur `/data`. Sous pression mémoire pendant les mesures : `kswapd0` tourne 330 ms sur une ouverture de 1,6 s.
- Compte `talkieun` sur le staging (`gate.staging.meeshy.me`), liste en cache.
- Le fil ouvert est « Talkie Deux » : un direct chiffré de bout en bout, dont le haut de fenêtre est composé de messages vocaux. Un fil chiffré ne se peint pas depuis la mémoire d'ouverture (#21923).

## Trois builds, trois réalités

| build | état ART (`dumpsys package dexopt`) | `am start -W` à froid, « Displayed » |
|---|---|---|
| debug fraîchement installée | `run-from-apk` : rien n'est compilé, les classes se vérifient à chaque lancement | 25,0 · 27,2 · 30,5 · 33,3 s (`WaitTime` plafonne à 10,1 s) |
| debug, `cmd package compile -m speed-profile -f` | `speed-profile` | 3,81 · 3,82 · 3,84 · 3,84 s |
| release R8 signée avec la clé de debug, suffixe `.rc` | `speed-profile` à l'installation (baseline profile du dépôt) | 2,09 · 2,11 · 2,18 · 2,18 · 2,25 s |

**Les 10 s de #22012 et le blanc de 1,1 à 1,9 s de #22009 ont été mesurés sur une debug `run-from-apk`.** Une mesure de performance Android ne se fait donc jamais sur une debug fraîchement installée : il faut la compiler (`adb shell cmd package compile -m speed-profile -f me.meeshy.app.debug`) ou mesurer une release.

```bash
./gradlew :app:assembleRelease -Pmeeshy.release.debugSigning=true -Pmeeshy.release.idSuffix=.rc
adb install -r app/build/outputs/apk/release/app-arm64-v8a-release.apk
```

Une release n'offre pas le choix d'environnement : pour se connecter au staging, la mesure a forcé `showEnvironmentSelector = true` dans `AuthViewModel`. Ce changement n'est pas committé.

## Démarrage à froid en release (vidéo `screenrecord`)

Depuis le lancement : 1,4 s d'écran de lancement système, puis 0,3 s de rideau « Meeshy · Brisez la barrière de la langue », puis la liste vide pendant 0,3 s avant ses lignes. **La liste remplie arrive environ 2,3 s après le lancement.**

Une piste reste à mesurer en release : dans un profil ART de la debug, `MeeshyApplication.onCreate` ouvre la base SQLCipher sur le fil principal (clé déchiffrée au Keystore, puis `openPurged`). Le chemin d'injection est `injectMeeshyApplication` → `outboxPendingProfileEdits` → `outboxDao` → `providesDatabase`.

## Toucher d'une ligne → fil affiché (release)

Protocole `tap.sh` : la ligne est localisée par `uiautomator`, le focus est vérifié avant chaque toucher, puis `input tap` sous `screenrecord`. Un retour arrière et 3 s d'attente séparent deux toucher. Les vidéos sont analysées par `fref` (AVFoundation) :

- **toucher** : première image qui change, de plus de 1 de luminance moyenne ;
- **1re image** : premier changement de plus de 10 ;
- **fil affiché** : première image à moins de 2 de l'image finale, et qui le reste.

| cas | 1re image (médiane) | fil affiché (médiane) | n |
|---|---|---|---|
| réouverture dans le même processus, `dev` | 178 ms | 584 ms | 13 |
| idem, collecteur de la fenêtre sur `Dispatchers.Default` + JWT déchiffré hors du fil principal | 312 ms | 579 ms | 13 |
| **première ouverture dans un processus neuf**, `dev`, `speed-profile` | 401 ms | **1 594 ms** | 5 |
| idem, toute l'app compilée en `speed` | 738 ms | 2 128 ms | 5 |

Ce que montrent ces mesures :

- **Le cas lent est la première ouverture d'un fil dans le processus** : 1,6 s, dont environ 1,2 s d'écran blanc. Les réouvertures prennent 0,55 à 0,6 s.
- **Sortir la projection des bulles du fil principal n'a pas été retenu.** Le temps jusqu'au fil affiché ne bouge pas (584 → 579 ms), et la liste reste figée plus longtemps après le toucher (178 → 312 ms). Le lot a été mesuré, puis abandonné.
- **Compiler tout le code n'aide pas** (1 594 → 2 128 ms) : ce n'est pas un défaut de couverture du baseline profile.

Atrace d'une première ouverture (release) : le fil principal fait trois images de 299, 298 et 177 ms, puis rend des images de 16 ms pendant environ 0,35 s sur un écran entièrement blanc, avant les premières bulles. Dans la même fenêtre de 1,6 s, le `Jit thread pool` tourne 1 450 ms, le fil principal 1 316 ms et `kswapd0` 328 ms.

Décomposition sur la debug compilée, avec des `Trace.beginSection` temporaires, non committés :

| étape | durée |
|---|---|
| construction de `ChatViewModel` | 112 à 163 ms |
| composition de l'en-tête | 115 à 134 ms |
| composition de la barre de saisie | 116 à 163 ms |
| lignes de la liste | 250 à 600 ms, dans une seule image |
| `applyResult` sur le fil principal | 107 à 166 ms |

À chaque ouverture, le JWT est aussi déchiffré trois fois au Keystore sur le fil principal (`AccountAwareAnonymousSessionStore.load`).

## Seuil de régression

Le banc est stable pour la réouverture (écart interquartile ≈ 100 ms) et pour `am start -W` en release (± 80 ms). Seuils proposés : **fil affiché en réouverture ≤ 700 ms**, **Displayed à froid en release ≤ 2,4 s**, sur ce même S8 et ce même protocole. La première ouverture (n = 5) est trop bruitée pour porter un seuil.
