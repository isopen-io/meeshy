## 2026-12-19 — Un genre d'outbox qu'on enfile porte ce que le serveur REFUSE sans (#24930)

**Contexte**

`OutboxKind.deleteComment` était déclaré, `DeleteCommentPayload` existait,
`OutboxDispatcher.dispatchDeleteComment` le dispatchait, et **aucun site de
production ne l'enfilait** (mesuré par le balayage de #24895). Réseau coupé, les
trois sites qui suppriment un commentaire rendaient leur optimiste sous le doigt
et le geste était PERDU — le défaut que #24817 avait fermé pour la RÉACTION d'un
commentaire, un cran plus haut dans le même écran.

**Ce qui a été décidé**

**Le motif de modération voyage dans la charge durable, et le genre ne
s'enfile qu'avec lui.**

`DELETE /posts/:postId/comments/:commentId` sert DEUX gestes. L'auteur qui
retire son propre commentaire envoie un DELETE sans corps. Un tiers admis à
modérer doit joindre son motif : `decideContentRemoval` rend alors `moderation`,
`recordContentRemoval` grave la ligne d'audit et `notifyContentRemoved` prévient
l'auteur. **Sans le motif, ce même tiers reçoit
`400 MODERATION_REASON_REQUIRED`.**

Les trois sites de production passent tous un `reason`, et le genre ne le
portait pas. Enfiler le dispatcher tel quel aurait donc échangé un geste perdu
TOUT DE SUITE contre un geste perdu PLUS TARD : refus terminal, ligne épuisée,
commentaire retiré sous les yeux du modérateur et jamais retiré en base, sans
audit ni avis à son auteur.

- `DeleteCommentPayload.reason` — optionnel à la LECTURE seule (charge durable :
  une ligne gravée avant le champ se décode en retrait d'auteur, la seule
  lecture qu'un tel enregistrement autorise).
- `DeleteCommentBody.encoded(for:)` (`OutboxWireBodies.swift`) — site UNIQUE qui
  traduit la charge persistée en octets HTTP ; `nil` sans motif, donc le retrait
  d'un auteur part à l'octet près comme avant ce lot.
- `ContentRemovalBody` devient **public** : le rejeu compose sa requête lui-même
  (il doit joindre `X-Client-Mutation-Id`, que `deleteRemovingContent` ne porte
  pas), et la forme du corps ne se réécrit pas une seconde fois.
- `CommentDeletionTransport` (app) — site UNIQUE de l'enfilage. Le retrait REST
  reste fourni par l'appelant : `PostDetailViewModel` reçoit son service par
  injection, et un transport qui choisirait à sa place lui retirerait la couture
  par laquelle il se teste.

**Alternatives écartées**

- **Enfiler sans le motif.** C'est le défaut ci-dessus, en silence.
- **Refuser d'enfiler un retrait de modération** (file réservée aux auteurs).
  Le modérateur est précisément celui dont le geste coûte le plus cher à
  perdre : son retrait porte un audit et un avis à l'auteur.
- **Faire appeler `deleteRemovingContent` par le dispatcher.** Il ne porte pas
  l'en-tête d'idempotence, dont `withMutationLog` a besoin pour que l'effet de
  bord diffusé ne parte qu'une fois.

**Conséquence**

La coalescence reste `.none` pour ce genre, et c'est nécessaire : l'ancre d'une
ligne est le `postId`, donc coalescer par l'ancre ferait qu'une suppression
écraserait celle d'un AUTRE commentaire du même post (#24817).

`OutboxKindEnqueuerInventoryGuardTests` perd son entrée d'orphelin pour ce
genre — le cliquet est à deux sens, et c'est son second sens qui l'exige.
