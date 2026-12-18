# `e2ee-safety-number/` — le numéro de sécurité d'un appareil de contact, v1 (#12520)

Ce que deux personnes comparent pour savoir qu'aucun serveur ne s'est glissé entre elles : X3DH § 4.1 et PQXDH § 4.2
(« Authentication »). Modèle de menace : serveur compromis ACTIF qui présente sa propre clé d'identité sous l'adresse
d'un appareil du contact. Ce fichier fixe le calcul pour **iOS, Android et le web**. La référence est
`NumericFingerprintGenerator` de libsignal ; aucune primitive n'est recomposée.

**Portée.** Meeshy a une identité PAR APPAREIL (Sesame, spec `docs/superpowers/specs/2026-10-23-e2ee-libsignal-ios-macos.md`
§ 3.1, § 7.3) : la v1 est donc un numéro par PAIRE d'appareils (le mien, celui du contact). Le numéro unique par COMPTE
demande la liste d'appareils signée de #19057 et sa revue externe (#3710) ; il prendra `v2`, qu'un client v1 rend
`unsupported-version` (« mettez à jour »), jamais « différent ».

## Paramètres

| | |
|---|---|
| générateur | `NumericFingerprintGenerator` (libsignal), version d'empreinte **2**, **5 200** itérations : les valeurs de Signal |
| identifiant stable d'un appareil | `meeshy-safety-number:v1:<userId en minuscules>.<deviceId décimal>`, en UTF-8 |
| clé | la clé publique d'identité de l'appareil, telle que libsignal la sérialise (33 octets, préfixe `0x05`) |
| numéro affiché | les 60 chiffres de libsignal, en 12 groupes de 5 ; les MÊMES sur les deux écrans |
| texte du QR | `meeshy-safety-number:v1:<base64url SANS remplissage de l'encodage scannable>` |

- Le calcul est le même des deux côtés : chacun passe SON identifiant et SA clé en « local », ceux de l'autre en « remote ».
- Le préfixe de l'identifiant sépare ce domaine de l'appairage de mes propres appareils (`meeshy-own-device:v1:`, #12976) :
  une empreinte calculée pour l'un ne vaut jamais pour l'autre (cas `le-domaine-d-appairage-sous-le-prefixe-du-numero`).
- La clé comparée est celle que l'appareil UTILISE (celle de son coffre, apprise à l'ouverture de la session), jamais une
  clé relue à l'annuaire au moment d'afficher : un serveur ne choisit pas ce qui se compare.

## Verdict d'un code lu

Dans cet ordre :

1. le texte ne commence pas par `meeshy-safety-number:` ⇒ `unreadable` ;
2. il ne commence pas par `meeshy-safety-number:v1:` ⇒ `unsupported-version` ;
3. le corps est vide, porte un caractère hors de `A-Z a-z 0-9 - _`, ou ne se décode pas ⇒ `unreadable` ;
4. `ScannableFingerprint.compare` de MON empreinte contre les octets lus : vrai ⇒ `match`, faux ⇒ `mismatch`,
   erreur de version de libsignal ⇒ `unsupported-version`, toute autre erreur ⇒ `unreadable`.

Seul `match` vérifie. Lire son PROPRE code rend `mismatch` (cas `mon-propre-qr`) : `compare` croise les deux moitiés.

## `safety-number-v1.vectors.json`

| clé | contenu |
|---|---|
| `parameters` | les paramètres ci-dessus |
| `officialLibsignalVector` | le vecteur officiel de libsignal (`PublicAPITests.testFingerprint`, version 2), à rejouer AVANT le reste |
| `devices` | les appareils de TEST : `userId`, `deviceId`, `identityKey` (base64 du fil) ; la clé privée est le SHA-256 de `privateKeySeedLabel` |
| `pairs[]` | `local`, `remote`, `displayable` (60 chiffres), et pour chaque côté `identifier`, `scannableBase64`, `qrPayload` |
| `properties` | `sameNumber` (paires qui DOIVENT donner les mêmes octets : la casse du compte) ; `distinctNumbers` (paires deux à deux différentes : autre appareil, clé remplacée, autre contact) |
| `scans[]` | `scanner` lit `scanned` devant `contactDevice` ⇒ `expected` |

Un banc rejoue chaque paire DANS LES DEUX SENS (le `displayable` est le même, les `qrPayload` sont ceux du fichier), puis
chaque `scans[]`, et prouve son rouge en altérant un octet d'une clé.

## Régénérer, vérifier

```
node packages/shared/fixtures/e2ee-safety-number/generate.mjs           # écrit le fichier
node packages/shared/fixtures/e2ee-safety-number/generate.mjs --check   # compare à l'octet
```

Le script appelle `@signalapp/libsignal-client` à la version épinglée de `packages/shared`. Les verdicts attendus y sont
rendus par `ScannableFingerprint.compare` de libsignal et par les règles 1 à 3 ci-dessus.

## Qui le rejoue

| banc | où | état |
|---|---|---|
| SDK iOS | `MeeshySDKTests/E2EE/E2EESafetyNumberVectorTests` | livré avec #12520 |
| Android | `:core:e2ee` | à écrire |
| Web | `apps/web/src/lib/e2ee/safety-number-vectors.test.ts` (pont WASM) | livré avec #24452 : calcul et verdicts, sans écran tant que le web n'a pas de coffre |

Clés de TEST seulement. « Vérifié » n'est jamais « prouvé » : la composition (une identité par appareil, un numéro par
paire) reste dans le périmètre de la revue cryptographique externe (#3710).
