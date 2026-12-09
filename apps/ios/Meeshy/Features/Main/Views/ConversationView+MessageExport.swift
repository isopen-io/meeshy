import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - « Imager » un message (#8692, ex « Exporter en image »)

extension ConversationView {

    /// Ouvre l'atelier « Imagine » sur le message tel que le lecteur le lit —
    /// la traduction servie par le Prisme, ou l'original, et ses médias — plus
    /// ceux du message cité quand il est en mémoire (#8901). Un vocal part dans
    /// la piste que la bulle fait entendre (#8979).
    /// `quick` applique le format par défaut et enregistre dès que la carte
    /// est peinte.
    func beginMessageExport(_ message: Message, quick: Bool) {
        guard let request = cardRequest(for: message, quick: quick) else { return MessageCardExportMenu.announceFailure() }
        MessageCardExportPresenter.present(request)
    }

    /// **« Composer »** (#23013) : la même carte, un modèle vedette tiré au
    /// hasard, au premier plan du studio, qui s'ouvre caméra armée pour le fond.
    func beginCardCompose(_ message: Message) {
        guard let request = cardRequest(for: message, quick: false) else { return MessageCardExportMenu.announceFailure() }
        composerState.composeMediaTarget = ComposerSeedTarget(card: ComposerCardSeed(request: request), messageId: message.id)
    }

    private func cardRequest(for message: Message, quick: Bool) -> MessageCardExportRequest? {
        MessageCardExportMenu.request(message: message, in: viewModel, conversationTitle: conversation?.title, accentColor: accentColor, quick: quick)
    }
}
