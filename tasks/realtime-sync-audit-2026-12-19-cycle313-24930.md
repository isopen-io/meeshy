## Cycle 313 — la suppression d'un commentaire hors ligne survit au kill (#24930)

*2026-12-19. Suite directe du cycle 312 (#24895), qui a trouvé et DÉCLARÉ trois
genres d'outbox sans enfileur de production. Celui-ci en solde le premier — le
seul des trois qui soit un trou hors ligne et non un genre mort.*

**L'état trouvé**

`dev` était **ROUGE** à l'ouverture du cycle (verdict `failure` du
2026-12-19T17:08:36Z, sha `c5edf22c`), sur deux cliquets transverses que le lot
E2EE #24660 venait de casser en fusionnant :

| cliquet | ce qu'il disait |
|---|---|
| `check-ts-catalog-dead-entries` | 267 entrées sans appelant hors test, 2 de plus que la référence (265) |
| `route-registration-table` | `ROUTE_TABLE.length` vaut 112, le canary en attend 111 |

Les deux sont reproduits en local et **cédés** : la PR #24956, ouverte 24
minutes plus tard par la session qui les a produits, touche exactement ces deux
fichiers et les corrige justement (entrées `PENDING_CLIENT_ENTRIES` avec leur
issue, canary relevé à 112 avec sa raison). Corollaire d'asymétrie — celui qui
n'a rien écrit cède.

**Le défaut soldé**

`OutboxKind.deleteComment` était déclaré, `DeleteCommentPayload` existait,
`dispatchDeleteComment` le dispatchait, et **aucun site de production ne
l'enfilait**. Les trois sites qui suppriment un commentaire appelaient
`PostService.deleteComment` en direct :

| site | hors ligne, avant ce lot |
|---|---|
| `PostDetailViewModel.deleteComment` | optimiste rendu, « Impossible de supprimer le commentaire » |
| `FeedCommentsSheet.deleteComment` | idem |
| `StoryCommentThreadWriter.remove` | idem, par `commit` |

**Ce que le lot a trouvé en plus, et qui change sa forme**

**Le dispatcher mort était ARMÉ** — même famille que #24817, autre mécanisme.
`DeleteCommentPayload` ne portait que `clientMutationId` et `commentId`, et la
requête partait `body: nil`. Or la passerelle lit DEUX gestes sur cette route
(`routes/posts/comments.ts`) : l'AUTEUR qui retire son propre commentaire
(DELETE sans corps) et un TIERS admis à modérer, qui doit joindre son motif.
Sans motif, `decideContentRemoval` rend `{ kind: 'refused', status: 400,
code: MODERATION_REASON_REQUIRED }` — et le dispatcher ne rattrape que le 404.

Les trois sites passent tous un `reason`. Enfiler le genre tel quel aurait donc
échangé un geste perdu TOUT DE SUITE contre un geste perdu PLUS TARD : refus
terminal, ligne épuisée, commentaire retiré sous les yeux du modérateur et
jamais retiré en base — sans `recordContentRemoval` (l'audit) ni
`notifyContentRemoved` (l'avis à l'auteur).

> **Le défaut d'arrivée est PIRE que celui de départ.** Un geste perdu hors
> ligne laisse l'utilisateur devant son échec ; un geste enfilé puis refusé
> réussit à l'écran et échoue en base, sans que personne ne l'apprenne.

Leçon : `tasks/lessons/2026-12-19-un-dispatcher-orphelin-est-arme-par-ce-que-son-payload-ne-porte-pas.md`.

**Le lot**

- `DeleteCommentPayload.reason` — optionnel à la LECTURE seule (charge durable).
- `DeleteCommentBody.encoded(for:)` (`OutboxWireBodies.swift`) — site UNIQUE des
  octets ; `nil` sans motif, donc le retrait d'un auteur part à l'octet près
  comme avant. La FORME du corps n'est pas redéclarée : `ContentRemovalBody`
  devient public plutôt que jumelée.
- `CommentDeletionTransport` — site UNIQUE de l'enfilage, le retrait REST restant
  fourni par l'appelant (la couture de test du ViewModel).
- `DeleteCommentRequest` compose la requête (adresse, verbe, corps, en-têtes),
  extrait de `OutboxDispatcher` pour la raison EXACTE qui avait fait extraire
  `ToggleLikeCommentRequest` au cycle 311 : l'unité de ce type est à son plafond
  de cohésion, et le budget veut qu'on extraie AVANT d'ajouter. Mesuré sur
  l'arbre FUSIONNÉ — `cohesion_budget` rendait `NOUVEAU type :
  Meeshy::OutboxDispatcher = 1506`, donc rouge, alors qu'il était vert sur
  l'arbre d'avant la fusion. C'est la directive #18654 qui l'a attrapé : les
  gardes se rejouent sur l'arbre fusionné, pas sur celui d'avant.
- Les trois sites y passent et ne rendent leur optimiste que si la FILE refuse.
- `OutboxKindEnqueuerInventoryGuardTests` perd son entrée d'orphelin pour ce
  genre — le cliquet de #24895 est à deux sens, et c'est son second sens qui
  l'exige.

**La coalescence reste `.none`**, et c'est nécessaire : l'ancre d'une ligne est
le `postId`, donc coalescer par l'ancre ferait qu'une suppression écraserait
celle d'un AUTRE commentaire du même post (#24817).

**Mesures**

| gate | résultat |
|---|---|
| `check_house_rules.sh` | **vert** — 42 règles tenues |
| `check_cohesion_budget.sh` | **vert** — 259 fonctions > 80, 28 types > 1 500 (référence tenue, après l'extraction ci-dessus) |
| `check_test_registration.sh` | **vert** — 2 378 fichiers, tous inscrits |
| `check-accent-color-hardcoding` | **vert** — 168/407, conforme |
| balayage des enfileurs | `CommentDeletionTransport.swift` est trouvé |
| compilation + suites Swift | **CI seule** — ni `swift` ni `xcodegen` en conteneur Linux |

Le témoin de corps vit dans `OutboxDispatcherToggleLikePostEncodingTests.swift`,
le fichier de son JUMEAU, et non dans un fichier neuf : sous `apps/ios`, un
fichier de test neuf doit être inscrit au `project.pbxproj` committé
(`check_test_registration.sh`, #6839), ce que seul `xcodegen generate` produit —
absent d'ici. Le fichier neuf de ce lot vit sous `packages/MeeshySDK/Tests/**`,
une cible SPM qui DÉCOUVRE ses fichiers.

**Dimensions**

**13** (complétude — le geste a enfin son état hors ligne, et son motif avec),
**1** (sécurité — l'audit et l'avis à l'auteur d'un retrait de modération ne se
perdent plus au rejeu), **11** (maintenabilité — un site unique d'enfilage, un
site unique d'octets, aucune jumelle du corps de retrait), **8** (UX — l'erreur
ne paraît plus que si la file elle-même refuse).

**Non mûre** : les deux autres orphelins du cycle 312 — #24931
(`.createConversation`, à retirer avec sa migration) et #24932
(`.repostStory`, idem) — ainsi que #24933 (les deux files durables jumelles).
Aucun n'est touché par ce lot.
