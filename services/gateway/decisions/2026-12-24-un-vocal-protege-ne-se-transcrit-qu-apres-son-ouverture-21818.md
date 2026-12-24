## Un vocal à vue unique, flouté ou éphémère ne se transcrit ni ne se traduit sur le serveur avant son ouverture ; après, à la demande de qui l'a ouvert (2026-12-24, #21818)

**Statut** : Accepté (décision du porteur, 2026-12-24)

**Décision** :
1. **Avant l'ouverture, rien ne se produit.** L'envoi ne lance plus le traitement audio d'un vocal protégé, et `/attachments/:id/transcribe`, `/attachments/:id/translate`, `/voice/transcribe`, `/voice/translate`, `/voice/translate/async` répondent 403 `PROTECTED_NOT_TRANSCRIBABLE` ou `PROTECTED_NOT_TRANSLATABLE`.
2. **« Ouvert » se lit dans ce que la passerelle a écrit**, en un site unique : `sideContentProducibleForReader` (`services/attachments/protectedPieceOpening.ts`). L'auteur ; pour une vue unique, sa consommation (`MessageStatusEntry.viewedOnceAt`) et elle seule ; pour un flou ou un éphémère, l'écoute (`AttachmentStatusEntry.listenedAt`). La levée d'un flou n'est pas enregistrée, et le décompte d'un éphémère part à la réception : ni l'une ni l'autre ne prouve une ouverture. Le droit de lire se vérifie toujours d'abord (`resolveAttachmentReadVerdict`).
3. **Le résultat ne part qu'aux lecteurs qui ont ouvert** (`pieceTextAudience`, `socketio/flooredAudience.ts`), jamais à la room de la conversation, et `message:attachment-updated` ne leur parvient qu'à eux, adresses signées. L'annonce d'un échec suit la même audience (`socketio/protectedPieceEvents.ts`).
4. **Une lecture ordinaire ne le porte pas** : `servedSideContent` rend `transcription` et `translations` à `null` et retire `metadata.transcription`. La carte des pistes part en bloc (#20015) : le contrat partagé exige `transcription` sur chaque piste, pas la carte. La recherche ne répond plus sur la transcription d'une pièce protégée, floutée comprise.
5. **Rien ne reste chez le traducteur** : `/attachments/:id/translate` ne lance pas de tâche asynchrone pour une pièce protégée, et une traduction synchrone retire sa tâche de la mémoire une fois rendue.

**Conséquences** : un lecteur qui a ouvert un vocal protégé redemande sa transcription pour la relire après un redémarrage. Un vocal chiffré de bout en bout reste traité sur l'appareil. L'accord de l'auteur n'est pas exigé pour traduire (#26312) ; il l'est pour cloner sa voix (#26323).
