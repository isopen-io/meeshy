import MeeshySDK
import MeeshyUI
import SwiftUI

/// K2 (#22450) — les puces du Kernel ouvert, dans l'ordre de la planche :
/// « Tout », les quatre dossiers, puis « Réglages », qui ouvre les réglages
/// au lieu de filtrer (une action, jamais la puce choisie).
nonisolated enum KernelHomeChip: Hashable, Sendable {
    case all
    case category(KernelCategory)
    case settings

    static let ordered: [KernelHomeChip] = [.all] + KernelCategory.allCases.map(KernelHomeChip.category) + [.settings]

    static func selected(opened: KernelCategory?) -> KernelHomeChip {
        opened.map(KernelHomeChip.category) ?? .all
    }

    var isFilter: Bool { self != .settings }

    /// Le dossier que la puce ouvre ; `nil` pour « Tout » (l'accueil) et « Réglages ».
    var opens: KernelCategory? {
        guard case .category(let category) = self else { return nil }
        return category
    }
}

/// K2 — la rangée « Récents » : les derniers éléments gardés, tous dossiers
/// lisibles confondus. Un dossier encore sous son propre code n'y montre rien.
nonisolated enum KernelRecents {
    static let limit = 4

    static func latest(_ entries: [KernelCategory: [KernelEntry]],
                       readable: (KernelCategory) -> Bool,
                       limit: Int = limit) -> [KernelEntry] {
        Array(entries
            .filter { readable($0.key) }
            .flatMap(\.value)
            .sorted { $0.row.createdAt > $1.row.createdAt }
            .prefix(limit))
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
