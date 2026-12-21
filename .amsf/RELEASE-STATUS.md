# Statut de release par application

Passe du 2026-12-07 sur `dev` @ `57d3e4e79e` (2026-12-07). Statuts : PASS, FAIL, BLOCKED, NOT VERIFIED, NOT APPLICABLE. Un statut ne devient PASS que sur preuve ; « CI » dit que la preuve est un job de `dev`, pas un rejeu en session. Mesures : `baselines/2026-12-07.md`. La passe précédente est dans l'historique git de ce fichier.

| Application | Build | Type-check | Tests | Image livrée = lockfile testé | Sécurité des dépendances | Statut |
|---|---|---|---|---|---|---|
| `packages/shared` | PASS | PASS | PASS (11 630) | NOT APPLICABLE | PASS | **PASS** |
| `packages/design-tokens` | NOT APPLICABLE | NOT APPLICABLE | PASS (29) | NOT APPLICABLE | PASS | **PASS** |
| `apps/web` | PASS | PASS | PASS (39 624) | FAIL (#20730) | PASS à l'exécution ; `tar` en outillage (#22687) | **BLOCKED** (#20730) |
| `services/gateway` | PASS (CI) | PASS | FAIL : 2 suites, 10 tests (PR #22672, #22690) ; 10 autres suites rouges par environnement | PASS (#11546) | FAIL : `dompurify`, `ws` (#22666) | **FAIL** |
| `services/agent` | PASS (CI) | PASS | PASS (512) | FAIL (#20730) | FAIL : `ws` (#22666) | **BLOCKED** (#20730) |
| `services/translator` | NOT VERIFIED | NOT APPLICABLE | PASS (CI, 4 jobs) | NOT VERIFIED | NOT VERIFIED | **NOT VERIFIED** |
| `apps/ios` | NOT VERIFIED | NOT APPLICABLE | FAIL (CI, 6 témoins) | NOT APPLICABLE | NOT VERIFIED | **FAIL** (PR #22658) |
| `packages/MeeshySDK` | FAIL (CI) jusqu'à `4631c5797` ; correctif `436050918e` non encore rejoué | NOT APPLICABLE | NOT VERIFIED | NOT APPLICABLE | NOT VERIFIED | **NOT VERIFIED** |
| `apps/android` | PASS (CI, assemble) | NOT APPLICABLE | FAIL (CI, cliquet des routes) | NOT APPLICABLE | NOT VERIFIED | **FAIL** (PR #22685) |

Non vérifié pour les neuf : lint (aucun script, #20732), performance par cette passe (les bancs Android de `benchmarks/` sont ceux d'autres lots), sécurité de la surface applicative, revue indépendante.

## Monorepo

**FAIL.** Trois rouges de tests sur la tête de `dev` (passerelle, iOS, Android), deux images qui ne contiennent pas les versions testées, et deux paquets servis sous avis de sécurité. Le plan de résolution est `reports/2026-12-07-plan-de-resolution.md`.

## Déploiement

Aucun déploiement par cette passe. `docker.yml` est vert sur `dev` (52 runs sur 52).
