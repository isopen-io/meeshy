# Workflow « web : pièces jointes, My Kernel et stickers »

`meeshy-web-attachements.js` développe sur `apps/web` les pièces jointes, le coffre My Kernel et les stickers, jusqu'à l'iso d'`apps/ios`. **Une revue par Fable en effort maximal juge chaque lot à la fin de son développement**, et le lot n'est fusionné qu'une fois sa revue soldée.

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
| `domaines` | les quatre | `socle` (panneau d'ajout), `pieces-jointes`, `stickers`, `kernel` |
| `issues` | inventaire | une liste de numéros imposée, qui remplace l'inventaire |
| `seulement` / `sauter` | tous / aucun | des listes de clés de lots |
| `lotsMax` | 6 | le nombre de lots par tour |
| `toursRevue` | 3 | le nombre de cycles revue Fable → correction pour un lot |
| `fusionner` | `true` | `false` laisse la PR ouverte une fois sa revue soldée |
| `revueFinale` | `true` | la revue Fable d'ensemble en fin de tour |
| `qualite` | `extra` | `extra` : opus en effort xhigh pour développer, corriger et fusionner ; `standard` : opus en effort high |
| `essais` | 2 | le nombre de tours de correction quand les gates sont rouges |

## Déroulé

1. **Inventorier** (opus). L'agent balaye les issues web ouvertes du périmètre (sous-issues, recherches, milestones des stickers, du Kernel et du panneau d'ajout). Il écarte les doublons et les issues propres à iOS ou à Android, puis ouvre celles qui manquent, 12 au plus par tour. Pour le panneau d'ajout, il reprend les clés `web-…` de `meeshy-panneau-d-ajout.js`. Il range les lots dans l'ordre socle → pièces jointes → stickers → Kernel, avec le contrat serveur avant l'écran qui le lit et l'ouverture du coffre web (#21489) avant toute porte vers le Kernel.
2. **Pour chaque lot, un à la fois** (une seule branche vivante sur `apps/web`, donc aucun conflit entre lots) :
   - **Développer** : le workflow `meeshy-issues-dev` s'en charge (TDD, gates web, relecture opus, audit adversarial si le lot est sensible, PR vers `dev`).
   - **Revue Fable** (`model: fable`, `effort: max`, lecture seule). Elle porte sur cinq axes : architecture, optimisation, UI/UX, maintenabilité et sécurité, puis sur les treize dimensions. Chaque constat est vérifié (fichier, ligne, preuve, correction attendue), classé bloquant, important ou mineur, et porte un identifiant stable d'un tour à l'autre.
   - **Améliorer** (opus) : corrige en TDD les constats bloquants et importants, rejoue les gates et pousse. Un constat jugé faux est refusé avec une raison vérifiable, et la revue suivante peut contester ce refus.
   - Le cycle revue → correction recommence jusqu'à une revue sans constat bloquant ni important, dans la limite de `toursRevue` cycles.
   - **Auditer** : si un lot sensible a été corrigé après revue, l'agent `auditeur-adversarial` l'audite de nouveau.
   - **Fusionner** : le guichet fusionne `dev` dans la branche, rejoue les gates sur l'arbre fusionné, fusionne la PR et ferme l'issue avec sa preuve et le bilan de la revue. Il ouvre une issue de suivi par constat restant et par dimension non mûre.
3. **Revue d'ensemble** (Fable max) : elle relit ensemble tout ce que le tour a fusionné. Elle cherche les doublons entre lots, les états répartis, les gardes contournées, les fuites de mémoire aux jonctions, le poids du bundle et les écarts avec iOS. Chaque constat devient une issue, que le tour suivant développe.

Le tour s'arrête au premier lot qu'il ne peut pas fusionner : développement bloqué, revue non soldée, ré-audit rouge ou guichet refusé. Il en donne la raison.

## Ce que le workflow ne fait pas

- La recette sur staging (Chrome, deux comptes) et la promotion en production.
- Les écrans iOS et Android. Un besoin serveur hors de `apps/web` devient un lot de plateforme `serveur` (`services/gateway`, `packages/shared`) ou une issue.
- Trancher une `décision-produit` : une issue qui en attend une est écartée de l'inventaire.
