# Workflow « attachement avec Kernel sur Android » (#24406)

`meeshy-android-kernel-attachements.js` développe de bout en bout, sur `apps/android`, le panneau d'ajout et le Kernel du chantier #22411 (milestone 322), **coffre compris** (la moitié Android de #21489). Chaque lot est relu par **fable** avant sa fusion, et la chaîne entière est relue d'un bloc à la fin.

## Lancer

```
Lance le workflow meeshy-android-kernel-attachements avec { "attribution": "<lignes de pied de commit de la session>" }
```

Reprise : relancer avec les mêmes arguments. Les lots dont l'issue est fermée sont sautés.

| Argument | Défaut | Rôle |
|---|---|---|
| `attribution` | aucune | les lignes de pied de commit de la session |
| `seulement` / `sauter` | tous / aucun | clés de lots (`kernel-coffre` ou `android-kernel-coffre`) |
| `attendreIos` | `true` | un lot attend que l'issue de son jumeau `ios-<clé>` soit fermée (iOS est la référence) |
| `toursFable` | 2 | tours relecture fable → amélioration avant la contre-vérification finale |
| `fusionner` | `true` | `false` laisse les PR ouvertes, relues |
| `qualite` | `extra` | `extra` : opus en effort maximal ; `standard` : régime économique de `meeshy-issues-dev` |
| `essais`, `syncMinutes`, `repo`, `base`, `milestone`, `chantier` | 2, 5, `/home/user/meeshy`, `dev`, 322, 22411 | comme `meeshy-panneau-d-ajout` |

## Par lot

1. **Ouvrir** : la sous-issue `clé de lot : android-<clé>` est retrouvée ou ouverte (milestone 322, sous #22411 ; sous #21489 pour le coffre).
2. **Développer** : `meeshy-issues-dev` (cadrage contre `dev`, branche poussée tôt, TDD, revue opus, audit adversarial des lots sensibles, preuve par `workflow_dispatch` d'`android.yml`, PR vers `dev`).
3. **Relire (fable)** : lecture seule du diff sur neuf axes — architecture, performance, mémoire, fluidité, UI/UX et conformité au jumeau iOS, accessibilité, maintenabilité, sécurité, complétude. Chaque constat cite fichier et ligne, avec sa gravité (`bloquant`, `important`, `amelioration`) ; ce qui sort du périmètre devient un suivi.
4. **Améliorer (opus)** : applique bloquants et importants en TDD, ouvre une issue par suivi, rejoue la CI au nouveau SHA. Fable contre-vérifie au tour suivant, y compris les constats écartés. Un bloquant qui survit aux tours ⇒ la PR reste ouverte, non fusionnée.
5. **Fusionner** : guichet — `dev` fusionnée dans la branche (ses corrections gardées), gardes rejouées sur l'arbre fusionné, fusion, issue fermée avec sa preuve et la synthèse fable.

À la fin, **Bilan (fable)** relit ensemble tous les lots livrés : doublons entre lots, frontières de modules, parcours complet panneau → Kernel → joindre → envoyer, surfaces de sécurité ouvertes par la composition. Chaque constat devient une issue ; un compte rendu daté est commenté sur #22411.

## Une seule source de spécification

Ce workflow ne recopie aucune spécification d'écran : chaque lot renvoie à l'entrée `CLIENT` de même clé dans `meeshy-panneau-d-ajout.js` (et à sa constante `COMMUN`). Seul le lot `kernel-coffre`, absent de ce fichier, porte sa spécification ici. Les lots sont ordonnés par dépendances : un lot en attente n'arrête que ceux qui dépendent de lui.

| Lot | Dépend de |
|---|---|
| `kernel-coffre` ⚠ | — |
| `panneau-socle` | — |
| `galerie`, `recents-usage`, `fichiers`, `meeshy-espace`, `scene-feuille` | `panneau-socle` |
| `kernel-durcissement` ⚠ | `kernel-coffre` |
| `kernel-panneau` ⚠ | `kernel-durcissement`, `meeshy-espace` |
| `ajouter-au-kernel-partout` ⚠ | `kernel-durcissement` |
| `garder-dans-kernel` ⚠ | `kernel-panneau` |
| `scene-document-chip` | `scene-feuille`, contrat serveur `serveur-document-sur-scene` |
| `retrait-ancien` | tous les autres |

⚠ = lot sensible : audit par l'agent `auditeur-adversarial` avant la fusion, en plus de fable.

## Ce que le workflow ne fait pas

La recette sur appareil Android réel et sur staging, et la promotion en production. Il ne touche que `apps/android/` ; un besoin serveur ou partagé devient une issue pour sa chaîne.
