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

/// CE QUE L'ÉCRAN MONTE (#21420 : aucun état vide). Le rail toujours, mon profil en tête : le toucher ouvre ma fiche,
/// même sur une carte sans personne (#24115) ; la liste seulement s'il y a une zone ou une
/// publication proche à y lire ; la rangée de fiches seulement avec une personne choisie ET localisée. MA carte de
/// configuration est ouverte d'office, même sur une carte vide et même sans ma position (#22199) : elle passe devant la
/// liste, cède à une personne choisie, et repliée elle laisse une poignée qui la rouvre. Le mode liste se retient d'une
/// ouverture à l'autre : côté amis, il cède à la personne choisie, sinon « Lina est tout près » ouvrirait une liste de
/// zones.
nonisolated struct UnifiedMapStage: Equatable, Sendable {
    let showsRail: Bool
    let showsZoneList: Bool
    let showsCards: Bool
    let showsSelfCard: Bool
    /// Ma carte repliée : la poignée qui la rouvre, là où rien d'autre ne tient le bas.
    let showsSelfHandle: Bool
    /// La densité ne s'atténue que derrière des amis localisés : seule sur la carte, elle reste pleine.
    let densityOpacity: Double
    /// Les épingles d'amis s'atténuent côté publications (#22640) ; la mienne jamais.
    let peopleOpacity: Double

    /// Ma fiche et celles des personnes sont les pages d'une même rangée (#24116) : l'une ou l'autre la monte.
    var showsCardRow: Bool { showsCards || showsSelfCard }

    static func make(mode: UnifiedMapPublicationMode, focus: UnifiedMapFocus, selectedPersonId: String?, rail: [String],
                     zoneCount: Int, publicationCount: Int = 0, selfPanel: UnifiedMapSelfPanel) -> UnifiedMapStage {
        let isLocated = selectedPersonId.map { rail.contains($0) } ?? false
        let personHoldsTheBottom = focus == .friends && isLocated
        let hasSomethingToList = zoneCount > 0 || publicationCount > 0
        let showsZoneList = mode == .list && hasSomethingToList && !personHoldsTheBottom && selfPanel == .folded
        let showsCards = isLocated && !showsZoneList
        let bottomIsFree = !showsCards && !showsZoneList
        return UnifiedMapStage(
            showsRail: true,
            showsZoneList: showsZoneList,
            showsCards: showsCards,
            showsSelfCard: bottomIsFree && selfPanel == .open,
            showsSelfHandle: bottomIsFree && selfPanel == .folded,
            densityOpacity: rail.isEmpty ? 1 : focus.densityOpacity,
            peopleOpacity: focus.peopleOpacity
        )
    }
}

/// LE CLAVIER SUR GRAND ÉCRAN (#22642, planche « Grand écran ») : ⌘1 densité, ⌘2 épingles, ⌘3 liste ; ↑ et ↓ passent
/// à la personne voisine du rail.
nonisolated enum UnifiedMapKeys {
    static func mode(digit: Int) -> UnifiedMapPublicationMode? {
        switch digit {
        case 1: return .density
        case 2: return .pins
        case 3: return .list
        default: return nil
        }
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

    /// La largeur du panneau de zone, et celle que la carte garde au moins à côté de la colonne et du panneau.
    static let zonePanelWidth: Double = 360
    static let mapMinimumWidth: Double = 360

    /// Où s'ouvre une zone (#22663, planche § Grand écran) : en panneau à droite quand, la colonne et le panneau posés,
    /// la carte garde sa largeur minimale ; sinon en feuille. La bascule dépend de la PLACE LIBRE, jamais du modèle.
    static func zonePlacement(width: Double) -> UnifiedMapZonePlacement {
        guard make(width: width) == .column else { return .sheet }
        return width - columnWidth - zonePanelWidth >= mapMinimumWidth ? .panel : .sheet
    }
}

nonisolated enum UnifiedMapZonePlacement: Equatable, Sendable {
    case sheet, panel
}

/// « N personnes voient ta position » : la capsule ne paraît que si quelqu'un la voit, et jamais en fantôme, qui me
/// masque à tous, Sang compris (#24113).
nonisolated enum UnifiedMapViewers {
    static func count(recipients: Int, isGhost: Bool) -> Int? {
        recipients > 0 && !isGhost ? recipients : nil
    }
}
