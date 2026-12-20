## Cycle 314 — une seule file durable pour les mutations hors ligne (#24933)

*2026-12-19. Suite directe du cycle 313 (#24930), qui a soldé le premier des
trois suivis du cycle 312. Celui-ci prend le troisième — le seul qui ne soit ni
un trou hors ligne ni un genre mort, mais une JUMELLE.*

**L'état trouvé**

`dev` était **VERTE** à l'ouverture (verdict `success` du 2026-12-19T19:44:46Z,
sha `8e2868f3`, run 50531517284), à 22 commits de sa tête — l'outil le dit et ne
prétend rien de ces 22. Le lot était LIBRE, et aucune branche vivante n'écrivait
ses sept chemins (relevé avec rafraîchissement du distant, #24791).

**Le défaut soldé**

`OutboxKind.updateProfile` était déclaré, doté d'un payload, dispatché, testé —
et **enfilé par personne**. Une édition de profil hors ligne n'était pas perdue :
elle entrait dans `SettingsActionQueue`, une SECONDE file durable qui persistait
une adresse et un verbe en chaîne.

| ce que l'`OfflineQueue` tient | ce que `SettingsActionQueue` n'avait pas |
|---|---|
| la pastille de synchro (ses libellés `sync.pill.*.updateProfile` étaient DÉJÀ écrits) | aucune |
| budget de rejeu, `.exhausted` surfacé | aucun |
| coalescence par genre et par ancre | deux éditions successives partaient deux fois |
| rétention GC | aucune |
| un payload TYPÉ | une adresse en chaîne, qui avait déjà coûté un rejeu 404 permanent |

**Ce que le lot a trouvé en chemin, et qui change sa forme**

`UpdateProfilePayload` déclarait TROIS champs (`displayName`, `bio`,
`avatarUrl`). `UpdateProfileRequest` en porte **DOUZE**.

Enfiler le genre tel quel aurait échangé une jumelle VISIBLE contre une perte
SILENCIEUSE de neuf champs au rejeu — prénom, nom, trois langues, voix publique,
ville, cercle de la ville, accent, traduction automatique — et un treizième
champ ajouté demain en aurait perdu dix.

> **Le défaut d'arrivée aurait été pire que celui de départ**, comme au cycle
> 313 et pour une raison voisine : une jumelle se voit et se raconte ; un champ
> qui n'arrive jamais au serveur ne laisse aucune trace. La question « ce genre
> a-t-il un enfileur ? » ne suffit donc pas — il faut **« son payload porte-t-il
> ce que le geste porte ? »**, et la réponse se compte, elle ne se lit pas.

Le corps voyage donc en OCTETS (`ProfileFieldsBody`), exactement comme
`UpdateSettingsPayload.body` le fait déjà pour la même famille de routes, et
pour la même raison écrite à côté. Un champ neuf voyage sans qu'on y pense.

**Trois affirmations de l'issue démenties par la mesure, et ce que ça change**

L'issue (écrite au cycle 312, par balayage) portait trois phrases qu'il a fallu
corriger avant d'écrire une ligne :

1. « aucune surface ne montre une édition de profil en attente » — **faux** :
   `RootPendingBanners` existe, monté par les DEUX racines par décision du
   porteur (#15223, #14879), et lit `SettingsActionQueue.pendingCountChanged`.
   Retirer la file sans repointer le bandeau aurait fait disparaître une surface
   voulue. Il lit la file unique, filtrée aux genres qui portent un RÉGLAGE —
   et voit en prime `.updateSettings`, enfilé depuis toujours et jusqu'ici
   invisible de lui.
2. « ce lot n'a mesuré qu'un appelant, et la question se pose par balayage » —
   **juste, et le balayage confirme l'appelant unique** (`ProfileView+Persistence`),
   plus trois sites de service : le gestionnaire de vidage au démarrage, la
   purge de fin de session, et le bandeau.
3. « les lignes déjà gravées doivent partir » — **juste, et c'est la partie qui
   coûte.** Elle se règle en deux temps, et c'est le second qui compte : une
   ligne RECONNUE se traduit ; une ligne d'adresse INCONNUE reste sur le disque,
   ni rejouée ni jetée, parce qu'on ne peut pas prouver qu'elle serait sans
   effet. Le fichier n'est effacé que lorsqu'il ne contient plus rien d'inconnu.

> **Une énumération écrite par balayage porte la seconde affirmation que
> personne ne vérifie** (leçon 261), et une issue n'y échappe pas : ses tableaux
> sont des mesures DATÉES, pas des faits. Les trois se sont vérifiées en une
> commande chacune ; la première était fausse, et elle aurait coûté une surface.

**Ce qui part À CÔTÉ de la file — la garde de fin de session**

`AuthManagerLogoutSettingsQueuePurgeTests` existait pour une raison de
SÉCURITÉ : le fichier ne porte ni `userId` ni jeton, donc un `PATCH /users/me`
composé hors ligne par le compte A s'appliquerait au profil du compte B. Retirer
la file aurait retiré la garde avec elle — et la migration, qui lit le même
fichier au démarrage SUIVANT, aurait rouvert exactement la même porte.

`leaveActiveSession` efface donc le reliquat gravé
(`SettingsQueueMigration.discardEngravedActions`). **La garde SUIT le geste au
lieu de disparaître avec son mécanisme.**

**Gardes réparées plutôt que retirées**

- `QueueDrainReachabilityGuardTests` — sa liste de suspects ne nommait que la
  file partie : *une boucle qui ne tourne sur rien reste VERTE*. Le corpus se
  dérive du contenu, et sa non-vacuité est elle-même éprouvée.
- `OutboxLogoutHookCoverageTests` — son balayage des magasins persistants ne
  lisait que le PREMIER NIVEAU de `Persistence/`, donc un magasin rangé dans un
  sous-dossier (`Persistence/Mutations/`) lui était invisible : « aucun magasin
  non classé » avait la forme d'un verdict alors que le corpus était incomplet.
  Récursif, et il connaît maintenant les purges de TYPE — une purge n'est pas
  toujours une méthode d'instance, un reliquat sur disque n'a pas d'acteur.
- `SettingsReplayEnvelopeTests` — la propriété a suivi le geste vers le
  dispatcher, au lieu de rester braquée sur un site disparu.
- Les quatre témoins de la liste de 4xx terminaux écrite à la main sont retirés,
  et c'est une déduplication, pas un retrait :
  `OutboxFlusher.isPermanentServerRejection` tranche sur un ensemble
  STRICTEMENT plus large (`{400, 403, 404, 410, 413, 415, 422}` plus
  `.forbidden`, 429 toujours exclu), en UN site, pour tous les genres.

**Le lot**

- `ProfileFieldsBody` — les trois questions qu'on pose aux octets d'un corps.
- `UpdateProfilePayload.fields` + `avatarUrl` (deux routes, donc deux champs).
- `.updateProfile` coalesce par ancre, la ligne survivante portant le PLI clé par
  clé (`mergeUpdateProfilePayloads`) ; les périmées arrivent ordonnées par
  `createdAt`, sans quoi le pli dépendrait de ce que SQLite rend ce jour-là.
- `ProfileSaveTransport` — site UNIQUE de l'enfilage, partagé par la vue et la
  migration.
- `UpdateProfileRequests` — extrait du dispatcher, dont l'unité était à son
  plafond : **mesurée à 1 507 après l'ajout, donc rouge**, exactement comme au
  cycle 313. Le budget veut qu'on extraie AVANT d'ajouter.
- `SettingsQueueMigration` — traduction PURE, disque à côté.

**Mesures** (arbre FUSIONNÉ avec `dev` `3f07a62359d`, directive #18654)

| gate | résultat |
|---|---|
| `check_house_rules.sh` | **vert** — 42 règles tenues |
| `check_cohesion_budget.sh` | **vert** — 259 fonctions > 80, 28 types > 1 500 |
| `check_test_registration.sh` | **vert** — 2 383 fichiers, tous inscrits |
| `check-accent-color-hardcoding` | **vert** — 168/407, conforme |
| balayage des enfileurs | `ProfileSaveTransport.swift` est trouvé |
| compilation + suites Swift | **CI seule** — ni `swift` ni `xcodegen` en conteneur Linux |

Les fichiers de témoins neufs vivent sous `packages/MeeshySDK/Tests/**`, une
cible SPM qui DÉCOUVRE ses fichiers ; ce qui devait s'éprouver côté app a rejoint
`OutboxDispatcherUpdateProfileEncodingTests.swift`, déjà inscrit au
`project.pbxproj` — sous `apps/ios`, un fichier de test neuf exige une
régénération `xcodegen` absente d'ici (#6839).

**Dimensions**

**11** (maintenabilité — une seule file durable, un site unique d'enfilage, aucune
jumelle du corps), **8** (UX — une édition en attente se voit, et son erreur ne
paraît que si la file refuse), **9** (compatibilité — les lignes gravées
survivent, et ce qu'on ne sait pas lire n'est pas perdu), **13** (complétude — le
geste a son état hors ligne entier, les douze champs compris), **1** (sécurité —
outbox-02 suit la file, et le balayage des purges voit enfin les sous-dossiers).

**Non mûres** : les deux autres orphelins du cycle 312 — #24931
(`.createConversation`) et #24932 (`.repostStory`), tous deux à retirer avec leur
migration. Aucun n'est touché par ce lot.
