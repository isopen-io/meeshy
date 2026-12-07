# Android : le démarrage à froid sur le S8, en debug et en release (#13660)

Mesuré le 2026-12-07 sur le Samsung Galaxy S8 (SM-G950F, Android 9), compte `talkieun`, staging, liste des conversations en cache. Base : `dev` à `f038245189`. Les deux variantes sont réduites à `arm64-v8a`.

## Ce que mesure le chiffre de 5 s

Le chiffre de 4,5 à 5,2 s vient de l'APK **debug**. Sur le même code, la **release** (R8, non débogable) démarre en **1,37 s**. Le debug coûte donc à lui seul environ 70 % du temps mesuré. Il ne dit pas ce que vit un utilisateur de la fiche Play.

La release est construite par `-Pmeeshy.release.debugSigning=true -Pmeeshy.release.idSuffix=.debug`. Elle est installée par `adb install -r` sur `me.meeshy.app.debug`, ce qui garde la session de recette, puis remplacée par la debug à la fin.

## Protocole

```bash
./gradlew :app:assembleDebug :app:assembleRelease -Pmeeshy.release.debugSigning=true \
  -Pmeeshy.release.idSuffix=.debug -Pandroid.injected.build.abi=arm64-v8a
# release : ProfileInstaller pose le Baseline Profile, puis compilation, comme sur Play
adb install -r -t app-arm64-v8a-release.apk
adb shell am broadcast -a androidx.profileinstaller.action.INSTALL_PROFILE me.meeshy.app.debug/androidx.profileinstaller.ProfileInstallReceiver
adb shell cmd package compile -m speed-profile -f me.meeshy.app.debug
# debug : protocole des lots précédents
adb install -r -t app-debug.apk && adb shell cmd package compile -m speed-profile -f me.meeshy.app.debug
# 5 lancements : force-stop, HOME, mémoire libre, puis
adb shell am start -W -S -n me.meeshy.app.debug/me.meeshy.app.MainActivity
```

Mémoire libre pendant les séries : 1,66 à 1,92 Go.

## Chiffres (`TotalTime`, ms, n = 5, médiane en gras)

| variante | série | lancements | médiane |
|---|---|---|---|
| debug, `dev` | avant | 4 791 · 4 510 · 4 538 · 4 684 · 4 752 | **4 684** |
| debug, ce lot | après | 4 866 · 4 680 · 5 010 · 4 642 · 4 588 | **4 680** |
| release, `dev`, compilation `verify` (sans AOT) | référence | 2 669 · 2 699 · 2 722 · 2 694 · 2 692 | **2 694** |
| release, `dev` (profil du 2026-10-29) | avant 1 | 1 740 · 1 354 · 1 335 · 1 380 · 1 401 | **1 380** |
| release, ce lot (profil régénéré) | après 1 | 1 256 · 1 154 · 1 092 · 1 109 · 1 073 | **1 109** |
| release, `dev` | avant 2 | 1 843 · 1 328 · 1 369 · 1 383 · 1 355 | **1 369** |
| release, ce lot | après 2 | 1 536 · 1 156 · 1 096 · 1 104 · 1 187 | **1 156** |

**Gain en release : −213 à −271 ms en médiane (−16 à −20 %)**, sur deux séries alternées (A, B, A, B). Il vient du Baseline Profile : le préchauffage des pluriels agit sur la 3e image, après le `TotalTime`, et la debug, qui n'embarque aucun profil, ne bouge pas.

## Causes mesurées (trace `--start-profiler --sampling 500` de la debug)

Le profileur gonfle les durées d'environ 2,5 fois. Les parts relatives restent lisibles.

- **1re image : environ 85 % du temps jusqu'au `TotalTime`.** Elle compose tout l'arbre sous le rideau. Les rangées de la liste en prennent environ 36 % (mesure de `LazyList`). Le reste se répartit entre les fournisseurs de locaux et une quinzaine de calques invisibles, à 1 à 5 % chacun (`BeneathOnboarding` 5 %, dont `AppOverlayStack` 4 %).
- **`Application.onCreate` : environ 10 %.** L'injection Hilt construit le graphe des initialiseurs, réparti en dizaines de petites lectures (fichier de sommeil, métriques, comptes sauvegardés). Aucune ne dépasse 50 ms sous le profileur. `PresenceStore.start` lit l'identifiant du compte dans le coffre chiffré sur le fil principal (~100 ms sous le profileur).
- **Le Baseline Profile était périmé.** Celui du 2026-10-29 ne couvrait plus que 10 964 des 34 877 règles de démarrage de Meeshy que l'ART relève aujourd'hui.
- **Première règle de pluriel** (`pluralStringResource` d'une rangée) : ~100 ms sous le profileur, sur le fil principal, à la construction des tables ICU.

## Correctifs

- `app/src/main/baseline-prof.txt` est régénéré depuis un vrai démarrage de la debug (`scripts/startup-profile/profman_to_baseline.py`), soit 62 296 règles contre 44 745.
- `OffMainWarmUpInitializer` construit aussi les règles de pluriel de la locale du process sur IO. La trace « après » ne montre plus `PluralRules.forLocale` sur le fil principal.

## Ce qui reste

- La 1re image en release n'est pas décomposée : `--start-profiler` exige une app débogable. Il faut un module `:macrobenchmark` (ARCHITECTURE.md § 17) pour la tracer et pour régénérer le profil sans manipulation.
- Les calques invisibles composés sous le rideau (#22333) : aucun ne pèse plus de 5 % de la 1re image. Les différer coûte autant d'images plus tard tant que le rideau attend la liste.
- La debug reste à 4,7 s : c'est le coût du mode débogable sur Android 9, pas celui de l'app.
