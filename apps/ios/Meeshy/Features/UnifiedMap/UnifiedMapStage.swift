import Foundation
import MeeshySDK

/// Une bannière de la carte unifiée (planche, états E2 à E4) : elle dit, sans jamais cacher la carte.
nonisolated enum UnifiedMapNotice: Equatable, Sendable {
    case offline
    case layerFailed(UnifiedMapLayer)
    case locationRefused
}

/// LES BANNIÈRES DE LA CARTE UNIFIÉE (#21326, planche E2 à E4), hors de la vue. Hors ligne, UNE bannière le dit (les
/// échecs qui en découlent ne s'y ajoutent pas) ; une couche en échec est nommée seule, l'autre reste. La carte ne
/// dit jamais « rien ici » (#21420) : ce qui n'existe pas ne se monte pas.
nonisolated struct UnifiedMapNotices: Equatable, Sendable {
    let banners: [UnifiedMapNotice]

    static func make(peopleState: LoadState, publicationsState: LoadState, isOffline: Bool,
                     isLocationRefused: Bool) -> UnifiedMapNotices {
        let failed: [UnifiedMapLayer] = [
            (UnifiedMapLayer.people, peopleState), (UnifiedMapLayer.publications, publicationsState),
        ].filter { isError($0.1) }.map { $0.0 }
        let layers: [UnifiedMapNotice] = isOffline ? [.offline] : failed.map { UnifiedMapNotice.layerFailed($0) }
        return UnifiedMapNotices(banners: layers + (isLocationRefused ? [.locationRefused] : []))
    }

    private static func isError(_ state: LoadState) -> Bool {
        guard case .error = state else { return false }
        return true
    }
}

/// CE QUE L'ÉCRAN MONTE (#21420 : aucun état vide). Le rail seulement s'il a quelqu'un à montrer (une personne
/// localisée, ou un partage fini dont la position a été connue) ; la liste seulement s'il y a une zone ou une
/// publication proche à y lire ; la
/// rangée de fiches seulement avec une personne choisie ET localisée ; ma fiche quand je touche ma position. Sans rien
/// de tout cela, il reste la carte, sa densité et ses publications. Le mode liste se retient d'une ouverture à
/// l'autre : côté amis, il cède à la personne choisie, sinon « Lina est tout près » ouvrirait une liste de zones.
nonisolated struct UnifiedMapStage: Equatable, Sendable {
    let showsRail: Bool
    let showsZoneList: Bool
    let showsCards: Bool
    let showsSelfCard: Bool
    /// La densité ne s'atténue que derrière des amis localisés : seule sur la carte, elle reste pleine.
    let densityOpacity: Double

    static func make(mode: UnifiedMapPublicationMode, focus: UnifiedMapFocus, selectedPersonId: String?, rail: [String],
                     railEntryCount: Int, zoneCount: Int, publicationCount: Int = 0, selfIsOpen: Bool,
                     hasMyPosition: Bool) -> UnifiedMapStage {
        let showsSelfCard = selfIsOpen && hasMyPosition
        let isLocated = selectedPersonId.map { rail.contains($0) } ?? false
        let personHoldsTheBottom = focus == .friends && isLocated
        let hasSomethingToList = zoneCount > 0 || publicationCount > 0
        let showsZoneList = mode == .list && hasSomethingToList && !personHoldsTheBottom && !showsSelfCard
        return UnifiedMapStage(
            showsRail: railEntryCount > 0,
            showsZoneList: showsZoneList,
            showsCards: isLocated && !showsZoneList && !showsSelfCard,
            showsSelfCard: showsSelfCard,
            densityOpacity: rail.isEmpty ? 1 : focus.densityOpacity
        )
    }
}

/// La disposition : le rail d'avatars, ou une colonne libellée quand la LARGEUR le permet (jamais la classe de
/// taille : un panneau d'iPad est étroit).
nonisolated enum UnifiedMapLayout: Equatable, Sendable {
    case compact, column

    static let columnMinimumWidth: Double = 700
    static let columnWidth: Double = 300

    static func make(width: Double) -> UnifiedMapLayout {
        width >= columnMinimumWidth ? .column : .compact
    }
}

/// « N personnes voient ta position » : la capsule ne paraît que si quelqu'un la voit.
nonisolated enum UnifiedMapViewers {
    static func count(recipients: Int) -> Int? {
        recipients > 0 ? recipients : nil
    }
}
