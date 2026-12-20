# Encodage d'un média ajouté au Kernel (iOS) — scellement, ouverture, vignette, affiche

Issue : #25159 (conception retenue : https://github.com/isopen-io/meeshy/issues/25159#issuecomment-7888809097).
Lots mesurés ici : L1 (SDK, `sealPart` réservé, ouverture part par part) et L2 (app, vignette ImageIO,
affiche par tranches, préparation hors du fil principal, lecture en flux).

## Deux bancs, un même sujet

1. **Banc en ligne de commande** (`kernel-encodage-ios/`), sur le Mac : les mêmes appels CryptoKit, ImageIO et
   AVFoundation que l'app, isolés, un passage par processus pour l'empreinte crête (`/usr/bin/time -l`).
2. **Jumelle XCTest** : `apps/ios/MeeshyTests/Performance/KernelEncodingPerformanceTests.swift`
   (`XCTClockMetric` + `XCTMemoryMetric`, 5 itérations), là où le code tourne. Elle passe dans la CI ordinaire
   (quelques secondes) ; **ses chiffres ne comptent que sur l'iPhone**. Instruments lit en plus les intervalles
   `KernelSignpost` (catégorie « Kernel » : `kernel.add`, `kernel.thumbnail`, `kernel.poster`, `kernel.seal`,
   `kernel.upload`, `kernel.commit`, `kernel.read`, `kernel.openPart`).

## Commandes

```bash
# 1. Banc du Mac (≈ 3 Go de disque temporaire, effacés à la fin)
.amsf/benchmarks/kernel-encodage-ios/run.sh /chemin/de/travail

# 2. Jumelle, sur l'iPhone (mesure à faire, voir plus bas)
cd apps/ios && xcodegen generate
xcodebuild test -project Meeshy.xcodeproj -scheme Meeshy -destination 'platform=iOS,id=<udid>' \
  -only-testing:MeeshyTests/KernelEncodingPerformanceTests
```

## Matériel

Mac : Apple M3 Pro, 12 cœurs, 18 Gio, macOS 27.0.1, Xcode 27.1, Swift 6.4, `swiftc -O -swift-version 5`.
Machine **partagée** avec d'autres sessions (charge de 2 à 11 pendant les passages) : les écarts entre séries
viennent de là, d'où des fourchettes plutôt qu'un chiffre.

## Chiffres du Mac — avant (code de `dev` à `ab07623420`) et après (L1 + L2)

### Scellement d'une part (256 Mio de clair, médiane sur 7 passages, deux séries)

| | avant : `sealPart` sans réserve | après : `sealPart` réservé |
|---|---|---|
| débit | 4 142 à 4 184 Mo/s | **6 271 à 6 899 Mo/s** (×1,5 à ×1,7) |

### Ouverture d'un élément de 256 Mio

| | avant : `openParts` (concaténation puis ajouts) | après : une part à la fois, rangée à sa place |
|---|---|---|
| temps | 117 à 157 ms (phase 1) ; 66 à 68 ms (remesuré) | 31 ms, lecture des parts comprise, 4 parts en vol (mode `arrive`) |
| crête (un processus par passage) | **699 Mo** (phase 1) ; **812 Mo** (remesuré, trois passages) | **341 Mo** (trois passages) : le contenu + les parts en vol, jamais la concaténation |

Le mode `arrive` rejoue `KernelVaultModel.content(of:)` : chaque part arrive seule, s'ouvre, se range dans un
tampon de la taille scellée au manifeste et se lâche. Les modes `asis` et `stream` tiennent toutes les parts
reçues en mémoire avant d'ouvrir, comme l'ancien code ; leur temps ne compte pas la lecture des parts.

### Vignette de 256 px d'une photo (5 passages, crête par processus)

Mode `app` du banc : le même algorithme que `KernelThumbnail` (vignette embarquée si elle atteint 256 px,
sinon le décodeur sous-échantillonne, orientation EXIF appliquée).

| photo | avant : décodage entier (`UIImage(data:)` + rendu) | après : ImageIO (mode `app`) |
|---|---|---|
| JPEG 12 Mpx | 29,8 à 33,5 ms · 106 Mo | **16,9 ms · 8 Mo** |
| HEIC 12 Mpx | 115 à 205 ms · 111 Mo | **3,0 ms · 10 Mo** |
| JPEG 48 Mpx | 115 à 165 ms · 407 Mo | **62,7 ms · 18 Mo** |
| HEIC 48 Mpx | **272 à 829 ms · 418 Mo** | **3,7 ms · 17 Mo** |

Et la vignette se fait désormais **hors du fil principal** : `MediaSaveCoordinator` préparait chaque ajout sur le
fil principal (lecture du fichier, type, vignette), ce qui figeait l'écran le temps du décodage.

### Affiche d'une vidéo (HEVC 4K, 20 s, 122 Mio, tenue en mémoire)

| | avant : chargeur qui sert toute la plage demandée | après : chargeur par tranches de 1 Mio, annulable |
|---|---|---|
| temps | 75 à 80 ms | 65 à 73 ms |
| octets servis par affiche | **122 Mio** (2 requêtes) | 22 à 60 Mio (4 à 6 requêtes) |
| crête | 184 à 244 Mo | **45 à 91 Mo** |
| depuis le fichier, pour mémoire | 58 à 69 ms · 21 à 26 Mo | — |

La part servie par tranches dépend du moment où AVFoundation annule sa demande, donc de la charge de la machine :
22 à 27 Mio à la phase 1, 55 à 60 Mio au passage du 2026-12-20 (charge 4 à 6). L'affiche depuis le fichier
(lot suivant, avec la zone tampon) reste la cible.

Le lecteur du Kernel (`KernelMemoryPlayer`) utilise le même chargeur ; il servait sa plage depuis le **fil
principal** (`setDelegate(_:queue: .main)`), il la sert maintenant depuis sa propre file.

### Dates et charge des passages

Phase 1 : 2026-12-20 matin, charge 2 à 11. Remesure : 2026-12-20 17 h 15, charge 3,8 à 6,2, avec les sources du
banc telles que livrées ici (modes `arrive` et `app` ajoutés pour rejouer le code de l'app).

### Jumelle XCTest sur le simulateur (non représentatif, pour vérifier qu'elle tourne)

Simulateur iPhone (iOS 27.1) sur le même Mac, 5 itérations : sceller une part de 7 Mio 2 ms ; ouvrir et ranger
une part 3 ms ; vignette d'une photo de 12 Mpx 6 ms ; affiche d'une vidéo de 7 Mio 6 ms.

## À mesurer sur l'iPhone (L0)

La jumelle XCTest et les intervalles sont livrés ; la mesure sur l'iPhone (A18 Pro) se fera quand l'appareil
sera disponible. Budgets visés, tirés de la conception : toucher → élément grisé < 300 ms (budget du porteur du
2026-12-18), aucun gel du fil principal > 100 ms à l'ajout, vignette HEIC 48 Mpx ≤ 20 ms et ≤ 30 Mo.
**Aucun seuil de régression n'est posé** tant que trois passages sur l'iPhone n'ont pas montré un banc stable.
