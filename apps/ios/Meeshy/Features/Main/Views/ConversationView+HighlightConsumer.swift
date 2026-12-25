import SwiftUI
import MeeshySDK

// MARK: - Le surlignage demandé par le routeur
//
// Extrait de `ConversationView.swift` (cohésion). Une notification, un retour de
// lecteur ou la fiche de conversation posent un message à viser dans le routeur ;
// la conversation le consomme par ce chemin UNIQUE. Le défilement lui-même reste
// à l'hôte (`scrollTo`) : l'état de défilement est le sien.

/// Consomme `router.pendingHighlightMessageId` : scroll + flash sur le
/// message cible (fetch de la fenêtre autour si hors page chargée).
/// Scopé par conversation : un highlight posé pour une AUTRE conversation
/// n'est ni consommé ni « brûlé » ici — il reste disponible pour la bonne.
struct ConversationHighlightConsumer {
    let router: Router
    let conversationId: String?
    let isLoaded: (String) -> Bool
    let loadAround: @MainActor (String) async -> Void
    let scrollTo: (String) -> Void

    /// La demande ne se retire qu'à l'instant de viser (#26056) : sous deux feuilles qui partent l'une après l'autre, la
    /// conversation est démontée puis remontée, et une vue qui l'emportait en partant laissait la suivante en bas du fil.
    func consume() async {
        guard let messageId = target else { return }
        await router.presentedSurfacesHaveLeft()
        guard await cancellableSleep(for: .milliseconds(300)), !Task.isCancelled else { return forgetIfLeft(messageId) }
        guard target == messageId else { return }
        forget()
        if !isLoaded(messageId) {
            await loadAround(messageId)
            guard !Task.isCancelled, await cancellableSleep(for: .milliseconds(100)), !Task.isCancelled else { return }
        }
        scrollTo(messageId)
    }

    private var target: String? {
        guard let messageId = router.pendingHighlightMessageId, !messageId.isEmpty else { return nil }
        if let scopedId = router.pendingHighlightConversationId, let conversationId, scopedId != conversationId { return nil }
        return messageId
    }

    /// La conversation a quitté l'écran avant l'atterrissage : sa prochaine ouverture ne saute pas.
    private func forgetIfLeft(_ messageId: String) {
        guard target == messageId, !(conversationId.map(router.isStacked) ?? false) else { return }
        forget()
    }

    private func forget() {
        router.pendingHighlightMessageId = nil
        router.pendingHighlightConversationId = nil
    }
}

extension ConversationHighlightConsumer {
    init(router: Router, conversationId: String?, viewModel: ConversationViewModel, scrollTo: @escaping (String) -> Void) {
        self.init(router: router, conversationId: conversationId,
                  isLoaded: { id in viewModel.messages.contains { $0.id == id } },
                  loadAround: { await viewModel.loadMessagesAround(messageId: $0) },
                  scrollTo: scrollTo)
    }
}
