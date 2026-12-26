import Foundation
import MeeshySDK

/// **L'état de la VISITE qu'aucune ligne GRDB ne porte** : la vue unique texte
/// ouverte (#7618), l'éphémère en combustion (#8382), le clair qu'un message
/// chiffré de bout en bout a sur CET appareil (#12916) et le verdict de la
/// couche appareil d'un message hybride (#14369). Le fil rend
/// `MessageStore` ; ces états vivent au modèle de vue et se reposent ici, sur
/// chaque cellule, dans les modes que la liste sert — le site unique que la
/// cellule, la capture d'écran et les témoins lisent.
enum ThreadVisitState {
    static func apply(to message: inout MeeshyMessage, from viewModel: ConversationViewModel?) {
        message.isViewOnceRevealed = viewModel?.revealedViewOnceIds[message.id] == true
        message.isBurning = viewModel?.burningEphemeralIds[message.id] == true
        guard let viewModel else { return }
        applyDeviceClear(to: &message, from: viewModel)
        viewModel.startupDependencies.endToEndClear.hybrid.apply(to: &message)
    }

    /// Le clair de CET appareil, seul (#12916) : ce que juge le porteur de la marque d'une suite (#26424). La ligne
    /// d'un message chiffré de bout en bout ne porte ni son texte ni sa langue. L'ouverture d'une vue unique n'y
    /// entre pas : un message protégé ne porte pas la marque.
    static func applyDeviceClear(to message: inout MeeshyMessage, from viewModel: ConversationViewModel) {
        viewModel.startupDependencies.endToEndClear.apply(to: &message, conversationId: viewModel.conversationId)
    }
}
