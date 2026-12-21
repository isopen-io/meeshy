## 2026-12-19 : La coalescence d'une ligne d'outbox se fait sur son GESTE, pas sur son ancre (#24817)

**Statut** : adoptée · **Issue** : #24817

### Contexte

`OfflineQueue.enqueue(kind:payload:conversationId:)` offrait un enfilage
« dernier état gagnant » gouverné par un booléen : `coalescesByAnchor(kind:)`.
Une nouvelle ligne remplaçait les lignes `.pending` / `.failed` de même genre
et de **même ancre** (`OutboxRecord.conversationId`). Trois genres l'activaient
— `.markAsRead`, `.toggleBookmarkPost`, `.markStoryViewed` — et pour les trois,
l'ancre NOMME bien le geste : une conversation, un post, une story.

`.toggleLikeComment` ne rentre pas dans ce moule. Son ancre est le `postId` —
la route en a besoin (`POST|DELETE /posts/:postId/comments/:commentId/like`),
et les lignes gravées avant que le payload le porte ne l'avaient que là. Mais
un post porte N commentaires, et chaque commentaire porte jusqu'à quatre
réactions depuis #24713 : coalescer par l'ancre ferait qu'un 🤣 posé sur un
commentaire écraserait le 👍 posé sur un autre, et chaque geste de plus en
détruirait un.

Le besoin est né en enfilant ce genre pour la première fois (#24817 — il était
déclaré, avec payload et dispatcher, et **aucun site de production ne
l'enfilait**).

### Décision

Le booléen devient une PORTÉE : `OutboxMutationRules.CoalescingScope`, à trois
cas — `none`, `anchor`, `anchorAndPayloadKeys([String])`. Le troisième
compare, en plus du genre et de l'ancre, des clés du payload JSON :
`.toggleLikeComment` déclare `["commentId", "emoji"]`.

- `coalescingScope(kind:)` **PROJETTE** `coalescesByAnchor(kind:)` au lieu de
  la remplacer : les trois genres existants gardent exactement la portée
  qu'ils avaient, et le témoin le fige.
- Le filtre des clés vit dans `OutboxCoalescing.supersedeStaleRows`, APRÈS la
  lecture : le payload est un blob, donc il ne se filtre pas dans un `where`.
- La comparaison est tolérante (`payloadsDesignateSameGesture`) : une charge
  indécodable ne remplace personne plutôt que de faire échouer l'enfilage,
  comme `extractClientMutationId` juste à côté.

### Alternatives rejetées

**Un `OutboxKind` par emoji.** Dupliquerait une mutation que le serveur traite
déjà comme une seule, et ferait de l'enfilage une table à maintenir en
parallèle de la palette.

**Une colonne de discriminant sur `OutboxRecord`.** Une migration GRDB pour
une question que le payload répond déjà, et un second endroit où une ligne
déclare son identité — donc un second endroit où elle peut diverger.

**Ne pas coalescer du tout** (`.none`, comme `.toggleLikePost`). Réagir puis
retirer la même réaction hors ligne empilerait alors deux lignes qui se
contredisent ; le rejeu les appliquerait dans l'ordre et finirait juste, mais
sur deux allers-retours réseau au lieu d'un, et avec une fenêtre où l'état
servi est l'inverse de celui que le doigt a laissé.

### Conséquences

- Tout genre futur dont l'ancre ne nomme pas le geste a un endroit où le dire,
  et une clé de payload suffit.
- **Une clé ABSENTE des deux côtés vaut égalité, une clé absente d'UN seul côté
  non** : une ligne `.toggleLikeComment` gravée avant l'emoji (donc un cœur
  implicite) et une pose de ❤️ explicite ne se remplacent pas — elles
  coexistent, et le rejeu FIFO les applique dans l'ordre des gestes, donc
  finit juste. Ce cas est théorique : aucun site de production n'a jamais
  enfilé ce genre avant #24817.
- Le coût est une lecture JSON par ligne candidate, au moment de l'enfilage
  seul.

Preuve : `OfflineQueueCommentReactionCoalescingTests` (GRDB réel, deux emojis
sur un commentaire, un emoji sur deux commentaires, le même geste deux fois),
écrite sur 🤣 et 👎 — sur ❤️, le défaut de `LikeSchema` rend le même verdict
avec ou sans corps, donc un témoin posé là ne peut pas tomber.
