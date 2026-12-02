import SwiftUI
import MeeshySDK
import MeeshyUI

/// LA PORTE DU FEED (#21326) : la route `Route.nearbyDiscovery` (bouton carte du Feed, « Voir près d'ici ») ouvre la
/// carte unifiée, côté publications, centrée sur le lieu touché s'il y en a un. Le staff y garde son outil
/// « Découvrir » : son bouton rend l'écran « À proximité » à la même place, sur la même route.
struct UnifiedMapFeedDoor: View {
    let initialCoordinate: RouteCoordinate?

    @State private var showsStaffTool = false

    var body: some View {
        let opening = UnifiedMapOpening.place(initialCoordinate)
        let context = UnifiedMapDoorContext(isUnified: UnifiedMapDoor.isUnified())
        if showsStaffTool || UnifiedMapDoor.destination(opening, context: context) == .legacy {
            NearbyDiscoveryView(initialCoordinate: initialCoordinate?.coordinate)
        } else {
            UnifiedMapScreen(opening: opening, isPresented: false, onStaffTool: staffTool)
        }
    }

    private var staffTool: (() -> Void)? {
        guard UnifiedMapStaffTool.isOffered(role: AuthManager.shared.currentUser?.role) else { return nil }
        return { showsStaffTool = true }
    }
}

/// LA PORTE DES PROCHES (#21326) : « Carte de mes proches » (ma fiche, Mes cercles), « Ma position », et le bouton
/// carte de Chats ouvrent la carte unifiée en plein écran, côté amis.
struct UnifiedMapPeopleDoor: View {
    let opening: UnifiedMapOpening

    var body: some View {
        let context = UnifiedMapDoorContext(isUnified: UnifiedMapDoor.isUnified())
        if UnifiedMapDoor.destination(opening, context: context) == .legacy {
            NearbyMapScreen()
        } else {
            UnifiedMapScreen(opening: opening, isPresented: true)
        }
    }
}

/// LA PORTE D'UNE PERSONNE (#21326) : « Carte » d'une fiche, « Voir sur la carte », la notification de proximité
/// ouvrent la carte unifiée sur cette personne. Là où la fiche entière se pose à côté de la carte (iPad), l'écran
/// d'avant reste : lui seul sait porter cette colonne.
struct UnifiedMapPersonDoor: View {
    let userId: String
    let displayName: String
    var onWrite: (() -> Void)?
    var onCall: (() -> Void)?
    var profile: ProfileLocationMapRequest.Profile?

    @Environment(\.horizontalSizeClass) private var sizeClass

    var body: some View {
        let opening = UnifiedMapOpening.person(userId: userId, displayName: displayName)
        let context = UnifiedMapDoorContext(isUnified: UnifiedMapDoor.isUnified(),
                                            keepsProfileColumn: profile != nil && sizeClass == .regular)
        if UnifiedMapDoor.destination(opening, context: context) == .legacy {
            PersonLocationMapScreen(userId: userId, displayName: displayName, onWrite: onWrite, onCall: onCall,
                                    profile: profile)
        } else {
            UnifiedMapScreen(opening: opening, isPresented: true,
                             entryReach: UnifiedMapEntryReach(userId: userId, onWrite: onWrite, onCall: onCall))
        }
    }
}

/// Le plein écran de la carte unifiée, posé par la racine (iPhone et iPad) sur `Router.presentedUnifiedMap` : le
/// bouton carte de Chats appelle `router.presentUnifiedMap(.chats)`.
struct UnifiedMapCover: ViewModifier {
    @ObservedObject var router: Router

    func body(content: Content) -> some View {
        content.fullScreenCover(item: $router.presentedUnifiedMap) { opening in
            UnifiedMapPeopleDoor(opening: opening)
        }
    }
}
