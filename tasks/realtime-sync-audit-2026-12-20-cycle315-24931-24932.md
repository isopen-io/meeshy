## Cycle 315 — les deux derniers genres d'outbox orphelins sortent, et la file ne se tait plus (#24931, #24932)

*2026-12-20. Solde les deux suivis du cycle 314, qui avait soldé le troisième des
trois orphelins relevés au cycle 312 (#24895). Le milestone « Chaque geste hors
ligne entre dans la file, ou son absence est déclarée » est clos.*

**L'état trouvé**

`dev` était **VERTE** à l'ouverture (verdict `success` du 2026-12-19T22:23:31Z,
sha `5e2a05f2`, run 50547457690), à 11 commits de sa tête — l'outil le dit et ne
prétend rien de ces 11. Les deux lots étaient LIBRES, et le relevé par chemins
(avec rafraîchissement du distant, #24791) ne trouvait aucune branche vivante sur
les sept fichiers visés.

**Les deux lots se livrent ensemble, et #24932 le demandait**

« Le lot se lit avec #24931 : même forme, même migration, et les deux peuvent
tomber dans le même commit si le choix est le retrait. » Le choix EST le retrait,
pour la raison que chaque issue portait déjà :

| genre | pourquoi personne ne l'enfile |
|---|---|
| `.createConversation` | l'écran a besoin de la `MeeshyConversation` créée SYNCHRONEMENT pour y naviguer, et le dispatcher jette le corps de la réponse. Le choix était DÉCLARÉ sur place dans `NewConversationViewModel` |
| `.repostStory` | son payload porte un `targetConversationId` qu'aucune cible ne produit — `StoryRepostDestination` n'a que `.story`, `.post`, `.reel`. Les trois gestes voisins sont servis par `.repostPost`, `StoryPublishQueue` et `.sendMessage` |

**Le défaut que le retrait a trouvé, et qui est le vrai lot**

Les deux issues écrivaient « le retrait est une MIGRATION, pas un `sed` ». En
mesurant ce que « faire tomber le décodage de la file » veut dire, le lot a
trouvé une panne d'une autre classe : **une seule ligne au genre inconnu gèle la
file ENTIÈRE, et rien ne rougit.**

- `OutboxFlusher.drainDueRows` lit son lot par un `fetchAll`. Il lève, le `catch`
  pose `pending = []`, le `repeat { } while pending.count == 50` se termine, la
  fonction rend `nil`, aucun réveil n'est réarmé.
- `bootRecovery` — le SEUL site qui pourrait réparer — lit lui aussi par
  `fetchAll` avant d'écrire. Il lève, et la purge de fin de file qu'il porte ne
  tourne jamais.

> **Un échec attrapé et journalisé a la forme d'une panne GÉRÉE.** Les deux
> `catch` sont justes : ils ont été écrits pour empêcher un plantage, ils
> l'empêchent, ils tracent. C'est cela qui rend le défaut indétectable — la file
> ne tombe pas, elle se tait. Un plantage aurait désigné la ligne en deux
> minutes. Détail :
> `tasks/lessons/un-echec-attrape-et-journalise-a-la-forme-d-une-panne-geree.md`.

C'est le symétrique de #21126 (*une suite sautée est VERTE*) : là une mesure qui
n'a pas lieu rend le silence, ici une lecture qui échoue rend l'absence.

**La purge, et les trois façons de la rater**

`OutboxUnknownKindPurge` — site unique, trois propriétés :

1. **SQL brut** : rien ne se décode, donc une ligne illisible ne peut pas la
   faire tomber. Un filtre posé sur une requête `OutboxRecord` — la forme à
   laquelle on pense d'abord — aurait eu à décoder pour compter.
2. **Avant toute lecture décodée** : elle OUVRE `bootRecovery`, le seul point que
   le démarrage ET le retour en avant-plan traversent tous les deux. Ailleurs
   dans la même transaction, elle aurait été protégée par le site qu'elle
   protège.
3. **Dérivée de `OutboxKind.allCases`**, jamais d'une liste des genres retirés ce
   jour-là. **Ce n'est donc PAS une `DatabaseMigration`** : une migration tourne
   UNE fois, sur la liste qu'on lui a écrite — elle couvre son propre retrait et
   rien d'autre, et le suivant devrait s'en souvenir. Le témoin qui fait la
   différence grave un genre qu'aucune version n'a jamais livré ; sous une liste,
   il survivrait.

`BootRecoveryReport.unknownKindDiscarded` le rapporte, et le journal nomme les
genres jetés : un compte seul ne dit pas d'où venait la panne.

**Extraction préalable — le budget veut qu'on extraie AVANT d'ajouter**

`bootRecovery` était mesurée à **102 lignes** et `MeeshySDK::OfflineQueue` à son
plafond de référence (2 957) : ajouter trois lignes aurait rougi les deux
cliquets, comme aux cycles 313 et 314. Le balayage des fichiers disparus en sort
dans `OutboxMissingFileSweep` — une responsabilité à part, « les octets promis
sont-ils là ? ». La fonction passe **sous les 80 lignes** (elle quitte
l'inventaire) et l'unité du type baisse à **2 920**.

Les deux gains sont verrouillés dans `cohesion-budget.json`. **Ceux des autres
lots sont laissés à leur référence**, et c'est délibéré : `--write-baseline`
aurait verrouillé onze baisses déjà présentes sur `dev`, donc rendu rouge toute
branche concurrente qui en regrossit une — un coût imposé à autrui pour un gain
qui n'est pas le mien. Le cliquet est VERT sans elles ; son message reste
advisory, et il l'était déjà sur `dev`.

**Gardes réparées plutôt que retirées**

- `OutboxKindEnqueuerInventoryGuardTests` — l'inventaire des orphelins est VIDE,
  et son doc-comment DIT que la boucle qui le lit n'affirme donc plus rien : une
  boucle qui ne tourne sur rien reste verte, elle ne peut pas servir de preuve.
  Ce qui garde l'état est la propriété de TOTALITÉ, dont le corpus est
  `OutboxKind.allCases`.
- `OutboxKindCodableTests` — le verrou des raw values perd les deux valeurs et
  renvoie vers le témoin qui garde leur retrait, plutôt que de les perdre en
  silence.
- Trois doc-comments citaient `.repostStory` comme un genre EXISTANT
  (`RepostIntentTests`, `OfflineQueueUnsentRowTests`, `OutboxRecord`) : ils le
  disent retiré. Un commentaire qui décrit un genre disparu est un piège pour le
  prochain qui nomme quelque chose d'après lui (§ *contrôle inerte*,
  `apps/ios/CLAUDE.md`).

**Ce qui part À CÔTÉ du genre**

Le retrait d'un `OutboxKind` emporte plus que son `case` : son payload
(`CreateConversationPayload`, `RepostStoryPayload`), sa branche de dispatch, sa
fonction de dispatch, ses deux entrées de `SyncPillLabels` — qui sont indexées
par CHAÎNE, donc muettes à la compilation — et ses deux clés de catalogue, que
`LocalizationConsistencyTests.test_everyAppCatalogIdentifierKeyIsReferencedInCode`
aurait rougies si on avait retiré le code sans les clés.

**Mesures** (arbre à la tête de `dev` `8c7f40e0a`, directive #18654)

| gate | résultat |
|---|---|
| `check_house_rules.sh` | **vert** — 42 règles tenues |
| `check_cohesion_budget.sh` | **vert** — 258 fonctions > 80, 28 types > 1 500 |
| `check_test_registration.sh` | **vert** — 2 385 fichiers, tous inscrits |
| `check-accent-color-hardcoding` | **vert** — 168/407, conforme |
| `OutboxKind.allCases` | 24 cas (26 avant), le verrou ≥ 18 tient |
| compilation + suites Swift | **CI seule** — ni `swift` ni `xcodegen` en conteneur Linux |

Les témoins neufs vivent sous `packages/MeeshySDK/Tests/**`, une cible SPM qui
DÉCOUVRE ses fichiers : aucune régénération `xcodegen` n'est requise (#6839), ce
que `check_test_registration.sh` confirme.

**Dimensions**

**11** (maintenabilité — plus un seul genre déclaré sans chemin, un site unique
pour la purge, une fonction et un type qui redescendent sous leur budget),
**9** (compatibilité — une ligne gravée par une version antérieure ne gèle plus
rien, et le mécanisme vaut pour tout retrait futur sans qu'on s'en souvienne),
**13** (complétude — l'inventaire des orphelins est vide, pas « partiel »),
**1** (sécurité — une file vidable est une file qui ne garde pas indéfiniment des
messages en attente sur l'appareil).

**Non mûres** : rien ne reste de ce milestone. Le suivi ouvert par ce lot est
d'une autre nature et vaut pour tout le dépôt — les `catch` qui rendent l'élément
neutre d'un type (`[]`, `nil`, `0`) sans qu'aucune surface ne dise que la mesure
n'a pas eu lieu. La leçon le formule ; aucun balayage ne l'épingle encore.
