import MeeshySDK
import MeeshyUI
import SwiftUI

/// K2 (#22450) — les puces du Kernel ouvert, dans l'ordre de la planche :
/// « Tout », les quatre dossiers, puis « Réglages », qui ouvre les réglages
/// au lieu de filtrer (une action, jamais la puce choisie). « Réglages » est
/// ÉPINGLÉE hors du défilement : la seule porte des réglages du Kernel reste à
/// l'écran quelle que soit la largeur ou la taille du texte.
nonisolated enum KernelHomeChip: Hashable, Sendable {
    case all
    case category(KernelCategory)
    case settings

    static let ordered: [KernelHomeChip] = scrolling + pinned
    /// Ce qui défile : les puces qui filtrent.
    static let scrolling: [KernelHomeChip] = [.all] + KernelCategory.allCases.map(KernelHomeChip.category)
    /// Ce qui ne défile jamais : l'action.
    static let pinned: [KernelHomeChip] = [.settings]

    static func selected(opened: KernelCategory?) -> KernelHomeChip {
        opened.map(KernelHomeChip.category) ?? .all
    }

    /// Une action ouvre (les réglages), une puce de choix filtre : la vue en tire le `kind` de la puce.
    var isAction: Bool { self == .settings }

    /// Le dossier que la puce ouvre ; `nil` pour « Tout » (l'accueil) et « Réglages ».
    var opens: KernelCategory? {
        guard case .category(let category) = self else { return nil }
        return category
    }
}

/// K2 — la rangée « Récents » : les derniers éléments gardés, tous dossiers
/// lisibles QUI HÉRITENT du code du Kernel confondus. Un dossier à code propre
/// n'y montre rien, même pendant sa minute : ses éléments ne se touchent que
/// depuis le dossier, où la minute se compte (K3).
nonisolated enum KernelRecents {
    static let limit = 4

    static func folders(_ all: [KernelCategory] = KernelCategory.allCases,
                        readable: (KernelCategory) -> Bool,
                        mode: (KernelCategory) -> KernelCategoryMode) -> [KernelCategory] {
        all.filter { readable($0) && mode($0) == .inherited }
    }

    /// Les `limit` lignes les plus récentes : seules elles seront déchiffrées.
    static func latest(_ rows: [KernelItemRow], limit: Int = limit) -> [KernelItemRow] {
        Array(rows.sorted { $0.createdAt > $1.createdAt }.prefix(limit))
    }
}

/// K3 — « Quand le Kernel se referme », en quatre lignes, au pied d'un dossier
/// qui a son propre code. Un dossier qui hérite du code du Kernel n'a pas de
/// minute à expliquer.
nonisolated enum KernelLockRules: CaseIterable, Sendable {
    case leavingLocks
    case folderMinute
    case backInTime
    case noPadlock

    static let all: [KernelLockRules] = allCases

    static func isShown(for mode: KernelCategoryMode) -> Bool { mode == .ownCode }

    var text: String {
        switch self {
        case .leavingLocks:
            return String(localized: "kernel.rules.leave", defaultValue: "On quitte le Kernel (autre puce, autre onglet, panneau fermé, app en arrière-plan) : tout se verrouille aussitôt.")
        case .folderMinute:
            return String(localized: "kernel.rules.minute", defaultValue: "On sort d'un dossier à code et on reste dans le Kernel : il reste ouvert 1 min, puis redemande son code.")
        case .backInTime:
            return String(localized: "kernel.rules.back", defaultValue: "On y revient avant la minute : pas de code.")
        case .noPadlock:
            return String(localized: "kernel.rules.noPadlock", defaultValue: "Aucun cadenas affiché : l'état se vit, il ne se décore pas.")
        }
    }

    var tint: Color {
        switch self {
        case .leavingLocks: return MeeshyColors.error
        case .folderMinute: return MeeshyColors.warning
        case .backInTime: return MeeshyColors.success
        case .noPadlock: return .secondary
        }
    }
}
