# Meeshy en autonomie, sur ce Mac

Un modèle local développe les issues de Meeshy jour et nuit. Le pilote tient le cycle : il refuse une étape dont la preuve manque. Aucun abonnement, aucun code envoyé à un fournisseur d'IA.

## Installer et démarrer

```bash
scripts/swe/meeshy-auto.sh installer     # une fois ; se relance sans risque
meeshy-auto demarrer                     # tourne, et repart avec le Mac
```

Il faut un Mac Apple Silicon de 48 Go, 120 Go libres, Xcode et Homebrew. L'installateur ajoute le reste : modèle (21 Go), OpenCode, Claude Code, Codex, bac à sable, runtime iOS, deux simulateurs, compte de recette sur le staging, services.

## Au quotidien

| Commande | Effet |
|---|---|
| `meeshy-auto etat` | services, réglages, lots |
| `meeshy-auto journal` | suit la boucle en direct |
| `meeshy-auto ajouter <issue>` | passe cette issue en premier |
| `meeshy-auto pause` / `reprendre` | suspend entre deux lots |
| `meeshy-auto oublier <issue>` | relance un lot arrêté, à la même étape |
| `meeshy-auto specifier "ce que je veux"` | le modèle rédige une issue ; `ouvrir <fichier> "<jalon>"` l'ouvre |
| `meeshy-auto fumee staging` ou `production` | ouvre l'app de `dev` au simulateur face à ce serveur |
| `meeshy-auto session claude` | tu travailles toi-même, avec le modèle local (`codex`, `opencode`) |
| `meeshy-auto verifier` | contrôle chaque pièce |
| `meeshy-auto arreter` | arrête tout ; le lot reprendra |

## Régler

`meeshy-auto regler <clé> <valeur>`

| Clé | Valeurs | Défaut |
|---|---|---|
| `agent` | `opencode`, `claude`, `codex` | `opencode` |
| `choix` | `auto` : les issues étiquetées `agent-local`, puis toute issue prête et sans risque ; `etiquette` : les étiquetées seulement | `auto` |
| `fusion` | `brouillon` : tu fusionnes ; `auto` : un lot prouvé, non sensible, vu à l'écran, entre seul dans `dev` | `brouillon` |
| `natif` | `accord` : tu lis le diff iOS ou Android avant son exécution ; `auto` : le pilote l'exécute, sauf ligne suspecte. Avec `accord`, la boucle ne choisit pas seule un lot iOS ou Android : ajoute-le par `ajouter` | `accord` |

## Le cycle

| Étape | Ce que le pilote exige pour passer |
|---|---|
| prêt | auteur de l'équipe, jalon, Contexte, Critère de fin, aucune décision en attente, lot libre |
| plan | un plan écrit ; aucun code gardé |
| témoin | seuls des tests changent, et ils tombent sans le code |
| code | les témoins sont intacts ; types, suites, cliquets et tailles sont verts, ou rouges à l'identique sur `dev` |
| relecture | une session neuve, dont rien n'est gardé, accepte sans constat bloquant |
| fusion | `dev` entre dans la branche ; les portes sont rejouées sur l'arbre fusionné |
| recette | l'app du lot tourne au simulateur ou au navigateur, connectée au staging ; un critère faux renvoie au code |
| PR | le commit poussé est celui qui a été jugé |
| clôture | la PR est fusionnée et la CI de `dev` est verte ; sans écran vérifié, l'issue reste ouverte |

Une panne du Mac (réseau, disque, simulateur) ne condamne pas un lot : la boucle réessaie trois fois, et se met en pause si deux lots de suite tombent pour cette raison. Avant le jugement final, les dépendances se réinstallent à neuf : le modèle ne peut pas truquer les outils qui le jugent.

Un lot arrêté garde son travail dans `.git/swe/<issue>/` et ne bloque pas les suivants. La boucle attend d'elle-même quand 8 PR attendent ta relecture, sous 40 Go libres, ou sur batterie faible. Elle relance le modèle s'il se fige, et se met à jour depuis `dev`.

## Où vit quoi

- `~/MeeshyAuto/depot` : le clone de service. `~/MeeshyAuto/v2_meeshy-swe` : l'arbre du modèle. `~/MeeshyAuto/v2_meeshy-natif` : l'arbre où iOS et Android se compilent, hors de portée du modèle. Ton dépôt n'est jamais touché.
- `~/MeeshyAuto/journaux` : les journaux du modèle et de la boucle.
- Le trousseau : le mot de passe du compte de recette.

## Limites

- **Les lots sensibles** (cryptographie, accès, schéma, présence, protocole) restent en brouillon : l'audit `auditeur-adversarial` passe avant la fusion.
- **La production** se lit seulement : l'app s'y ouvre sans compte, sur un simulateur effacé à chaque fois. Aucun déploiement, aucune migration.
- **Les fichiers protégés** : dépendances, scripts, CI, infrastructure, fichiers de build. Le pilote refuse un lot qui les touche.
- **Le traducteur** (Python) n'a pas de porte : ces lots sont refusés. **Android** se compile et se teste, mais son écran n'est pas encore vérifié.
- **iOS et Android s'exécutent hors du bac à sable**, avec tes droits : Xcode et Gradle n'y tournent pas. Une suite de tests au simulateur peut lire tes fichiers. Le filtre de `natif auto` arrête les lignes suspectes connues ; ce n'est pas une barrière. Garde `accord` si tu veux avoir lu chaque ligne qui s'exécute avec tes droits.
- Le modèle lit l'écran en texte, pas en image : il voit un libellé faux, pas un mauvais alignement. Les captures avant et après sont dans le dossier du lot.
- Un test déjà présent et modifié par le lot est signalé dans la PR, et bloque la fusion automatique : il a pu être affaibli.
- Le compte de recette du staging est accessible au code du lot pendant une recette web. Il n'a aucun droit particulier.
- Le relecteur est le même modèle que l'auteur. Il attrape des oublis, il ne remplace pas ta relecture.
- Le bac à sable protège les secrets, pas l'accès à Internet.
- Un seul lot à la fois. Le modèle occupe 28 Go : évite un gros travail à côté.
