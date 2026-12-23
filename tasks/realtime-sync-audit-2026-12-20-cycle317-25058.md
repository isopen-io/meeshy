## Cycle 317 — la TROISIÈME colonne d'enum, et le repli qui ne publie pas tout seul (#25058)

**Date** : 2026-12-20 · **Branche** : `claude/exciting-planck-hc60es` ·
**Issues** : #25058 (soldée) ·
**Lot précédent de la routine** : cycle 316 (#25049), dont ce lot prend le suivi
exact — pour une fois, la chaîne passe bien par l'issue suivante.

### Le relevé d'entrée

| question | commande | verdict |
|---|---|---|
| `dev` est-elle verte ? | `node scripts/ci/dev-verte.mjs` | **0 — VERT**, verdict `success` du 2026-12-20T05:08:29Z, sha `78af9fe7`, événement `schedule`, run 50584344370 (13 commits depuis, dont il ne dit rien) |
| le lot est-il pris ? | `lot-libre.mjs 25058 --moi claude/exciting-planck-hc60es` | **0 — LIBRE** |
| et ses chemins ? | `lot-libre.mjs 25058 --chemins …OutboxRecord.swift …OfflineQueue+UnsentPublications.swift …MessageState+Database.swift` | **0 — aucune branche vivante n'écrit** (relevé complet, distant rafraîchi) |

`dev` fusionnée dans la branche AVANT toute mesure et avant le gel (leçon du
cycle 316) : tête `4e0949356fa`.

### Ce que l'issue demandait, et ce que ce cycle a fait à la place

L'issue proposait une **sonde Swift par `Mirror(reflecting:)`**. Rejetée sur un
fait : **`Mirror` exige une INSTANCE, pas un type**, et Swift n'énumère pas ses
types à l'exécution. La sonde aurait donc eu besoin d'une fabrique par record et
d'une liste de types écrite à la main — c'est-à-dire exactement l'inventaire que
le lot existe pour supprimer.

> **Une forme proposée dans une issue est une hypothèse, pas une spécification.**
> Le cycle 316 avait déjà refusé l'opération que son issue nommait (purge au lieu
> de repli) ; celui-ci refuse le mécanisme. Dans les deux cas le BUT de l'issue
> est tenu — c'est le moyen qui ne survit pas à la lecture.

Le relevé est donc un cliquet de SOURCE
(`scripts/check-grdb-enum-column-fallback.mjs`, job « Gardes iOS (texte,
ubuntu) ») : il croise les types conformes à `FetchableRecord` — c'est lui qui
fait DÉCODER, donc c'est lui le signal, pas `PersistableRecord` — avec les enums
à `rawValue` scalaire, et exige de chaque colonne non optionnelle un repli
(les **deux** chemins de décodage) ou une purge déclarée avec son site.

Bénéfice secondaire, non négligeable dans un conteneur Linux sans `swift` ni
`xcodegen` (#6839) : **ce cliquet se joue ici, entièrement**, et son verdict ne
dépend d'aucun runner Mac.

### Le fait — il y avait bien une troisième colonne

```
Colonnes d'enum de records GRDB : 3 (3 non optionnelles), sur 11 records et 595 enums
  ✓ messages.state → repli de lecture (#25049)
  ✓ outbox.kind    → purge (#24931)
  ✗ outbox.status  → AUCUN remède
```

Et son exposition est réelle, pas théorique.
`UnsentPublication.fetchAll` lit les lignes `.createPost` **sans filtre de
statut** (`kind == createPost`, `cancelRequestedAt == nil`), donc il décode le
statut de CHACUNE. Une seule valeur inconnue faisait lever le `fetchAll` ;
`unsentPublications()` attrape, journalise et rend `[]`. **L'écran « Publications
non envoyées » devenait vide alors que les brouillons étaient là** — l'auteur ne
voyait plus ce qu'il n'avait pas publié.

Le plus instructif est à douze lignes de là : `RecoveredOfflinePost(record:)`
décode la charge en `try?` et rend `nil`, donc une charge illisible ne coûte QUE
sa ligne. **Le bon réflexe était écrit dans le même fichier, une couche trop
bas** — le statut, lui, se décode dans le `fetchAll`, où la tolérance par ligne
n'existe pas.

### Le repli est `.failed`, l'OPPOSÉ de celui de `messages.state`

> **`MessageState` DÉCORE une bulle ; `OutboxStatus` GOUVERNE un envoi.** Le
> repli neutre d'un enum qui décore est celui qui affirme le MOINS (`.sent` :
> une coche au lieu de deux). Le repli neutre d'un enum qui gouverne une action
> est celui qui ne prend **aucune initiative**.

`.pending` aurait rendu la ligne éligible au drain : un statut ajouté par une
version plus récente (une attente, une annulation en cours) se serait mis à
**partir tout seul** — publier au nom de l'auteur ce qu'il n'a pas demandé est un
défaut bien pire que celui qu'on corrige. `.inflight` mentirait sur un envoi que
personne ne porte ; `.exhausted` rangerait la ligne parmi les mortes, que la
rétention balaie — la purge, par un autre chemin. `.failed` laisse la ligne,
la montre, et n'avance que sur le geste de l'auteur — exactement le choix déjà
fait pour une `.inflight` orpheline (#13824).

**Et le repli ne rend pas la ligne envoyable** : le drain (`status = 'pending'`)
comme la rétention (`status IN ('failed','exhausted')`) élisent par un filtre SQL
sur la colonne BRUTE, que `fromDatabaseValue` ne réécrit pas. La ligne devient
**lisible**, ni envoyable ni balayable — et le build qui connaît la valeur la
retrouve intacte.

### Le lot

- `scripts/check-grdb-enum-column-fallback.mjs` — le relevé dérivé, son registre
  de purges déclarées (une exemption dont le site a disparu, ou qui ne dérive
  plus d'`allCases`, rougit) et son `--self-test` : **12 propriétés**, dont
  « UN SEUL des deux chemins de décodage fermé ⇒ rouge » (la propriété que
  #25049 a payée) et la non-vacuité du corpus réel.
- `OutboxStatus+Database.swift` — le repli sur les deux chemins, et les trois
  raisons écrites à la déclaration.
- `OutboxUnknownStatusFallbackTests` — 7 témoins, dont celui qui fige le
  CONTRASTE entre les deux remèdes d'une même table
  (`test_anUnknownKindStillThrows_becauseItsRemedyIsThePurge`), pour qu'un lot
  futur ne les uniformise pas par symétrie apparente.
- ADR `2026-12-20-le-repli-neutre-d-un-enum-qui-gouverne-une-action-n-est-pas-celui-d-un-enum-qui-decore-25058.md` + son entrée dans `decisions.md`.
- `.github/workflows/ios.yml` — le cliquet et son déclencheur de chemin.

### Mesures (arbre fusionné avec `dev` `4e0949356fa`, directive #18654)

| gate | résultat |
|---|---|
| `check-grdb-enum-column-fallback.mjs --self-test` | **vert** — 14 propriétés |
| `check-grdb-enum-column-fallback.mjs` | **vert** — 3 colonnes, 3 remèdes |
| `check_house_rules.sh` | **vert** — 42 règles |
| `check_cohesion_budget.sh` | **vert** — aucun contrevenant neuf |
| `check_test_registration.sh` | **vert** — 2 387 fichiers inscrits |
| `packages/shared` `__tests__/ci/` | **vert** — 32 fichiers, 273 témoins |
| compilation + suites Swift | **CI seule** — ni `swift` ni `xcodegen` en conteneur Linux (#6839) |

**Deux rouges payés en route, tous deux par auto-référence :**

1. L'auto-test vérifiait « une purge dont la dérivation a disparu rougit » en
   pointant le site sur **le script lui-même**, dont le sentinelle faisait partie
   du texte. Il se satisfaisait de sa propre prose.
2. Le doc-comment Swift citait l'ADR par son NOM DE FICHIER, qui porte une date —
   ce que la règle maison `narrative-comment` interdit sous `Sources/`
   (1051 → 1052). `MessageState+Database.swift` cite ses ADR par numéro d'issue :
   c'est la forme, et elle existe pour cette raison.

Le second a d'abord ressemblé à un rouge d'arbre. Le discriminant a été la
commande que le `CLAUDE.md` prescrit — rejouer la garde sur `dev` NU
(`git stash`) : **42 règles tenues**, donc le rouge était bien à moi.

**Et un troisième défaut, qu'aucun rouge n'a signalé — c'est le pire des
trois.** Le premier jet déclarait la racine `apps/ios/MeeshyNotificationService`,
qui **n'existe pas** : la cible s'appelle `MeeshyNotificationExtension`.
`existsSync` la sautait en silence, et le cliquet rendait un verdict VERT en
ayant lu une racine de moins que ce qu'il annonçait. Trouvé en relisant mon
propre diff pendant que les runs attendaient, pas par un témoin.

> **Le cliquet venait de reproduire, dans sa propre plomberie, le défaut qu'il
> existe pour fermer.** Son en-tête cite la doctrine du dépôt — « un relevé vide
> rend zéro contrevenant, et zéro contrevenant a la forme d'une autorisation » —
> et il l'appliquait à son CORPUS de records sans se l'appliquer à ses RACINES.
> Un corpus amputé et un corpus vide se trompent de la même façon ; seul le
> second avait un garde.

Une racine déclarée et absente est désormais un **échec** (code 2), jamais un
saut, et deux propriétés de plus le tiennent. La liste couvre les cinq cibles
embarquées, pas seulement `Sources` — une extension persiste, elle aussi. La
mesure le confirme : le corpus est passé de **595 à 596 enums** à rawValue
scalaire. Le verdict, lui, n'a pas bougé (3 colonnes, 11 records) — ce qui est
la seule raison pour laquelle ce défaut n'a coûté que de la relecture.

### Le quatrième défaut, trouvé par la CI — et le seul qui ait coûté un cycle

Le premier dispatch a rendu `CI` **rouge** sur
`journal-one-file-per-entry-guard` : un fichier de `decisions/` commence par
`## ` et n'en porte **qu'un**. Mon ADR commençait par `# ` et en portait huit.
Les deux runs iOS, qui attendaient un runner Mac depuis quarante minutes, sont
partis `cancelled` avec la volée.

J'avais sauté `node scripts/ci/gates-transverses.mjs` en raisonnant « mon diff
ne touche ni la passerelle, ni le web, ni `shared` ». C'était **vrai**, et sans
rapport.

> **Un cliquet se range par le dossier qui l'EXÉCUTE, jamais par le corpus qu'il
> LIT.** Celui-ci vit sous `services/gateway/src/__tests__/`, il est écrit en
> TypeScript, il tourne avec la suite de la passerelle — et il n'inventorie
> aucun TypeScript : il parcourt les six paires `decisions.md` / `decisions/`
> du dépôt, qui sont du MARKDOWN. Le `CLAUDE.md` prévient qu'un cliquet
> transverse ne se reconnaît pas à son SUJET ; il faut y ajouter **ni à son
> LANGAGE**.

Joué après coup sur les trois zones : `gateway` rend **3 (partiel)** — les
seuls rouges sont les trois suites de la famille documentée (`ExifStrip` ×2,
`avif-variants`), dont les binaires manquent au conteneur ; `shared` et `web`
rendent **0** (1 064 témoins web, 8 066 assertions).

Leçon :
`tasks/lessons/2026-12-20-un-cliquet-transverse-ne-se-reconnait-pas-a-son-sujet-ni-a-son-langage.md`.

### Dimensions

**9** (compatibilité — un appareil qui a gravé une valeur partie garde ses
brouillons lisibles, et la valeur survit pour le build qui la connaît), **11**
(maintenabilité — la propriété se DÉRIVE, elle n'est plus une liste de trois),
**13** (complétude — la question « y en a-t-il une troisième ? » a enfin une
réponse mécanique), **1** (sécurité — rien ne publie au nom de l'auteur une
ligne dont ce build ne sait pas lire l'état).

**Non mûre, et c'est le suivi** : le cliquet ne voit que les records du **SDK et
de l'app iOS**. Android persiste lui aussi des enums (Room), et rien ne dérive
l'équivalent côté Kotlin — la propriété vaut pour une plateforme sur deux. C'est
#25089.
