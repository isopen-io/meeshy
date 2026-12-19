## Cycle 312 — trois genres d'outbox vivaient déclarés et enfilés par personne (#24895)

**Date** : 2026-12-19 · **Branche** : `claude/exciting-planck-70x4eh` ·
**Issues** : #24895 (soldée), #24930 · #24931 · #24932 (ouvertes) ·
**Lot précédent de la routine** : #24817 (cycle 311), dont ce lot solde le suivi

### Le relevé d'entrée

| question | commande | verdict |
|---|---|---|
| `dev` est-elle verte ? | `node scripts/ci/dev-verte.mjs` | **0 — VERT**, verdict `success` du 2026-12-19 12:59 UTC, sha `9e6f6d57`, run 50490311368 (la branche a avancé de 36 commits depuis) |
| le lot est-il pris ? | `node scripts/ci/lot-libre.mjs 24895 --moi claude/exciting-planck-70x4eh` | **0 — LIBRE**, aucune PR ouverte ne la réclame |
| `dev` fusionnée ? | `git merge origin/dev` | **Already up to date** |

### Le lot

#24817 a fermé UN genre : `OutboxKind.toggleLikeComment` vivait déclaré, avec
son payload, son dispatcher et deux témoins, et **aucun site de production ne
l'enfilait**. Sa limite était écrite sur place — la CLASSE entière restait à
balayer. C'est #24895, et le balayage rend **trois orphelins sur 26**.

### Le balayage part de l'ÉNUMÉRATION, jamais d'un `grep` de `enqueue(`

Un `grep` de `enqueue(` ne rend que les genres DÉJÀ enfilés : son corpus est
l'ensemble des réponses, donc il ne peut pas dire qu'il en manque une. Partir de
`OutboxKind.allCases` inverse la charge — un cas neuf doit se faire voir du
balayage ou se déclarer.

**Deux signaux**, et le second n'est pas une commodité :

| signal | ce qu'il attrape |
|---|---|
| `enqueue\(\s*\.<genre>\b` | l'appel direct, 16 genres |
| un fichier qui NOMME `.<genre>` **et** relaie un paramètre `kind: OutboxKind` à `enqueue(kind` | la factorisation locale — `BlockActionCoordinator.mutate(kind:)`, qui sert poser ET retirer un blocage |

Sans le second, `.blockUser` serait déclaré orphelin alors qu'il part à chaque
geste. Un témoin de non-vacuité l'épingle nommément.

### Le corpus EXCLUT la file, et l'exclusion prouve qu'elle retient

La file écrit `OutboxRecord(kind: .editMessage)` dans ses propres
`enqueueEdit`/`enqueueDelete`/`enqueueReaction`, sans que personne n'ait rien
demandé. Les compter déclare enfilé **tout genre que la file sait écrire** —
c'est-à-dire tous, et le verdict « aucun orphelin » serait rendu pour la raison
même qui le rend aveugle. Sept marqueurs de chemin excluent les
implémentations (23 fichiers), **5 688 restent appelants**.

Et l'exclusion est gardée dans les DEUX sens, sans quoi elle pourrait exclure
l'arbre entier sans rien changer aux verdicts :
`queueImplementations(writing: "editMessage")` n'est pas vide (elle attrape) et
`productionEnqueuers(of: "editMessage")` l'est (elle n'est pas contournée).

### Les deux inventaires, et pourquoi pas un

« Pas d'enfileur » et « enfilé ailleurs » ne sont pas la même phrase. Un
inventaire unique dirait « connu » là où il faut dire « servi » ou « à
trancher », et transformerait une dette en autorisation.

**Inventaire 1 — un chemin dédié sert ce genre (7).** Chaque entrée nomme le
SYMBOLE de son chemin, dont le balayage exige un appelant de production : une
entrée qui se contenterait d'affirmer serait une autorisation déguisée.

| genre | chemin dédié | appelants mesurés | pourquoi pas le générique |
|---|---|---|---|
| `.sendMessage` | `OfflineQueueItem(` | 10 | porte les identifiants d'attachments téléversés |
| `.sendReaction` | `enqueueReaction(` | 2 | coalesce par message ET par emoji |
| `.editMessage` | `enqueueEdit(` | 1 | réconcilie avec une ligne `.sendMessage` en vol |
| `.deleteMessage` | `enqueueDelete(` | 1 | annule les lignes du même message au lieu d'empiler |
| `.createComment` | `enqueueComment(` | 5 | rend l'id d'outbox pour y rattacher les médias |
| `.updateProfile` | `SettingsActionQueue.shared.enqueue` | 1 | une AUTRE file durable — geste non perdu, mais deux files tiennent la même promesse (dette de maintenabilité) |
| `.publishStory` | `StoryPublishQueue.shared` | 6 | l'instantané des diapos vit dans son JSON ; le dispatcher le DÉCLARE et lève un 501 |

**Inventaire 2 — aucun enfileur, et c'est une dette (3).** Une issue chacun :

| genre | ce qui se perd | issue |
|---|---|---|
| `.deleteComment` | les quatre sites appellent `PostService.deleteComment` en direct ; hors ligne l'optimiste est RENDU et le geste est perdu — le défaut de #24817 un cran plus haut dans le même écran | **#24930** |
| `.createConversation` | rien pour l'utilisateur (l'écran a besoin de l'objet créé synchronement), mais un genre, un payload, un dispatcher et deux phrases de pastille à retirer avec leur migration | **#24931** |
| `.repostStory` | `RepostStoryPayload` porte un `targetConversationId` qu'aucune cible ne produit ; les trois gestes voisins sont servis par `.repostPost`, `StoryPublishQueue` et `.sendMessage` | **#24932** |

### Ce que le deuxième orphelin apprend

`NewConversationViewModel` portait **déjà** le diagnostic exact et le plan
exact — « never being enqueued anywhere ("OutboxKind**s** morts") […]
Reconciling/removing the dead kind belongs to **whichever lane owns**
`OutboxDispatcher.swift` / `OutboxRecord.swift` ». Pluriel compris : l'auteur en
avait vu plusieurs.

> **Un renvoi à « la voie qui possède ce fichier » n'a pas d'adresse.** Aucune
> session ne se réveille en se demandant quels fichiers elle possède, donc un
> constat juste assorti d'un plan juste survit indéfiniment à côté du code qu'il
> condamne : il n'a ni destinataire ni site où rougir. On ne croit pas écrire une
> dette, on croit la ranger. Détail :
> `tasks/lessons/2026-12-19-un-renvoi-a-la-voie-qui-possede-ce-fichier-ne-designe-personne.md`.

### Ce que le lot livre

1. **`OutboxEnqueuerSweep`** — site UNIQUE du balayage, construit une fois par
   témoin (il lit ~6 000 fichiers). `CommentReactionOutboxMountingGuardTests`
   en portait une copie privée : deux copies divergent dès que l'une apprend un
   motif que l'autre ignore. Ce témoin ne garde plus que ce qu'il garde seul —
   que l'enfileur de la réaction est CE site-là.
2. **`OutboxKindEnqueuerInventoryGuardTests`** — totalité sur `allCases`, deux
   inventaires disjoints, chemins dédiés vérifiés par leur appelant, orphelins
   vérifiés orphelins et porteurs d'une issue, non-vacuité du corpus, du signal
   indirect et de l'exclusion.
3. **La règle est écrite sur l'ÉNUMÉRATION**, là où un cas neuf se déclare —
   pas seulement dans le témoin qui la garde.

### Mesures

| gate | résultat |
|---|---|
| `check_house_rules.sh` | **vert** — 42 règles tenues |
| `check_cohesion_budget.sh` | **vert** — 260 fonctions > 80, 28 types > 1 500 (inchangé depuis le cycle 311) |
| `check_test_registration.sh` | **vert** — 2 375 fichiers, tous inscrits |
| `journal-one-file-per-entry-guard` | **vert** — 18 témoins |
| mutation « l'enfileur de `.toggleLikeComment` disparaît » | **ROUGE** — `UNDECLARED toggleLikeComment` |
| compilation + suites Swift | **CI seule** — ni `swift` ni `xcodegen` dans un conteneur Linux |

Les deux fichiers neufs vivent dans `packages/MeeshySDK/Tests/**`, une cible SPM
qui DÉCOUVRE ses fichiers : aucun `xcodegen generate` n'est requis, et
`check_test_registration.sh` reste vert.

### Dimensions

**13** (complétude — la classe entière est confrontée à ses enfileurs, plus un
seul genre), **11** (maintenabilité — un genre neuf ne peut plus naître sans
enfileur ni déclaration), **9** (compatibilité — les trois trous hors ligne sont
NOMMÉS et chiffrés, plus supposés).

**Non mûre** : les trois orphelins eux-mêmes. Ce lot les TROUVE et les déclare ;
il n'en enfile ni n'en retire aucun — #24930, #24931, #24932.

Et une **quatrième** issue est née du balayage sans qu'il la cherchât :
`.updateProfile` prouve que deux files durables tiennent la même promesse
(`OfflineQueue` et `SettingsActionQueue`), et les réunir est une dette de
maintenabilité — **#24933**. Elle avait d'abord été écrite ici, en prose, comme
« une question hors périmètre » : exactement la faute que la leçon de ce cycle
condamne, commise dans le fichier qui la raconte. *Écrire une règle ne
l'applique pas au lot qui l'écrit.*

### Un faux rouge de plus, à la fusion : le cliquet lit une RÉF, l'arbre est en avance

`dev` ayant avancé de 3 commits pendant la CI (tous `services/gateway`, aucun
chemin commun), la directive #18654 demande de la fusionner et de rejouer les
gardes sur l'arbre FUSIONNÉ. Jouées sur une fusion **non committée**,
`check_test_registration.sh` rend **1** :

```
2377 fichiers de test balayés, 2 ABSENT(S) du project.pbxproj committé
  • MeeshyTests/Unit/Profile/LiveProfileMoodsTests.swift
  • MeeshyTests/Unit/Profile/OwnProfileCacheFollowerTests.swift
```

Les deux viennent de `941e9e30c` (#24912), donc la première lecture fut « dette
de `dev` » — et elle était fausse : le `pbxproj` d'`origin/dev` les porte quatre
fois chacun. La garde lit le `pbxproj` **tel que GIT le porte** (son
en-tête le dit : « jamais celui de l'arbre de travail »), et pendant une fusion
non committée `HEAD` est encore le commit d'AVANT la fusion, pendant que l'arbre
de travail porte déjà les fichiers neufs. Committée, la garde rend **0** —
2 377 fichiers, tous inscrits.

> **« Rejouer sur l'arbre fusionné » n'a de sens que sur une fusion COMMITTÉE,
> pour toute garde qui lit une réf.** Même famille que
> `tasks/lessons/2026-12-18-un-cliquet-qui-compare-a-une-ref-vivante-est-vert-en-local-pour-la-raison-meme-qui-le-rend-rouge.md`,
> autre déclencheur : là, le retard du `fetch` ; ici, l'avance de l'arbre sur
> `HEAD`. Et le même piège de diagnostic, évité de justesse — un rouge qui nomme
> le code d'un lot fraîchement fusionné se confronte d'abord à l'ARBRE.

Gardes rejouées sur la fusion committée (`f08ac5204`, qui CONTIENT la tête de
`dev`) : `house_rules` **0**, `cohesion_budget` **0**, `test_registration` **0**
(2 377), `check-accent-color-hardcoding` **0**, balayage des enfileurs **vert**.

