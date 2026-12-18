# Workflow « web : zone de saisie, pièces jointes, My Kernel et stickers »

`meeshy-web-attachements.js` développe sur `apps/web` la zone de saisie, les pièces jointes, le coffre My Kernel et les stickers, jusqu'à l'iso d'`apps/ios`. **Une revue par Fable en effort maximal juge chaque lot à la fin de son développement.** Le lot est fusionné dans `dev` dès que sa revue est soldée, sans attendre la CI, et le lot suivant corrige les erreurs que la CI de `dev` a relevées.

L'état vit dans les issues : le parapluie #24407 (`clé de chantier : web-attachements`) et ses sous-issues.

## Lancer

```
Lance le workflow meeshy-web-attachements avec { "attribution": "<lignes de pied de commit de la session>" }
```

Un tour prend au plus `lotsMax` lots. Pour reprendre, on relance : les issues fermées sont sautées, et l'inventaire reprend les issues de suivi et les constats de la revue d'ensemble.

| Argument | Défaut | Rôle |
|---|---|---|
| `attribution` | aucune | les lignes de pied de commit de la session |
| `parapluie` | #24407, retrouvé par sa clé | l'issue parente du chantier |
| `domaines` | les cinq | `socle` (panneau d'ajout), `saisie` (zone de saisie), `pieces-jointes`, `stickers`, `kernel` |
| `issues` | inventaire | une liste de numéros imposée, qui remplace l'inventaire |
| `seulement` / `sauter` | tous / aucun | des listes de clés de lots |
| `lotsMax` | 6 | le nombre de lots par tour |
| `toursMax` | 4 | le nombre de tours enchaînés sans arrêt |
| `dejaPublies` | `[]` | clés des lots dont la PR existe déjà : ils ne reçoivent pas la règle « PR en brouillon dès le premier push » (ce qui garde leur cache à la reprise) |
| `toursRevue` | 3 | le nombre de cycles revue Fable → correction pour un lot |
| `fusionner` | `true` | `false` laisse la PR ouverte une fois sa revue soldée |
| `revueFinale` | `true` | la revue Fable d'ensemble en fin de tour |
| `qualite` | `auto` | `auto` : chaque étape prend le modèle du tableau « Quel modèle à quelle étape » ; `extra` : Opus partout sauf la revue (Fable) |
| `essais` | 2 | le nombre de tours de correction quand les gates sont rouges |

## La zone de saisie fait partie du chantier

Le domaine `saisie` couvre tout le composer, en conversation, en fil de discussion, en commentaire et en édition d'un message envoyé :
- le champ de texte ;
- la bande des pièces jointes : aperçus, progression, retrait, réordre ;
- le glisser-déposer et le collage ;
- la réponse et la citation ;
- les mentions, la mise en forme, les emoji et la pastille de langue ;
- le bouton d'envoi et ses états ;
- l'enregistrement vocal ;
- le brouillon, qui survit au rechargement de la page, pièces en cours comprises ;
- l'émission de frappe ;
- les refus, et l'accès invité ou chiffré.

Ce domaine se développe avant les pièces jointes, les stickers et le Kernel, qui posent tous leur contenu dans le composer.

## Quel modèle à quelle étape

| Étape | Modèle | Pourquoi |
|---|---|---|
| Inventaire | Opus, effort high | trier, dédoublonner, ordonner et juger la complexité demande du jugement |
| Développement d'un lot **simple** non sensible | Sonnet pour écrire, prouver et ouvrir la PR ; Opus relit (régime `standard` de `meeshy-issues-dev`) | une exécution cadrée par l'issue et les tests n'a pas besoin du modèle le plus cher |
| Développement d'un lot **sensible ou complexe** | Opus, effort xhigh, de bout en bout (régime `extra`) | chiffrement, Kernel, état partagé, pipeline : une erreur coûte cher |
| Revue de fin de lot et revue d'ensemble | **Fable, effort max** | le regard le plus exigeant, à chaque fin de travail |
| Correction après revue | Opus si le lot est sensible, si un constat **bloquant** porte sur la sécurité ou l'architecture, ou s'il y a plus de 4 constats ; sinon Sonnet, effort high | une correction locale (libellé, accessibilité, re-rendu) reste mécanique |
| Nouvel audit adversarial | Opus, effort xhigh | il cherche à casser |
| Santé de dev (lecture de la CI) | Sonnet, effort medium | une lecture de journaux, sans jugement de conception |
| Guichet de fusion | Sonnet, effort high ; Opus pour un lot sensible | fusionner et rejouer les gates est mécanique ; un conflit sur du code sensible ne l'est pas |

L'inventaire classe chaque lot `simple` ou `complexe`. En cas de doute, il le classe `complexe`.

## Déroulé : en continu, sans jamais attendre la CI

Le développement va d'un trait. Un lot se vérifie par la lecture du code et par les gates locaux (suite `apps/web`, `tsc`, build, cliquets). **Aucune étape n'attend la CI.** Elle part d'elle-même quand un lot est fusionné dans `dev`, et son verdict est lu par le lot suivant.

1. **Inventorier** (Opus) : l'agent balaye les issues web ouvertes du périmètre. Il ouvre celles qui manquent, 12 au plus par tour, classe chaque lot `simple` ou `complexe`, et les range par dépendance : zone de saisie et socle du panneau d'ajout → pièces jointes → stickers → Kernel. Le contrat serveur passe avant l'écran qui le lit, et le coffre web (#21489) avant toute porte vers le Kernel.
2. **Pour chaque lot, un à la fois** (une seule branche vivante sur `apps/web`) :
   - **Santé de dev** (Sonnet) : `node scripts/ci/dev-verte.mjs`, puis les journaux des jobs rouges. L'agent relève chaque erreur encore présente sur la tête de `dev`. Il note un run en cours sans l'attendre.
   - **Développer** (`meeshy-issues-dev`, Sonnet ou Opus) : après la synchronisation de `dev`, le lot corrige **d'abord** les erreurs de CI relevées, puis développe d'un trait et se vérifie en local.
   - **Revue Fable max** → **Améliorer**, jusqu'à une revue sans constat bloquant ni important, en `toursRevue` cycles au plus. **Auditer** de nouveau un lot sensible corrigé après revue.
   - **Santé de dev**, relue juste avant la fusion : la CI du lot précédent a pu conclure entre-temps.
   - **Fusionner** : le guichet fusionne `dev` dans la branche, **corrige les erreurs de CI vues**, rejoue les gates locaux sur l'arbre fusionné, puis refusionne `dev` si elle a avancé. Il fusionne aussitôt, sans attendre checks ni CI. La poussée sur `dev` lance `ci.yml` ; le guichet note l'id du run sans l'attendre. Il ferme ensuite l'issue avec sa preuve et ouvre les issues de suivi.
3. **Revue d'ensemble** (Fable max) en fin de tour. Ses constats deviennent des issues, que le tour suivant reprend.
4. **Tour suivant** : nouvel inventaire, jusqu'à `toursMax` tours ou jusqu'à ce qu'il ne reste plus de lot. La santé de `dev` est relue une dernière fois à la fin.

Un lot qui échoue (développement bloqué, revue non soldée, ré-audit rouge, fusion refusée) **n'arrête pas le chantier**. Seuls les lots qui dépendent de lui attendent, et tous reviennent à l'inventaire du lancement suivant.

Une erreur de CI de `dev` peut se trouver hors de `apps/web`. Le lot touche alors le seul fichier fautif, au minimum, en gardant les corrections déjà présentes sur `dev`, et le dit dans sa PR.

## Ce que le workflow ne fait pas

- La recette sur staging (Chrome, deux comptes) et la promotion en production.
- Les écrans iOS et Android. Un besoin serveur hors de `apps/web` devient un lot de plateforme `serveur` (`services/gateway`, `packages/shared`) ou une issue.
- Trancher une `décision-produit` : une issue qui en attend une est écartée de l'inventaire.
