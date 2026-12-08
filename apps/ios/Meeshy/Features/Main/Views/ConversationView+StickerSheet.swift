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
    /// Le message dont ce sticker complète la moitié (#22810) : il part en réponse à lui.
    var completes: String? = nil
}

extension ConversationView {

    /// La porte de la barre du haut : le choix part aussitôt en message.
    func sendStickerChoice(_ choice: StickerSheetChoice) {
        ConversationStickerPayload.deliver(choice) { sendPendingSticker($0) }
    }

    /// L'onglet Stickers du tiroir : le choix rejoint la zone d'attachement,
    /// le tiroir reste ouvert, et (+) le compte.
    func stageStickerChoice(_ choice: StickerSheetChoice) {
        ConversationStickerPayload.deliver(choice) { pending in
            meeshyWithMotion(.rise, reduceMotion: reduceMotion) {
                composerState.pendingStickers.append(pending)
            }
        }
    }

    func sendPendingSticker(_ pending: PendingSticker) {
        ConversationStickerCatalogue.armReply(of: pending, in: &composerState, viewModel: viewModel, authority: menuAuthority)
        sendStickerImage(pending.image, sticker: pending.sticker, original: pending.original)
    }
}

/// **La destination de la conversation, une pour ses deux portes** (#22112) :
/// la feuille de la barre du haut et l'onglet Stickers du tiroir. Un sticker y
/// reste un message à part entière — Mee animé, descripteur de pack, sticker
/// cinématique, compté par le défi —, jamais une image préparée comme une
/// photo ; et les deux portes mènent à la même boutique.
enum ConversationStickerDestination {
    static func make(_ onChoice: @escaping (StickerSheetChoice) -> Void) -> StickerSheetDestination {
        StickerSheetDestination(diesCut: true, leadsToVitrine: true, onChoice: onChoice)
    }

    static func drawer(offersVisualMedia: Bool, stage: @escaping (StickerSheetChoice) -> Void) -> StickerSheetDestination? {
        offersVisualMedia ? make(stage) : nil
    }
}
