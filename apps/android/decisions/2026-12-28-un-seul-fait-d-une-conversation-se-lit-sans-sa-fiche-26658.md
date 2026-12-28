# Un seul fait d'une conversation se lit sans sa fiche (2026-12-28, #26658)

**Contexte.** Sept endroits chargeaient la fiche complète d'une conversation, jusqu'à cent participants et leur présence, pour lire une valeur : chiffrée ou non, encore active, groupe ou direct.

**Décision.** `ConversationRepository.fact(id, fact)` demande `GET /conversations/:id?fields=<champ>` et rend un `ConversationFacts`. Même règle que `ConversationService.facts(_:of:)` sur iPhone :
- Une passerelle qui refuse le nom du champ (400) fait relire la fiche complète. Tout autre échec est la réponse, il ne coûte pas une seconde lecture.
- **Un champ absent n'est pas un champ nul** (`ConversationFacts.served`) : la fiche complète est relue. Un mode de chiffrement omis, ou du mauvais type, ne se lit donc jamais « en clair ».
- **Un fait n'est pas une `ApiConversation` à trous** : rangée au cache, elle effacerait le titre, les membres et le dernier message de la ligne. Le mode lu seul entre dans la ligne tenue par `rememberServedMode`, qui n'écrit que lui.

**Ce qui lit encore la fiche entière, et pourquoi.**
- La garde du clair de la file, pour une conversation que l'appareil ne tient pas : la fiche fait entrer la conversation au cache, et sans ligne pour porter un protocole inconnu, « confirmée claire » laisserait partir le clair au prochain envoi.
- Le refus d'appel par message vers une conversation chiffrée absente du cache : sceller demande le correspondant, donc les membres.

**Un appel en cours ne se lit pas sur la fiche** : il vient de `GET /conversations/:id/active-call` ou de la ligne servie par la liste.

**Preuve.** `ConversationFactEndpointTest` (`:core:network`), `ConversationFactReadingTest`, `OutboxConversationModeOverGatewayTest`, `ConversationCacheSourceEndToEndTest` (`:sdk-core`).
