import Combine
import MeeshySDK
import UIKit

/// **L'avancée des pièces qu'une autre app remet** (#26812) : la part copiée de
/// chacune, et l'aperçu montré avant le fichier.
///
/// Hors de `ShareSubject` : un pour cent de plus ne redessine que les tuiles
/// visibles, jamais la liste des destinataires ni le plan d'envoi.
@MainActor
final class ShareIncomingLoads: ObservableObject {
    nonisolated deinit {}

    @Published private(set) var fractions: [String: Double] = [:]
    @Published private(set) var previews: [String: UIImage] = [:]

    /// La part ne recule jamais : deux files l'annoncent, dans un ordre que rien
    /// ne garantit.
    func note(_ update: ShareIncomingUpdate) {
        switch update {
        case .progress(let id, let fraction):
            fractions[id] = max(fractions[id] ?? 0, fraction)
        case .preview(let id, let image):
            previews[id] = image
        case .ready(let piece):
            fractions[piece.id] = nil
        case .lost(let id, _):
            forget([id])
        case .text:
            return
        }
    }

    /// Une pièce retirée ou perdue ne garde rien en mémoire.
    func forget(_ ids: [String]) {
        for id in ids {
            fractions[id] = nil
            previews[id] = nil
        }
    }
}
