import MeeshySDK
import MeeshyUI
import SwiftUI
import UIKit.UIGestureRecognizerSubclass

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

/// **La carte garde le doigt.** Depuis iOS 18, ce qui s'est ouvert en grandissant se referme aussi en glissant vers le
/// bas ou en pinçant : les deux gestes d'une carte. Ce reconnaisseur muet commence dès que le doigt touche la carte et
/// n'échoue jamais : un geste posé au-dessus d'elle attend, donc ne la referme plus. Ceux de la carte vont avec lui ;
/// le glissé du bord et ✕ referment toujours.
final class MapTouchHold: UIGestureRecognizer {
    override init(target: Any?, action: Selector?) {
        super.init(target: target, action: action)
        cancelsTouchesInView = false
        delaysTouchesBegan = false
        delaysTouchesEnded = false
    }

    convenience init() { self.init(target: nil, action: nil) }

    nonisolated deinit {}

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
        if state == .possible { state = .began }
    }

    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) { finish(.ended, with: event) }

    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) { finish(.cancelled, with: event) }

    override func canPrevent(_ other: UIGestureRecognizer) -> Bool { holds(other) }

    override func canBePrevented(by other: UIGestureRecognizer) -> Bool { false }

    override func shouldBeRequiredToFail(by other: UIGestureRecognizer) -> Bool { holds(other) }

    /// Un geste posé au-dessus de la carte, hors le glissé du bord.
    private func holds(_ other: UIGestureRecognizer) -> Bool {
        guard let map = view, let place = other.view, !(other is UIScreenEdgePanGestureRecognizer) else { return false }
        return !place.isDescendant(of: map)
    }

    /// Le dernier doigt levé rend la main ; un pincement qui se finit d'un doigt la garde.
    private func finish(_ outcome: UIGestureRecognizer.State, with event: UIEvent) {
        let isHeld = event.touches(for: self)?.contains { $0.phase != .ended && $0.phase != .cancelled } ?? false
        if !isHeld { state = outcome }
    }
}
