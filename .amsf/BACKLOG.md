# Index des issues ouvertes par les passes

L'état se lit dans l'issue. Ce fichier ne le recopie pas.

| Issue | Objet | Passe |
|---|---|---|
| #20730 | les images embarquent les versions que la CI a testées, épingles racine comprises | 2026-11-27 |
| #20725 (PR #20736) | les épingles de sécurité racine quittent quatre versions vulnérables | 2026-11-27 |
| #20731 | les images tierces des compose de production portent une version exacte | 2026-11-27 |
| #20729 (PR #20735) | les témoins du web ne dépendent plus du fuseau du poste | 2026-11-27 |
| #20732 | un script racine qui se dit test, build ou lint exécute quelque chose | 2026-11-27 |
| #20737 | la garde des `act()` abandonnés passe aussi en suite web complète locale | 2026-11-27 |
| #20734 | le plan de contrôle `.amsf/` entre ou non dans le dépôt | 2026-11-27 |

Issues préexistantes dont ces lots dépendent : #6235 (unité des bornes zod), #11546 (lockfile de l'image passerelle).

## Passe du 2026-11-28 — modern-web-guidance sur `apps/web`

| Issue | Objet |
|---|---|
| #20752 | l'Entrée qui confirme une saisie japonaise, chinoise ou coréenne n'envoie plus le message |
| #20753 | politique de navigateurs du web, et constats du balayage livrés ou refusés un par un |


## Passe du 2026-12-07 — référence rejouée et plan de résolution

| Issue | Objet |
|---|---|
| #22671 | les neuf témoins du talkie de la passerelle repassent au vert |
| #22689 | le manifeste des routes de la passerelle compte ce qu'il liste |
| #22684 | Android : la route « Mes contenus » est classée à porter |
| #22666 | `dompurify`, `ws` et `glob` quittent leurs versions sous avis |
| #22687 | l'outillage ne tire plus `tar` 7 |
| #22668 | `.amsf/` dit l'état du 7 décembre |

Soldées depuis la passe précédente : #20725, #20729, #20752, #20737, et la passerelle de #20730 (par #11546). Toujours ouvertes : #20730 (agent, web), #20731, #20732, #20753. Systémiques, préexistantes : #21592 (la CI de `dev` presque jamais concluante), #17051 (une PR « verte » dont les jobs ont sauté).
