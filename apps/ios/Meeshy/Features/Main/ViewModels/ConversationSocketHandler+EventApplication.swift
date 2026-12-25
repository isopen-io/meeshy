import Foundation
import Combine
import MeeshySDK
import UIKit
import os

extension ConversationSocketHandler {
    // MARK: - Event Application (ordered lane)

    func applyIncoming(_ apiMsg: APIMessage) async {
        guard delegate != nil else { return }
        await incomingReconciler.reconcile(apiMsg)
    }

    /// Une édition de CONTENU périme les traductions du message : le gateway
    /// pose `translations: null` dans le même `updateMany` que `content`, le
    /// client pose le même verdict sinon la bulle (et la copie, et le partage)
    /// servent le texte traduit d'AVANT. Hors branche `callSummary` : la
    /// transition live → terminal d'un avis d'appel n'est pas une édition de
    /// contenu. Posé indépendamment de la présence du store.
    func applyEdited(_ apiMsg: APIMessage) async {
        if apiMsg.callSummary == nil {
            delegate?.invalidateTranslations(for: apiMsg.id)
        }
        StarredMessagesStore.shared.updatePreview(messageId: apiMsg.id, contentPreview: apiMsg.content ?? "")
        guard let persistence else { return }
        if let callSummary = apiMsg.callSummary {
            await persistCallNoticeEdit(apiMsg, callSummary: callSummary, in: persistence)
        } else if apiMsg.isRewrittenSystemLine {
            // #26333 — une ligne système réécrite est servie ENTIÈRE : phrase, décompte et durée de vie changent ensemble.
            await persistence.bufferIncomingAPIMessages([apiMsg], preferredLanguages: displayedLanguages(for: apiMsg))
        } else {
            await persistContentEdit(apiMsg, in: persistence)
        }
    }

    /// Message d'appel : l'édition serveur est la transition live → terminal
    /// (« en cours » → « Appel · 04:32 »). `markEdited` ne ré-applique JAMAIS la
    /// métadonnée et poserait isEdited — `applyCallNoticeUpdate` met à jour
    /// content + callSummaryJson sans flags d'édition.
    private func persistCallNoticeEdit(
        _ apiMsg: APIMessage, callSummary: CallSummaryMetadata, in persistence: MessagePersistenceActor
    ) async {
        let msgId = apiMsg.id
        do {
            try await persistence.applyCallNoticeUpdate(
                localId: msgId,
                content: apiMsg.content ?? "",
                callSummaryJson: try? JSONEncoder().encode(callSummary),
                lifetime: apiMsg.lifetime,
                serverUpdatedAt: apiMsg.updatedAt ?? apiMsg.editedAt ?? Date()
            )
            try await persistence.applyCallNoticeAttachments(from: apiMsg)
        } catch {
            Logger.messages.warning("[ConversationSocket] applyCallNoticeUpdate failed \(msgId, privacy: .public): \(error.localizedDescription, privacy: .public)")
        }
    }

    /// L'`editedAt` du SERVEUR, pas l'horloge de l'appareil : `markEdited`
    /// compare cette valeur à l'`editedAt` stocké pour rejeter les éditions
    /// périmées ou hors d'ordre, ce qui exige que tous les appareils comparent
    /// la même horloge.
    private func persistContentEdit(_ apiMsg: APIMessage, in persistence: MessagePersistenceActor) async {
        let msgId = apiMsg.id
        do {
            try await persistence.markEdited(
                localId: msgId,
                newContent: apiMsg.content ?? "",
                editedAt: apiMsg.editedAt ?? Date(),
                marksEdited: apiMsg.isEdited ?? true,
                arrivalsNotice: apiMsg.arrivalsNotice,
                // #11375 — l'auteur servi : le modérateur est gravé, l'auteur efface la mention.
                authorship: apiMsg.editAuthorship,
                quote: apiMsg.servedQuote(currentUserId: currentUserId, preferredLanguages: displayedLanguages(for: apiMsg))
            )
        } catch {
            Logger.messages.warning("[ConversationSocket] markEdited failed \(msgId, privacy: .public): \(error.localizedDescription, privacy: .public)")
        }
    }

    private func displayedLanguages(for apiMsg: APIMessage) -> [String] {
        ReaderPrism.displayed(for: AuthManager.shared.currentUser, as: .message, in: apiMsg.conversationId)
    }

    func applyDeleted(_ event: MessageDeletedEvent) async {
        // Une suppression pour tous évince aussi l'instantané des favoris : la
        // liste ne montre plus de pierre tombale.
        StarredMessagesStore.shared.remove(messageId: event.messageId)
        guard let persistence else { return }
        let msgId = event.messageId
        do {
            try await persistence.markDeleted(localId: msgId, deletedAt: Date(), sparingOpenedViewOnce: true)
        } catch {
            Logger.messages.warning("[ConversationSocket] markDeleted failed \(msgId, privacy: .public): \(error.localizedDescription, privacy: .public)")
        }
    }

    /// Jumeau SERVEUR d'une suppression (un message auto-détruit brûlé par
    /// `ExpiredMessagesCleanupService`) : même effet local, même écriture. Un
    /// message au bout de sa durée de vie part, lui, sans trace ni combustion
    /// (#26334).
    ///
    /// **La mort se GRAVE, elle ne s'oublie pas** (#7552) : le registre de
    /// réception est renseigné AVANT l'écriture, sans quoi la projection
    /// retrouvait un registre vide entre les deux et stampait une réception
    /// NEUVE. #7453 — le balayage des bannières est le seul à savoir qu'un
    /// message PRÉCIS vient de mourir pendant que l'application est à l'écran.
    ///
    /// **Un éphémère ENCORE À L'ÉCRAN brûle avant de partir** (#17938) :
    /// l'annonce demande la combustion à l'hôte AVANT de graver — l'hôte ne la
    /// rallume pas si elle joue déjà, et le magasin garde une ligne qui vient
    /// de mourir le temps de son feu (`MessageStore.burning`,
    /// `EphemeralBurn.freshDeathWindow`). L'écriture destructrice, elle, reste
    /// IMMÉDIATE : une mort différée survivrait à une app tuée dans la fenêtre.
    func applyExpired(_ event: MessageExpiredEvent) async {
        StarredMessagesStore.shared.remove(messageId: event.messageId)
        delegate?.burnAnnouncedEphemerals([event.messageId])
        EphemeralReceiptLedger.shared.noteDestruction(of: event.messageId)
        if let persistence {
            let msgId = event.messageId
            do {
                try await persistence.markDeleted(localId: msgId, deletedAt: Date(), expired: true)
                // #10433 — ses réponses partent avec lui, et une réponse dont
                // la citation est déjà morte part au lieu de rester « Message supprimé ».
                try await persistence.purgeQuoteCascade(fromDead: [msgId])
            } catch {
                Logger.messages.warning("[ConversationSocket] markDeleted (expired) failed \(msgId, privacy: .public): \(error.localizedDescription, privacy: .public)")
            }
        }
        Task { await NotificationActionHandler.sweepExpiredEphemeralBanners() }
    }

    /// **L'échéance SERVIE d'un éphémère** (contrat du fil #7451 point 5).
    /// Chez un destinataire elle ne REMPLACE pas l'échéance locale :
    /// `EphemeralDeadline.resolve` retient la plus PROCHE. Chez l'EXPÉDITEUR
    /// elle est la SEULE horloge (#8905) : `max D(u)`, qui recule à chaque
    /// destinataire qui reçoit plus tard — d'où le remplacement. Gravée en
    /// base : le fil relit GRDB.
    func applyCountdownStarted(_ event: MessageCountdownStartedEvent) async {
        if let delegate, let index = delegate.messageIndex(for: event.messageId) {
            delegate.messages[index].expiresAt = event.expiresAt
        }
        guard let persistence else { return }
        do {
            try await persistence.applyServedEphemeralDeadline(messageId: event.messageId, expiresAt: event.expiresAt)
        } catch {
            Logger.messages.warning("[ConversationSocket] servedEphemeralDeadline failed \(event.messageId, privacy: .public): \(error.localizedDescription, privacy: .public)")
        }
    }

    /// Masquage PERSONNEL : CE lecteur a retiré des messages de SA vue depuis
    /// un autre appareil. Pas `markDeleted` pour une ligne en clair : le message
    /// reste VIVANT pour les autres, et une pierre tombale resterait affichée à
    /// vie puisque le serveur ne le renverra plus à ce lecteur. L'annonce n'est
    /// signée par personne : une ligne chiffrée de bout en bout se masque, sa
    /// ligne et son clair restent (`ServedSignalStore.hideForMe`, #24493).
    /// Un message retiré de la vue ne reste pas dans les favoris.
    func applyHiddenForMe(ids hiddenIds: [String]) async {
        hiddenIds.forEach { StarredMessagesStore.shared.remove(messageId: $0) }
        guard let persistence else { return }
        do {
            try await ServedSignalStore(persistence: persistence).hideForMe(ids: hiddenIds)
        } catch {
            Logger.messages.warning("[ConversationSocket] hideForMe failed \(hiddenIds.count, privacy: .public) id(s): \(error.localizedDescription, privacy: .public)")
        }
    }

    /// Retour en vue PERSONNEL : le masquage a PURGÉ la ligne, et l'événement
    /// ne porte qu'une ADRESSE — le seul geste honnête est d'aller rechercher,
    /// ce que le délégué fait.
    func applyRestoredForMe(ids restoredIds: [String]) async {
        await delegate?.restoreMessagesForMe(ids: restoredIds)
    }

    /// Épingle, désépingle et réactions ANNONCÉES EN CLAIR par la passerelle
    /// s'écrivent par `ServedSignalStore` (#24408) : rien n'en atteint un
    /// message chiffré de bout en bout ni une conversation apprise chiffrée.
    /// Les signaux chiffrés authentifiés écrivent ailleurs (`EndToEndSignalApplier`).
    func applyPinned(_ event: MessagePinnedEvent) async {
        guard let persistence else { return }
        let msgId = event.messageId
        do {
            try await ServedSignalStore(persistence: persistence).updatePinned(localId: msgId, pinnedAt: Date(), pinnedBy: event.pinnedBy)
        } catch {
            Logger.messages.warning("[ConversationSocket] updatePinned failed \(msgId, privacy: .public): \(error.localizedDescription, privacy: .public)")
        }
    }

    func applyUnpinned(_ event: MessageUnpinnedEvent) async {
        guard let persistence else { return }
        let msgId = event.messageId
        do {
            try await ServedSignalStore(persistence: persistence).updatePinned(localId: msgId, pinnedAt: nil, pinnedBy: nil)
        } catch {
            Logger.messages.warning("[ConversationSocket] updateUnpinned failed \(msgId, privacy: .public): \(error.localizedDescription, privacy: .public)")
        }
    }

    /// Réaction d'un AUTRE utilisateur : la clé est marquée pour que la pill
    /// joue la comète. La garde compare `userId` (User.id, identité stable) —
    /// `participantId` ne vaut JAMAIS `currentUserId`, donc l'écho de sa propre
    /// réaction re-déclenchait la comète. `aggregation.count` sert de plafond :
    /// l'écho de MA réaction (clé Participant.id) ne s'empile pas sur la ligne
    /// optimiste (clé `currentUserId`), ce qui affichait « 2 » pour un tap.
    func applyReactionAdded(_ event: ReactionUpdateEvent) async {
        guard let persistence else { return }
        let served = ServedSignalStore(persistence: persistence)
        let msgId = event.messageId
        guard (try? await served.admits(messageKey: msgId)) != false else { return }
        if (event.userId ?? event.participantId) != currentUserId {
            ReactionAnimationGate.markAdded(messageId: event.messageId, emoji: event.emoji)
        }
        do {
            try await served.appendReaction(
                localId: msgId,
                reactionId: UUID().uuidString,
                messageId: msgId,
                participantId: event.participantId,
                emoji: event.emoji,
                maxCount: event.aggregation?.count,
                ownerUserId: event.userId
            )
        } catch {
            Logger.messages.warning("[ConversationSocket] appendReaction failed \(msgId, privacy: .public): \(error.localizedDescription, privacy: .public)")
        }
    }

    func applyReactionRemoved(_ event: ReactionUpdateEvent) async {
        guard let persistence else { return }
        do {
            try await ServedSignalStore(persistence: persistence).removeReaction(
                localId: event.messageId,
                emoji: event.emoji,
                participantId: event.participantId,
                ownerUserId: event.userId,
                aggregateCount: event.aggregation?.count,
                aggregateParticipantIds: event.aggregation?.participantIds
            )
        } catch {
            Logger.messages.warning("[ConversationSocket] removeReaction failed \(event.messageId, privacy: .public): \(error.localizedDescription, privacy: .public)")
        }
    }

    /// Le nom affiché est choisi par le client (`preferredDisplayName`,
    /// displayName d'abord, username en repli), le roster reste keyé par `userId`.
    func applyTypingStarted(_ event: TypingEvent) {
        guard delegate != nil, event.userId != currentUserId else { return }
        addTypingUser(id: event.userId, name: event.preferredDisplayName)
        resetTypingSafetyTimer(for: event.userId)
    }

    func applyTypingStopped(_ event: TypingEvent) {
        guard delegate != nil else { return }
        removeTypingUser(id: event.userId)
        clearTypingSafetyTimer(for: event.userId)
    }

    /// #7433 : le résumé décrit UN message (`summary.messageId`, sinon le dernier
    /// du fil) et ne touche que lui, s'il est le mien (`ReadStatusReceipt`).
    func applyReadStatus(_ event: ReadStatusUpdateEvent) async {
        guard let persistence else { return }
        await persistence.bufferReadStatusSummary(
            conversationId: conversationId, summary: event.summary, currentUserId: currentUserId
        )
    }

}
