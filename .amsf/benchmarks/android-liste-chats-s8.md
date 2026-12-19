# Android : première rangée de la liste Chats au démarrage à froid, sur le S8 (#22174)

Mesuré le 2026-12-06 sur `dev` à `3e96d7116b` (avant) et sur `claude/android-liste-depuis-cache` (après), par l'agent performance.

## Matériel et charge

- Samsung Galaxy S8 (SM-G950F, série `ce10182a8c74ec3b03`), Android 9, `/data` plein à 97 %.
- Compte `talkieun` sur le staging (`gate.staging.meeshy.me`), connecté, 10 conversations en cache Room.
- Build debug, **APK réduit à `arm64-v8a`** (`strip.sh` : l'APK universel de 776 Mo ne s'installe plus sur ce S8 plein ; l'appareil ne charge de toute façon que ces bibliothèques), compilé par `adb shell cmd package compile -m speed-profile -f me.meeshy.app.debug` après chaque installation.

## Commande

```bash
cd .amsf/benchmarks/android-liste-chats-s8
./strip.sh <app-debug.apk> /tmp/x.apk && adb install -r -t /tmp/x.apk
adb shell cmd package compile -m speed-profile -f me.meeshy.app.debug
D=/tmp/mesures ./mesure.sh avant 5          # force-stop, HOME, screenrecord 25 s, am start de la debug
swiftc -O lrow.swift -o lrow && ./lrow /tmp/mesures/avant-*.mp4
```

`lrow` lit chaque image (AVFoundation) :
- **lancement** : première image qui s'écarte de l'image 0 de plus de 3 de luminance moyenne ;
- **tête** : première image avec plus de 200 pixels de la pastille « Tout » (sarcelle) dans le haut gauche ;
- **rangée** : première image claire (moyenne > 200) avec plus de 400 pixels de texte sombre (< 70) dans la zone des lignes (x 20–79 %, y 52–86 %), sous le logo du rideau.

## Chiffres (5 passages chacun, même APK réduit, même appareil)

| | lancement → première rangée | tête visible → première rangée (zone vide) |
|---|---|---|
| avant (`dev` `3e96d7116b`) | 5 844 · 5 880 · **6 600** · 6 897 · 7 149 ms | 283 · 366 · **405** · 465 · 566 ms |
| après | 5 510 · 5 697 · **5 879** · 6 233 · 6 512 ms | **0** · 0 · 0 · 0 · 0 ms |

Les titres des rangées de la première image ont été relus sur les vidéos : « Talkie Deux », « Proche Deux », « Ami Commun », jamais « Conversation ».

## Ce que les traces ont montré (journaux temporaires, non committés)

- La lecture Room et le décodage de la liste finissent **50 ms** après la création du ViewModel, mais le résultat n'atteint le collecteur que **1,5 à 2 s** plus tard : la continuation attend le fil principal, pris par la composition de démarrage.
- Même défaut pour le lecteur : le coffre rend l'identité gardée en **18 à 36 ms**, mais elle n'est publiée que **2,8 à 3,2 s** plus tard, au retour sur le fil principal.
- Le reste du temps avant la première rangée est le rideau de démarrage (environ 5 s en debug compilée), suivi par #22012.

## Seuil de régression

La zone vide est nulle sur les 5 passages : **tête → première rangée = 0 ms** est le seuil, sur ce S8 et ce protocole. Le temps total (écart de 1 s entre passages) est trop bruité pour porter un seuil.
