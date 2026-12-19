import SwiftUI
import MeeshySDK
import MeeshyUI

/// Qui se voit sur la carte où l'on CHOISIT un lieu (#24950) : moi toujours, mes amis seulement si je le demande.
nonisolated enum LocationPickerPeopleLaw {
    /// Les amis ne se montrent qu'à la demande : la carte du choix reste d'abord celle du lieu.
    static let showsFriendsAtOpening = false

    static func shownPins<Pin>(_ pins: [Pin], showsFriends: Bool) -> [Pin] {
        showsFriends ? pins : []
    }

    static func symbol(showsFriends: Bool) -> String {
        showsFriends ? "person.2.fill" : "person.2"
    }
}

/// MOI ET MES AMIS SUR LA CARTE DU CHOIX (#24950) : la même couche d'épingles que la carte unifiée — mon avatar là où
/// je suis (avec ce que j'écoute), et, si je le demande, mes amis qui partagent leur position. Elle ne prend aucun
/// toucher : la carte glisse dessous, sous le pin du choix.
struct LocationPickerPeopleLayer: View {
    @ObservedObject var holder: UnifiedMapViewportHolder
    let myLatitude: Double?
    let myLongitude: Double?
    let showsFriends: Bool

    @StateObject private var people = SharedLocationsMapViewModel()

    private var me: SharedLocationFix? {
        guard let myLatitude, let myLongitude else { return nil }
        return SharedLocationFix(latitude: myLatitude, longitude: myLongitude)
    }

    private var myFace: UnifiedMapPersonFace? {
        guard let user = AuthManager.shared.currentUser else { return nil }
        return UnifiedMapPersonFace(name: user.displayName ?? user.username, avatarURL: user.avatar)
    }

    var body: some View {
        LocationMapPinsLayer(viewport: holder.viewport,
                             pins: LocationPickerPeopleLaw.shownPins(people.pins, showsFriends: showsFriends),
                             me: me, meFace: myFace, meId: AuthManager.shared.currentUser?.id,
                             dress: LocationMapPinDress(storyState: { _ in .none },
                                                        ring: UnifiedMapPersonFace.servedRing(of: people.pins)),
                             showsNames: true)
            .allowsHitTesting(false)
            .task { _ = await people.appeared() }
    }
}

/// Les mots du bouton « mes amis » de la carte du choix (sept langues dans `Localizable.xcstrings`).
enum LocationPickerPeopleCopy {
    static func friends(shown: Bool) -> String {
        shown
            ? String(localized: "location.picker.friends.hide", defaultValue: "Masquer mes amis", bundle: .main)
            : String(localized: "location.picker.friends.show", defaultValue: "Voir mes amis", bundle: .main)
    }
}
