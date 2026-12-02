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
/// du rail ne paraît que sur un cache vide ; « aucun ami localisé » ne se dit qu'après un relevé abouti, ou sur un
/// cache FRAIS qui ne sert personne (#21397) — un cache périmé se revalide d'abord, sans quoi l'état clignoterait.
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
            showsEmptyFriends: [LoadState.loaded, .cachedFresh].contains(peopleState) && railCount == 0
        )
    }

    private static func isError(_ state: LoadState) -> Bool {
        guard case .error = state else { return false }
        return true
    }
}

/// LA COUCHE PUBLICATIONS VIDE (#21397) : côté publications, une carte sans rien dessus doit dire pourquoi — tous les
/// types éteints (une puce les rallume), ou un cadre servi sans publication (déplacer ou dézoomer). Rien avant la
/// réponse, rien sur un échec ou hors ligne : ceux-là ont leur bannière. Côté amis, la densité n'est qu'un décor.
nonisolated enum UnifiedMapPublicationsEmptiness: Equatable, Sendable {
    case everyKindOff
    case nothingHere

    static func resolve(focus: UnifiedMapFocus, state: LoadState, enabledKinds: Set<PublicationKind>,
                        hasPublications: Bool) -> UnifiedMapPublicationsEmptiness? {
        guard focus == .publications else { return nil }
        if enabledKinds.isEmpty { return .everyKindOff }
        guard [LoadState.loaded, .cachedFresh].contains(state), !hasPublications else { return nil }
        return .nothingHere
    }
}

/// LES SORTIES DE E1 (#21397, planche « Partage la tienne, ou redemande ») : partager la mienne avec qui vient de
/// partager, et lui redemander ; quand personne n'a partagé récemment, mes cercles, où je choisis avec qui partager.
/// Jamais un état vide sans bouton.
nonisolated struct UnifiedMapEmptyFriendsExits<Action> {
    let primary: Action
    let secondary: Action?

    static func resolve(shareMine: Action?, reask: Action?, circles: Action) -> UnifiedMapEmptyFriendsExits {
        guard let first = shareMine ?? reask else {
            return UnifiedMapEmptyFriendsExits(primary: circles, secondary: nil)
        }
        return UnifiedMapEmptyFriendsExits(primary: first, secondary: shareMine == nil ? circles : reask)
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
