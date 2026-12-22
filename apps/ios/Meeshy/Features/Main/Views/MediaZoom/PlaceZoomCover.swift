import MeeshySDK
import MeeshyUI
import SwiftUI

/// **La carte d'un lieu, depuis la vignette ou la pastille touchée** (#25934) :
/// la même surface plein écran pour une bulle, un post, un réel et un
/// commentaire (« Ouvrir dans Plans », « Itinéraire »).
struct PlaceZoomCover: ViewModifier {
    @Binding var item: BubbleFullscreenPlace?
    let accentColor: String
    let senderName: String?

    func body(content: Content) -> some View {
        content.modifier(ZoomCover(item: $item, route: MediaZoomRoute(source: { MediaZoomLaw.id(.place, $0.id) })) { item in
            LocationPlaceMapScreen(
                latitude: item.place.latitude,
                longitude: item.place.longitude,
                placeName: item.place.name,
                address: item.place.address,
                accentColor: accentColor,
                senderName: senderName
            ).closesForConversationOpening(.place)
        })
    }
}
