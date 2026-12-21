import Combine
import SwiftUI
import MeeshySDK
import MeeshyUI

/// LA MINI-CARTE D'UNE DERNIÈRE POSITION CONNUE dans l'aperçu d'un ami (#23175) : quand il ne partage rien en direct,
/// sa dernière position connue, avec son âge, estompée au-delà de 12 h ; la mienne quand l'appareil la connaît déjà.
/// Rien ne s'y touche.
struct FriendPreviewKnownMap: View {
    let pin: LocationKnownPin
    let me: SharedLocationFix?
    let height: CGFloat

    @State private var viewport: LocationMapViewport?

    var body: some View {
        let spots: [LocationMapSpot] = [(latitude: pin.latitude, longitude: pin.longitude, radiusMeters: 0)]
            + (me.map { [(latitude: $0.latitude, longitude: $0.longitude, radiusMeters: 0)] } ?? [])
        let focus = LocationMapRegion.fitting(spots, margin: FriendPreviewMapFrame.margin).map {
            LocationMapFocus(region: $0, token: Self.token(pin: pin, me: me), animated: false)
        }
        return ZStack {
            LocationMapCanvas(focus: focus, onViewport: { viewport = $0 })
            LocationMapPinsLayer(viewport: viewport, pins: [], me: me)
            LocationKnownPinsLayer(viewport: viewport, pins: [pin])
        }
        .allowsHitTesting(false)
        .frame(height: height)
        .clipped()
        .accessibilityHidden(true)
    }

    static func token(pin: LocationKnownPin, me: SharedLocationFix?) -> Int {
        var hasher = Hasher()
        hasher.combine((pin.latitude * 10_000).rounded())
        hasher.combine((pin.longitude * 10_000).rounded())
        if let me {
            hasher.combine((me.latitude * 10_000).rounded())
            hasher.combine((me.longitude * 10_000).rounded())
        }
        return hasher.finalize()
    }

    /// L'épingle de l'ami, sous le nom où je le vois.
    static func pin(of friend: FriendRequestUser, known: LocationKnownPosition) -> LocationKnownPin {
        LocationKnownPin(id: friend.id, name: friend.shownName, avatarURL: friend.avatar,
                         latitude: known.latitude, longitude: known.longitude, at: known.at,
                         ring: KnownPeopleCache.shared.ring(for: friend.id, served: nil))
    }

    /// Hors de tout acteur : `.values` lit cette suite hors du fil principal.
    nonisolated static func known(of userId: String,
                                  in all: AnyPublisher<[String: LocationKnownPosition], Never>) -> AnyPublisher<LocationKnownPosition?, Never> {
        all
            .map { @Sendable known in known[userId] }
            .removeDuplicates()
            .eraseToAnyPublisher()
    }

    static func known(of userId: String) -> AnyPublisher<LocationKnownPosition?, Never> {
        known(of: userId, in: SharedLocationsLiveHolder.live().$known.eraseToAnyPublisher())
    }
}
