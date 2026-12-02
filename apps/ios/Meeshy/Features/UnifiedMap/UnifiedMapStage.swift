import Foundation
import MeeshySDK

/// Une bannière de la carte unifiée (planche, états E2 à E4) : elle dit, sans jamais cacher la carte.
nonisolated enum UnifiedMapNotice: Equatable, Sendable {
    case offline
    case layerFailed(UnifiedMapLayer)
    case locationRefused
}

/// LES ÉTATS DE LA CARTE UNIFIÉE (#21326, planche E1 à E4), hors de la vue. Hors ligne, UNE bannière le dit (les
/// échecs qui en découlent ne s'y ajoutent pas) ; une couche en échec est nommée seule, l'autre reste ; le squelette
/// du rail ne paraît que sur un cache vide ; « aucun ami localisé » ne se dit qu'après un relevé abouti.
nonisolated struct UnifiedMapNotices: Equatable, Sendable {
    let banners: [UnifiedMapNotice]
    let showsRailSkeleton: Bool
    let showsEmptyFriends: Bool

    static func make(peopleState: LoadState, publicationsState: LoadState, isOffline: Bool, isLocationRefused: Bool,
                     railCount: Int) -> UnifiedMapNotices {
        let failed: [UnifiedMapLayer] = [
            (UnifiedMapLayer.people, peopleState), (UnifiedMapLayer.publications, publicationsState),
        ].filter { isError($0.1) }.map { $0.0 }
        let layers: [UnifiedMapNotice] = isOffline ? [.offline] : failed.map { UnifiedMapNotice.layerFailed($0) }
        return UnifiedMapNotices(
            banners: layers + (isLocationRefused ? [.locationRefused] : []),
            showsRailSkeleton: peopleState == .loading && railCount == 0,
            showsEmptyFriends: peopleState == .loaded && railCount == 0
        )
    }

    private static func isError(_ state: LoadState) -> Bool {
        guard case .error = state else { return false }
        return true
    }
}

/// CE QUE L'ÉCRAN MONTE : la liste des zones (troisième cran du bouton d'affichage), la rangée de fiches (seulement
/// avec une personne choisie ET localisée), et la personne attendue qui ne me partage pas sa position. Le mode liste se
/// retient d'une ouverture à l'autre : côté amis, il cède à la personne choisie et à la personne attendue, sinon une
/// notification « Lina est tout près » ouvrirait une liste de zones.
nonisolated struct UnifiedMapStage: Equatable, Sendable {
    let showsZoneList: Bool
    let showsCards: Bool
    /// La personne d'entrée (fiche, notification) dont aucune position n'est servie après un relevé abouti.
    let absentPersonId: String?

    static func make(mode: UnifiedMapPublicationMode, focus: UnifiedMapFocus, selectedPersonId: String?, rail: [String],
                     opening: UnifiedMapOpening, peopleState: LoadState, absentDismissed: Bool) -> UnifiedMapStage {
        let isLocated = selectedPersonId.map { rail.contains($0) } ?? false
        let absentPersonId = absent(opening, rail: rail, peopleState: peopleState, dismissed: absentDismissed)
        let personHoldsTheBottom = focus == .friends && (isLocated || absentPersonId != nil)
        let showsZoneList = mode == .list && !personHoldsTheBottom
        return UnifiedMapStage(
            showsZoneList: showsZoneList,
            showsCards: isLocated && !showsZoneList,
            absentPersonId: absentPersonId
        )
    }

    private static func absent(_ opening: UnifiedMapOpening, rail: [String], peopleState: LoadState,
                               dismissed: Bool) -> String? {
        guard !dismissed, peopleState == .loaded, let personId = opening.personId, !rail.contains(personId) else {
            return nil
        }
        return personId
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
