import Foundation
import MeeshySDK
import MeeshyUI

/// **Ce que devient un Genmoji ou un sticker du clavier, séparé de la phrase** (#23156, #23147, #23150).
///
/// Il part TOUJOURS en message à part. Une destination qui sait recevoir une référence (`onReference`) — une
/// conversation que le serveur peut lire — le reçoit PAR SA RÉFÉRENCE de bibliothèque (`UserStickerRef`) une fois
/// la bibliothèque du serveur l'a résolu, ou téléversé une fois : aucune image ne part avec le message. Quand
/// rien n'est rangé — destination qui ne l'autorise pas (chiffrée, vue chiffrée, inconnue), compte absent,
/// réseau coupé —, il part comme l'image d'hier (`.library`), sans second essai de rangement.
///
/// Une destination sans `onReference` — une conversation chiffrée ou de mode inconnu, un commentaire hors du
/// détail d'un post — garde l'ordre d'hier : l'image d'abord, puis le rangement si la destination l'autorise.
/// Une destination qui reçoit les références sans autoriser le serveur (un commentaire : `mayKeepInServerLibrary`
/// reste `false`) part aussi en image.
enum KeyboardStickerDelivery {
    /// `register` range le sticker si la destination l'autorise, et rend sa référence ou `nil`.
    static func deliver(_ item: StoryStickerLibraryItem, to destination: StickerSheetDestination,
                        register: () async -> UserStickerRef?) async {
        guard let onReference = destination.onReference else {
            destination.onChoice(.library(item))
            _ = await register()
            return
        }
        guard let reference = await register() else { return destination.onChoice(.library(item)) }
        onReference(StickerReferencePick(reference: .user(reference)))
    }
}
