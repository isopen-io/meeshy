# Plan de résolution — 2026-12-07

Compte rendu daté de la passe sur `dev` @ `57d3e4e79e`. Chaque ligne est une issue ; l'issue fait foi sur son état. Mesures : `../baselines/2026-12-07.md`.

## 1. Les échecs

Dans l'ordre où ils se lèvent. Les trois premiers n'attendent qu'une fusion.

| # | Échec | Issue | Lot | Preuve attendue | Qui |
|---|---|---|---|---|---|
| 1 | Passerelle : 9 témoins du talkie rouges | #22671 | PR #22672 | suite verte (rejouée : 22 sur 22) | fait, à fusionner |
| 1 bis | Passerelle : cliquet du manifeste des routes rouge (`routeCount` 962 pour 963) | #22689 | PR #22690 | suite verte (rejouée) | fait, à fusionner |
| 2 | Android : cliquet des routes rouge | #22684 | PR #22685 | `android.yml` vert sur `dev` | fait, à fusionner ; non exécutable en session |
| 3 | Passerelle et agent : `dompurify` et `ws` servis sous avis | #22666 | PR de #22666 | `bun audit` de 39 à 30 avis, gardes de lockfile vertes | fait, à fusionner |
| 4 | iOS : 6 témoins de garde rouges | #22508 et suivantes | PR #22658 | `ios.yml` vert sur `dev` | autre session |
| 5 | SDK : les tests ne compilaient plus | #22598 | `436050918e`, sur `dev` | un run `sdk-tests.yml` concluant | attendre le run |
| 6 | Agent et web : l'image ne contient pas les versions testées | #20730 | recette de la passerelle (#11546), une image à la fois | `docker.yml` vert, puis `check-image-resolution.mjs` à 0 écart | `sre-infra` |
| 7 | Production : quatre images tierces sans version | #20731 | version exacte par image | `docker compose config`, puis recette staging | `sre-infra` |
| 8 | Outillage : `tar` 7 sous 19 avis élevés | #22687 | montée de `@capacitor/cli` et `grpc-tools`, ou épingle prouvée | `cap sync` et génération gRPC | `plateforme-partagee` |
| 9 | Scripts racine qui sortent verts sans rien lancer | #20732 | retirer ou brancher | chaque script exécute quelque chose | `ingenieur-application` |

## 2. Ce qu'on ne pouvait pas analyser

| Angle mort | Cause | Résolution | État |
|---|---|---|---|
| Type-check et suites de la passerelle et de l'agent | client Prisma impossible à générer derrière le proxy | moteur factice, `../CONFIG.md` | **levé** : 3 374 suites de la passerelle et 53 de l'agent rejouées en session ; restent 3 suites qui exigent le moteur réel et 1 qui exige 4,4 Go |
| Six suites HEIC, AVIF et EXIF de la passerelle | outils d'image absents du conteneur | `apt-get install`, `../CONFIG.md` | **levé** : les six passent |
| `apps/web` en suite complète locale | un rouge de harnais (#20737) | corrigé par #21472 | **levé** : 39 624 verts, 0 rouge |
| Images Docker | aucun registre joignable en session | prouver par `docker.yml` sur `dev` ; ou ouvrir un miroir de registre au proxy des sessions | ouvert, #20730 |
| iOS, SDK, Android | ni Xcode ni SDK Android en session | leurs workflows font foi | ouvert, et dégradé par la ligne suivante |
| Ce qu'une PR a réellement prouvé | CI des PR gelée, CI de `dev` annulée 34 fois sur 40 | décision du porteur : au moins un run concluant par lot sur les zones qu'il touche | ouvert, #21592 et #17051 |
| Traducteur | pile ML trop lourde pour une session, `download.pytorch.org` refusé | ses quatre jobs CI font foi (verts) | accepté tel quel |
| Saisie japonaise, chinoise, coréenne dans un vrai navigateur (#20752) | pas de navigateur avec méthode de saisie en session | recette manuelle sur staging, Chrome et Safari | ouvert, au porteur |
| Performance | aucun banc rejoué par cette passe | bancs Android sur appareil dans `../benchmarks/` ; rien pour le web ni la passerelle | ouvert |
| Audit application par application, phases A à E | jamais commencé | skill `application-audit`, une application par passe, la passerelle d'abord | ouvert |

## 3. La cause commune

Les lignes 1, 1 bis, 2, 4 et 5 ont la même origine : un lot fusionné sans qu'aucune CI ne l'ait jugé, puis une CI de `dev` annulée par le lot suivant avant de conclure. Sur les runs concluants récents, `ios.yml` est vert 1 fois sur 23, `sdk-tests.yml` 1 sur 26, `android.yml` 7 sur 46. Corriger chaque rouge à la main ne tient pas : il en revient un par nuit. La décision est dans #21592 et #17051, et elle revient au porteur.

## 4. Ordre

1. Fusionner les PR #22672, #22690, #22685 et celle de #22666.
2. Trancher #21592 : sans run concluant, rien de ce plan ne reste vert.
3. #20730 pour l'agent, puis pour le web.
4. #20731, #22687, #20732.
5. Première passe `application-audit` sur `services/gateway`.
