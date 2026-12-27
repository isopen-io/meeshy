# Le refus d'appel par message vers une directe chiffrée part SCELLÉ ; ce qui ne se scelle pas se garde sur l'appareil, et l'avis ne renvoie vers aucune plateforme (2026-12-24, #22297, parent #22292, jumelle iOS `EndToEndOffThreadReply` #13067)

**Contexte.** Android refusait le refus-par-message vers une conversation chiffrée et disait « Répondez depuis l'application Meeshy sur iPhone » : une consigne qu'un utilisateur sans iPhone ne peut pas suivre. iOS garde le clair au coffre sous une bulle scellée en échec, que le fil renvoie chiffrée d'un toucher (`apps/ios/decisions/2026-10-26-une-reponse-hors-du-fil-garde-son-clair-au-coffre-ou-ne-laisse-rien.md`).

**Décision.**
- **Directe chiffrée au correspondant connu : la file chiffrée** (`EndToEndThreadAccess.sendSealedOnly`, `SEND_E2EE_MESSAGE`), comme le composeur du fil. La ligne porte `sealedOnly` : un pair sans appareil chiffré ne la redirige PAS vers le tête-à-tête lisible (#20076), l'utilisateur n'ayant rien vu qui l'annonce ; elle échoue en `E2EE_NOT_SEALED`.
- **Sinon (correspondant inconnu, coffre qui refuse la file) : le coffre** (`keepUnsent`), sous une bulle scellée en échec, sans ligne d'outbox ; faute de coffre, rien ne s'écrit. L'avis dit lequel (`CallDeclineOutcome.noticeRes`) : gardé sur l'appareil, ou à réécrire (`conversation.send.e2ee.unkeptOutsideConversation`, adopté d'iOS).
- **Un « Réessayer » sur une bulle scellée sans ligne d'envoi ne remet jamais son littéral `[Encrypted]` en file en clair** (`MessageSendCoordinator.retrySend`) : elle reste en échec.

**Écart à iOS, assumé.** iOS ne scelle pas depuis ces chemins parce que le geste s'y exécute dans un réveil en arrière-plan au budget borné, session libsignal pas forcément ouverte. Android n'a pas cette contrainte : le texte entre dans l'outbox durable, que `WorkManager` vide quand la session est prête. Et Android n'a pas l'adoption « touchez-la pour l'envoyer » d'iOS : une bulle gardée ne se renverrait jamais. Sceller d'emblée donne à l'utilisateur ce qu'iOS lui donne en deux temps. L'avis « gardé » d'Android ne promet donc aucun toucher (chaîne `call_decline_e2ee_kept`, propre à Android).

**Suivi.** Le renvoi scellé d'une bulle gardée depuis le fil (l'adoption iOS) n'existe pas encore sur Android : #26299.

**Preuve.** `CallDeclineMessengerTest`, `CallDeclineCatalogTest` (`:feature:calls`) ; `LibsignalEndToEndThreadOffThreadTest`, `EndToEndSendHandlerTest.aSealedOnlySend_isNeverRedirectedInClear`, `MessageSendCoordinatorTest` (`:sdk-core`).
