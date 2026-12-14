import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - Ce que devient un choix de la feuille unique (#9189, #9190, #21962)

/// **Un sticker prêt à partir** : l'image qui peint la bulle tout de suite, le
/// descripteur qui voyage avec (Mee animé, pack, gabarit, défi), et le fichier
/// d'origine d'un sticker cinématique. La porte de la barre du haut l'envoie ;
/// le tiroir du (+) le pose dans la zone, et il part à l'envoi.
struct PendingSticker: Identifiable {
    let id = UUID().uuidString
    let image: UIImage
    let sticker: MessageSticker?
    var original: StickerSendPipeline.OriginalFile? = nil
}

extension ConversationView {

    /// La porte de la barre du haut ET l'onglet Stickers du tiroir : le choix part aussitôt en message (retour porteur 27), une référence sans image (#23147).
    func sendStickerChoice(_ choice: StickerSheetChoice) {
        guard case .reference(let pick) = choice else { return ConversationStickerPayload.deliver(choice, isEndToEnd: viewModel.endToEndSealer.requiresSeal) { sendPendingSticker($0) } }
        ConversationStickerCatalogue.armReply(ofReference: pick.reference, in: &composerState, viewModel: viewModel, authority: menuAuthority)
        StickerSendRoute.dispatch(pick.reference, route: outgoingReplyRoute, composer: $composerState, viewModel: viewModel) { FeedbackToastManager.shared.showError($0) }
    }

    func sendPendingSticker(_ pending: PendingSticker) {
        ConversationStickerCatalogue.armReply(of: pending, in: &composerState, viewModel: viewModel, authority: menuAuthority)
        StickerSendRoute.dispatch(pending, route: outgoingReplyRoute, composer: $composerState, viewModel: viewModel) { sendStickerImage($0.image, sticker: $0.sticker, original: $0.original) }
    }
}

/// **La destination de la conversation, une pour ses deux portes** (#22112) :
/// la feuille de la barre du haut et l'onglet Stickers du tiroir. Un sticker y
/// reste un message à part entière — Mee animé, descripteur de pack, sticker
/// cinématique, compté par le défi —, jamais une image préparée comme une
/// photo ; et les deux portes mènent à la même boutique.
enum ConversationStickerDestination {
    /// `receivesReferences` : la feuille sert les packs installés et rend le choix PAR SA RÉFÉRENCE (#23147), un
    /// `.reference` que la porte envoie sans image. Faux, elle garde ses sources d'hier.
    static func make(receivesReferences: Bool = false, _ onChoice: @escaping (StickerSheetChoice) -> Void) -> StickerSheetDestination {
        let destination = StickerSheetDestination(diesCut: true, leadsToVitrine: true, onChoice: onChoice)
        guard receivesReferences else { return destination }
        return destination.receivingReferences { onChoice(.reference($0)) }
    }

    static func drawer(offersVisualMedia: Bool, conversationId: String? = nil, encryptionMode: String?? = .none,
                       stage: @escaping (StickerSheetChoice) -> Void) -> StickerSheetDestination? {
        guard offersVisualMedia else { return nil }
        var destination = make(receivesReferences: receivesReferences(encryptionMode: encryptionMode), stage)
        destination.mayKeepInServerLibrary = serverLibraryGate(conversationId: conversationId, encryptionMode: encryptionMode)
        return destination
    }

    /// **Une conversation reçoit-elle un sticker par sa référence ?** (#23147) Seulement si le serveur peut la lire
    /// (`serverMayKeepStickers`) et que cet appareil ne la sait pas chiffrée (`sealed`, la mémoire « vue e2ee reste
    /// e2ee » du fil) : une référence ne voyage jamais en clair vers une conversation chiffrée, que la passerelle
    /// refuserait. Sinon la feuille garde ses sources d'hier, donc le chemin de l'image et sa garde E2EE.
    nonisolated static func receivesReferences(encryptionMode: String??, sealed: Bool = false) -> Bool {
        !sealed && serverMayKeepStickers(encryptionMode: encryptionMode)
    }

    /// **La porte de la bibliothèque serveur d'une conversation**, interrogée à l'envoi : le mode servi doit être
    /// lisible par le serveur ET la garde du bout en bout (`EndToEndDestinationGuard` : mémoire « vue e2ee reste
    /// e2ee », ligne et fil du cache) ne doit pas sceller la conversation. Sans identifiant, rien ne part.
    static func serverLibraryGate(
        conversationId: String?, encryptionMode: String??,
        seals: @escaping @MainActor (String, String?) async -> Bool = { await EndToEndDestinationGuard().seals($0, served: [$1]) }
    ) -> @MainActor () async -> Bool {
        {
            guard let conversationId, case .some(let mode) = encryptionMode,
                  serverMayKeepStickers(encryptionMode: encryptionMode) else { return false }
            return await !seals(conversationId, mode)
        }
    }

    /// **Un sticker posé dans cette conversation peut-il rejoindre la bibliothèque du serveur ?** (#23150) Seulement
    /// si la conversation est CONNUE (`.some`) et que son mode laisse le serveur lire le clair : sans chiffrement,
    /// `server` ou `hybrid`. Une conversation `e2ee`, inconnue ou d'un mode non reconnu n'autorise rien.
    nonisolated static func serverMayKeepStickers(encryptionMode: String??) -> Bool {
        guard case .some(let mode) = encryptionMode else { return false }
        return mode == nil || mode == "server" || mode == "hybrid"
    }
}

extension StickerSheetDestination {
    /// La même destination, sans la référence quand cet appareil sait la conversation chiffrée (`sealed`, la mémoire
    /// « vue e2ee reste e2ee » du fil, #23147) : la feuille du haut et l'onglet du tiroir tranchent par la même loi,
    /// `ConversationStickerDestination.receivesReferences`.
    func refusingReferences(sealed: Bool) -> StickerSheetDestination {
        guard sealed else { return self }
        var served = self
        served.onReference = nil
        return served
    }
}
