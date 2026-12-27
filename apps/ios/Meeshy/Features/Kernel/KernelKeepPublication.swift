import Foundation
import MeeshySDK

/// **La boucle de « Chiffrer et garder »** : reprend au premier média non
/// gardé et s'arrête au premier refus. Rend combien sont gardés — un nouvel
/// essai repart de là, il ne double rien.
@MainActor
enum KernelKeepRun {
    static func resume(_ items: [KernelIncoming], from kept: Int,
                       add: (KernelIncoming) async -> Bool) async -> Int {
        var kept = kept
        while kept < items.count {
            guard await add(items[kept]) else { return kept }
            kept += 1
        }
        return kept
    }
}

nonisolated extension [KernelIncoming] {
    var shares: Set<String> { Set(compactMap(\.sharedPiece?.shareId)) }
    /// L'une de ces pièces, à n'importe quel rang, est peut-être déjà gardée.
    var areInDoubt: Bool { contains(where: \.mayBeKept) }
}

/// Ce que la feuille G6 reçoit : un ou plusieurs médias, en mémoire, ou un message entier (#26055).
struct KernelKeepBatch: Identifiable {
    let id = UUID()
    var items: [KernelIncoming]
    var message: KernelKeptParcel?
    /// Un second essai : ce lot a déjà été coupé une fois.
    var isRetry = false
    /// Le compte du GESTE : aucun autre ne reçoit ce lot, même après un téléchargement ou un changement de compte (#22821).
    let owner: String?

    /// Les dossiers que ce lot remplit ; un message entier va au sien.
    var folders: Set<String> { message == nil ? Set(items.map(\.category.rawValue)) : [KernelKept.folder] }

    /// Les partages d'une autre app dont ce lot tient des pièces.
    var shares: Set<String> { items.shares }

    init(items: [KernelIncoming], message: KernelKeptParcel? = nil, isRetry: Bool = false, owner: String?) {
        self.items = KernelIncomingName.distinct(items)
        self.message = message
        self.isRetry = isRetry
        self.owner = owner
    }
}

extension KernelKeepCopy {
    static func kept(count: Int) -> String {
        String(localized: "kernel.keep.done.many", defaultValue: "\(count) médias gardés dans le Kernel")
    }

    static func mediaCount(_ count: Int) -> String {
        String(localized: "kernel.keep.mediaCount", defaultValue: "\(count) médias")
    }

    /// L'échec d'un lot dit aussi ce qui est déjà gardé.
    static func failure(_ message: String, kept: Int, of total: Int) -> String {
        guard kept > 0 else { return message }
        return message + "\n" + String(localized: "kernel.keep.partial", defaultValue: "\(kept) sur \(total) déjà gardés")
    }

    /// Ce qui arrête une garde sans erreur du coffre : on est SORTI du Kernel
    /// (arrière-plan, verrouillage). Tout autre refus pose `lastError` ; son
    /// absence ne dit donc jamais « indisponible ».
    static var interrupted: String {
        String(localized: "kernel.keep.interrupted", defaultValue: "Garde interrompue : tu es sorti du Kernel.")
    }

    /// La validation est partie, sa réponse s'est perdue : le même média repart sans se doubler.
    static var maybeKept: String {
        String(localized: "kernel.keep.maybeKept", defaultValue: "Média peut-être déjà gardé. Touche Réessayer : il ne sera pas gardé deux fois.")
    }

    static var unconfirmed: String {
        String(localized: "kernel.keep.unconfirmed", defaultValue: "Impossible de vérifier si le média est gardé. Regarde dans ton Kernel.")
    }

    /// Un ajout sans code vient de partir, ou part déjà.
    static var adding: String {
        String(localized: "kernel.keep.adding", defaultValue: "Ajout au Kernel en cours…")
    }

    static func reason(lastError: String?) -> String {
        lastError ?? interrupted
    }
}
