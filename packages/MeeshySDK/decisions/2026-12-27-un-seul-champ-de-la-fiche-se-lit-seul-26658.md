## 2026-12-27 : un seul champ d'une conversation se lit sans sa fiche (#26658)

**Statut** : Accepté

**Contexte** : la réponse depuis une notification, la porte du Kernel et le premier « @ » d'un salon chargeaient la fiche complète, jusqu'à cent participants, pour lire une valeur.

**Décision** : `ConversationService.facts(_:of:)` demande `GET /conversations/:id?fields=<champ>` aux refus typés et rend un `ConversationFacts`, où tout est facultatif.
- Une passerelle qui refuse le nom du champ (400) fait relire la fiche complète.
- **Un champ absent de la réponse n'est pas un champ nul** : la fiche complète est relue. Sans cette règle, un régime de chiffrement omis se lirait « en clair » et une réponse rapide partirait lisible.

**Et une demande de traduction freinée (429) n'est pas un échec** : elle reste « à envoyer » et repart seule après une minute, la fenêtre que compte la passerelle. Au-delà d'une demi-heure sans réponse, elle se dit échouée comme les autres.

**Les demandes d'un même geste partent ensemble (2026-12-28)** : traduire une suite de messages envoyait un `POST` par message et touchait le plafond. `TranslationRequestsService.askAll(_:language:)` envoie vingt contenus au plus (`targets`), et chaque contenu reçoit sa réponse ou son refus. Une passerelle qui refuse l'envoi groupé (400) reçoit une demande par contenu, et ce refus est retenu jusqu'au prochain lancement. L'appareil reste servi d'abord : seul ce qui part chez Meeshy est groupé.
