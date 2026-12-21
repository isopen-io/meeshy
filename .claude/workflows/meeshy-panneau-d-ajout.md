# Workflow « panneau d'ajout et Kernel » (#22411)

`meeshy-panneau-d-ajout.js` implémente de bout en bout la vue finale [`docs/product/panneau-d-ajout-vue-finale.md`](../../docs/product/panneau-d-ajout-vue-finale.md) : le (+) qui déplie le panneau d'ajout sous la barre, la même feuille sur une scène, l'onglet Meeshy et le Kernel. La planche du 4 décembre ([`docs/product/kernel-attachements/`](../../docs/product/kernel-attachements/)) reste la source du Kernel, de ses alertes et des destinations. L'état vit dans le milestone #322.

**Une chaîne par session : `ios` d'abord, puis `android` et `web`, qui reproduisent iOS.** La chaîne `serveur` peut tourner en parallèle de `ios`.

## Lancer

```
Lance le workflow meeshy-panneau-d-ajout avec { "plateforme": "ios" }
```

```
Lance le workflow meeshy-panneau-d-ajout avec { "plateforme": "serveur" }
```

Une fois des lots iOS fusionnés :

```
Lance le workflow meeshy-panneau-d-ajout avec { "plateforme": "android" }
```

```
Lance le workflow meeshy-panneau-d-ajout avec { "plateforme": "web" }
```

| Argument | Défaut | Rôle |
|---|---|---|
| `plateforme` | `ios` | la chaîne de la session : `ios`, `serveur`, `android` ou `web` |
| `attribution` | aucune | les lignes de pied de commit de la session |
| `seulement` / `sauter` | tous / aucun | listes de clés de lots |
| `qualite` | `extra` | `extra` : développement, relecture, corrections et guichet par opus en effort maximal ; `standard` : le régime économique de `meeshy-issues-dev` |
| `syncMinutes` | 5 | `dev` est refusionnée dans la branche au début de chaque étape, avant chaque push, toutes les N minutes, et juste avant la fusion |
| `fusionner` | `true` | `false` laisse les PR ouvertes, empilées |
| `milestone` | 322 | le milestone des sous-issues |
| `chantier` | 22411 | l'issue parente |
| `essais` | 2 | le nombre de tours de correction d'un rouge |

Reprise : relancer avec la même `plateforme`. Les lots fermés sont sautés, et la chaîne repart au premier lot ouvert.

## Ne rien réimplémenter

Avant sa première ligne, chaque lot inventorie dans `dev` ce qui fait déjà, en tout ou en partie, ce qu'il doit livrer (comportement → fichier:ligne → réutilisé, étendu, extrait ou absent). L'inventaire est commenté sur l'issue et repris dans la PR (« Existant réutilisé »). Seul l'absent s'écrit à neuf. La relecture cherche les doublons : un type, une vue, un service ou une clé qui existait sous un autre nom bloque le lot jusqu'à ce qu'il soit migré sur l'existant.

## Les lots

iOS, Android et web jouent les mêmes douze lots, préfixés par la plateforme (`ios-…`, `android-…`, `web-…`) :

| Clé | Ce que le lot livre | Écrans |
|---|---|---|
| `panneau-socle` | K56 `MeeshyAddPanel` : le (+) déplie le panneau, avec les neuf onglets en bas, les filtres en haut et la poignée de défilement rapide à droite. Les onglets existants y passent sans rien perdre. | P, P5 |
| `galerie` | Récents, Favoris, Vidéos, Images, et les collections fusionnées par nom | P2 |
| `recents-usage` | Récents : tout ce qui se partage (conversations, amis, contacts, scènes, réels compris), rangé selon l'usage, la tuile « Tout » en tête de chaque section | P1 |
| `fichiers` | les fichiers déjà passés par Meeshy, puis « Parcourir » | P3 |
| `meeshy-espace` | scènes, stories, réels, publications, conversations, médias, audios, documents ; recherche par publication ; référence d'origine ; destinations | P4, K4 |
| `kernel-durcissement` ⚠ | le Kernel existant tient sa promesse avant toute nouvelle porte : rien en clair sur disque, quitter révoque la session, N1 à N14 conformes, témoins de `KernelVaultModel` | relevé du document, G |
| `kernel-panneau` ⚠ | le Kernel dans le panneau, sans cadenas, verrouillé dès qu'on en sort, avec la minute d'un dossier | K1–K3 |
| `garder-dans-kernel` ⚠ | garder une story, un réel, une publication ou un de leurs médias | K4, D |
| `ajouter-au-kernel-partout` ⚠ | « Ajouter au Kernel » dans l'appui long et le « ⋯ » de chaque média, document, son et publication enregistrable, et dans la Galerie ; feuille et toast | G1–G8 |
| `scene-feuille` | la porte « Ajouter » d'une scène ouvre le panneau en feuille, « Poser (n) » | C1, C2 |
| `scene-document-chip` | un document posé en chip cliquable, la visionneuse, la story en pause. **Attend** `serveur-document-sur-scene`. | C3, C4 |
| `retrait-ancien` | le retrait de la feuille Sources modale et des anciennes portes, seulement si l'écran F est entièrement livré | F, E |

Serveur, dans l'ordre : `serveur-document-sur-scene` ⚠ · `serveur-recherche-mes-medias` ⚠.

⚠ = lot sensible : l'agent `auditeur-adversarial` l'audite avant la fusion. Les deux lots serveur sont traités comme sensibles (contrôle d'accès).

## Les deux attentes

1. **iOS est la référence.** Un lot Android ou web ne part qu'une fois l'issue de son jumeau `ios-<clé>` fermée. Sinon la chaîne s'arrête sur ce lot, en le disant (« en attente »).
2. **Le contrat serveur avant l'écran.** `scene-document-chip` attend `serveur-document-sur-scene`, quelle que soit la plateforme.

## Pourquoi il n'y a pas de conflit

Ce sont les règles du workflow `meeshy-profil-vue-finale`, reprises telles quelles :
- chemins disjoints entre chaînes (`apps/ios` + `packages/MeeshySDK` ; `apps/android` ; `apps/web` ; `services/gateway` + `packages/shared`) ;
- un seul lot ouvert par chaîne ;
- `dev` fusionnée DANS la branche avant chaque fusion, ses corrections gardées, les gardes rejouées sur l'arbre fusionné.

Un besoin hors de ses chemins devient une issue, pas un commit.

## Avant le premier lancement

- La planche et ce workflow doivent être sur `dev`.
- Les points ouverts n'empêchent pas de partir : la place de l'onglet Contact, le Sondage sur une scène, les décisions L1 à L6 du Kernel. Les lots concernés appliquent le choix de la planche et le disent dans leur PR.

## Ce que le workflow ne fait pas

- La recette sur appareil et sur staging, et la promotion en production.
- Le Kernel sur le web et sur Android quand il n'y existe pas encore : il dépend de #21489. Les lots `kernel-durcissement`, `kernel-panneau`, `garder-dans-kernel` et `ajouter-au-kernel-partout` de ces plateformes s'arrêtent tant que le coffre n'y est pas servi, et le disent.
