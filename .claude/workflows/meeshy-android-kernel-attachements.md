# Workflow « attachement avec Kernel sur Android » (#24406)

`meeshy-android-kernel-attachements.js` développe de bout en bout, sur `apps/android`, tout ce qui sert à attacher : **la zone de saisie** ([`barre-de-saisie-vue-finale.md`](../../docs/product/barre-de-saisie-vue-finale.md), #21965), **le panneau d'ajout** ([`panneau-d-ajout-vue-finale.md`](../../docs/product/panneau-d-ajout-vue-finale.md), #22411) et **le Kernel, coffre compris** (moitié Android de #21489). Chaque lot est relu par **fable** avant sa fusion, et la chaîne entière est relue d'un bloc à la fin.

## Lancer

```
Lance le workflow meeshy-android-kernel-attachements avec { "attribution": "<lignes de pied de commit de la session>" }
```

Reprise : relancer avec les mêmes arguments. Les lots dont l'issue est fermée sont sautés.

| Argument | Défaut | Rôle |
|---|---|---|
| `attribution` | aucune | les lignes de pied de commit de la session |
| `seulement` / `sauter` | tous / aucun | clés de lots (`barre-socle` ou `android-barre-socle`) |
| `qualite` | `auto` | `auto` : le modèle suit le niveau du lot (ci-dessous) ; `extra` : opus partout ; `standard` : sonnet partout sauf relecture et lots sensibles |
| `attendreIos` | `true` | un lot du panneau attend que son jumeau `ios-<clé>` soit livré sur `dev` (issue fermée, ou PR fusionnée qui la cite) |
| `toursFable` | 2 | tours relecture fable → amélioration avant la contre-vérification finale |
| `fusionner` | `true` | `false` laisse les PR ouvertes, relues |
| `essais`, `syncMinutes`, `repo`, `base`, `milestone`, `chantier` | 2, 5, `/home/user/meeshy`, `dev`, 322, 22411 | comme `meeshy-panneau-d-ajout` |

## Le rythme : aucune attente de la CI (directive du 2026-12-18)

- Un lot se développe **d'un trait**, vérifié par la lecture du code et les gardes locales Android (le compilateur Android n'est joignable que par la CI).
- **Au début de chaque lot et juste avant chaque fusion** : `dev` est rapatriée dans la branche, les derniers runs **terminés** d'`android.yml` (sur `dev` et sur les branches des lots précédents) sont lus, et leurs rouges sous `apps/android/` sont corrigés d'abord. Un run en cours n'est pas un verdict : on ne l'attend pas.
- **En fin de lot** : la CI de la branche est lancée (`workflow_dispatch`) sans être attendue, et la PR fusionne aussitôt dans `dev`. Le push sur `dev` relance `android.yml` : le lot suivant en lira le verdict.
- **Après le dernier lot**, et là seulement, **Solder la CI** attend le verdict du dernier push sur `dev` et corrige jusqu'au vert.

## Le bon modèle au bon endroit

| Étape | Modèle |
|---|---|
| Ouvrir les issues, relever les jumeaux iOS | sonnet (effort bas) : mécanique |
| Développer un lot **simple** (surface qui reproduit un jumeau iOS livré, peu d'état) | sonnet |
| Développer un lot **complexe** (état partagé, geste, loi pure, composant de kit) ou **sensible** (crypto, accès, présence, carnet) | opus en effort maximal ; auditeur-adversarial en plus pour le sensible |
| Relire | **fable** |
| Améliorer | opus pour un lot sensible, un constat bloquant, ou un important sur un lot complexe ; sonnet sinon |
| Fusionner | sonnet ; opus reprend seulement si sonnet s'arrête devant un conflit ou un rouge qui demande un jugement |
| Solder la CI après le dernier lot | sonnet |
| Bilan de la chaîne | **fable** |

## Par lot

1. **Ouvrir** : l'issue du lot est retrouvée (issue indiquée, sinon `clé de lot : android-<clé>`) ou ouverte, milestone 322, sous sa parente (#21965 pour la barre, #22411 pour le panneau et le Kernel, #21489 pour le coffre).
2. **Développer** : d'un trait — rouges de la CI déjà vus corrigés, inventaire de l'existant, branche poussée tôt, TDD vérifié par le code et les gardes locales, PR vers `dev` ; audit adversarial des lots sensibles.
3. **Relire (fable)** : lecture seule du diff sur neuf axes — architecture, performance, mémoire, fluidité, UI/UX et conformité au code iOS, accessibilité, maintenabilité, sécurité, complétude. Chaque constat cite fichier et ligne, avec sa gravité ; ce qui sort du périmètre devient un suivi.
4. **Améliorer** : bloquants et importants corrigés en TDD, une issue par suivi, sans attendre de CI. Fable contre-vérifie au tour suivant, y compris les constats écartés. Un bloquant qui survit ⇒ la PR reste ouverte.
5. **Fusionner** : `dev` rapatriée, rouges vus corrigés, gardes locales, CI de la branche lancée sans attente, fusion, issue fermée avec sa preuve et la synthèse fable.

À la fin, **Bilan (fable)** relit ensemble tous les lots livrés : doublons entre lots, frontières de modules, priorité de la bande au-dessus du champ, parcours complet écrire → (@) → (+) → choisir → Kernel → joindre → envoyer, surfaces de sécurité ouvertes par la composition. Chaque constat devient une issue ; un compte rendu daté est commenté sur #22411.

## Les lots

Chaque spécification a une seule source, que le lot lit : l'entrée `CLIENT` de même clé dans `meeshy-panneau-d-ajout.js`, ou les lois et décisions citées des deux planches. Seul le coffre porte la sienne ici. Un lot en attente n'arrête que ceux qui dépendent de lui.

| Lot | Niveau | Source | Dépend de |
|---|---|---|---|
| `kernel-coffre` | sensible | ce workflow | — |
| `barre-socle` | complexe | barre : lois 1, 2, 3, 6, 8, 10 ; déc. 15, 16, 17, 21, 22 | — |
| `barre-bande` | complexe | barre : lois 9, 12 ; déc. 1, 2, 6, 8, 14, 18, 22 | `barre-socle` |
| `barre-mentions` | sensible | barre : lois 10, 14 ; déc. 2–5, 10, 17 | `barre-bande` |
| `barre-compteur` | simple | barre : loi 13 ; déc. 23 | `barre-socle` |
| `barre-enregistrement` | complexe | barre : lois 5, 6, 7 | `barre-socle` |
| `panneau-socle` | complexe | `CLIENT` | `barre-socle` |
| `panneau-en-ligne` (#22696) | complexe | panneau : déc. 1, 2, 7, 19 | `panneau-socle` |
| `panneau-graine` | complexe | panneau : déc. 6, 8, S1, S6 | `panneau-socle` |
| `galerie`, `fichiers` | simple | `CLIENT` | `panneau-graine` |
| `recents-usage`, `meeshy-espace` | complexe | `CLIENT` | `panneau-graine` |
| `panneau-contact` | sensible | panneau : déc. 14 | `panneau-graine` |
| `panneau-stickers-emoji-sondage-position` | complexe | panneau : déc. 15 | `panneau-en-ligne`, `panneau-graine` |
| `barre-sticker-suggere` | simple | barre : loi 11 ; déc. 9, 12, 19 | `barre-bande`, onglet Stickers |
| `panneau-simplification` (#23120) | complexe | panneau : déc. 22 | onglets Stickers, Galerie, Fichiers, Meeshy |
| `kernel-durcissement` | sensible | `CLIENT` | `kernel-coffre` |
| `kernel-panneau` | sensible | `CLIENT` | `kernel-durcissement`, `meeshy-espace` |
| `ajouter-au-kernel-partout` | sensible | `CLIENT` + loi 15 de la barre | `kernel-durcissement` |
| `garder-dans-kernel` | sensible | `CLIENT` | `kernel-panneau` |
| `scene-feuille` | complexe | `CLIENT` + déc. S1 | `panneau-graine` |
| `scene-document-chip` | complexe | `CLIENT` | `scene-feuille`, contrat serveur |
| `retrait-ancien` | simple | `CLIENT` | tous les autres |

## Ce que le workflow ne fait pas

La recette sur appareil Android réel et sur staging, et la promotion en production. Il ne touche que `apps/android/` ; un besoin serveur ou partagé devient une issue pour sa chaîne. Il ne touche pas à la lecture des vocaux (chantier #15462), seulement à leur prise.
