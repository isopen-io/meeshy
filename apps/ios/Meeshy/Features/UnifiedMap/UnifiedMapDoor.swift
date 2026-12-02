import Foundation
import MeeshySDK

/// Ce qu'une entrée ouvre : la carte unifiée, ou l'écran d'avant.
nonisolated enum UnifiedMapDestination: Equatable, Sendable {
    case unified(UnifiedMapOpening)
    case legacy
}

/// Ce que la porte sait de l'hôte au moment d'ouvrir.
nonisolated struct UnifiedMapDoorContext: Equatable, Sendable {
    var isUnified = true
    /// La fiche entière est posée à côté de la carte (iPad, planche iPad-Split) : la carte d'une personne garde alors
    /// l'écran qui sait la porter.
    var keepsProfileColumn = false
}

/// LA PORTE DE LA CARTE UNIFIÉE (#21326) : le SEUL endroit qui décide, pour chaque entrée, entre la carte unifiée et
/// l'écran d'avant. Les hôtes (route du Feed, fiche, Mes cercles, notification) ne construisent plus aucune carte
/// eux-mêmes. Les anciens écrans restent dans le dépôt : le repli est un réglage, pas un retour de code.
nonisolated enum UnifiedMapDoor {
    /// Le repli : `true` rend les anciens écrans à toutes les entrées.
    static let legacyKey = "unifiedMap.door.legacy"

    static func isUnified(_ defaults: UserDefaults = .standard) -> Bool {
        !defaults.bool(forKey: legacyKey)
    }

    static func destination(_ opening: UnifiedMapOpening, context: UnifiedMapDoorContext) -> UnifiedMapDestination {
        guard context.isUnified else { return .legacy }
        guard !(opening.kind == .person && context.keepsProfileColumn) else { return .legacy }
        return .unified(opening)
    }
}

/// L'OUTIL « DÉCOUVRIR » DU STAFF (`FeedPostsMapView`, dans l'écran « À proximité ») reste atteignable depuis la carte
/// unifiée : il n'est pas une couche de personnes, il s'ouvre à part, pour le staff seulement.
nonisolated enum UnifiedMapStaffTool {
    static func isOffered(role: String?) -> Bool {
        NearbyDiscoverAccess.isAllowed(role: role)
    }
}

/// Écrire, appeler, ouvrir une publication : sur une carte PRÉSENTÉE (plein écran), la carte part d'abord, sinon la
/// conversation s'ouvrirait dessous. Sur une carte poussée, la destination se pousse par-dessus.
enum UnifiedMapLeaving {
    static func wrap(_ action: (() -> Void)?, isPresented: Bool, leave: @escaping () -> Void) -> (() -> Void)? {
        guard let action else { return nil }
        guard isPresented else { return action }
        return {
            leave()
            action()
        }
    }
}
