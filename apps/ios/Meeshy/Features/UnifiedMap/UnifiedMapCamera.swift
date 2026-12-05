import Foundation
import MeeshySDK

/// LA CAMÉRA DE LA CARTE UNIFIÉE (#21326). Quatre causes déplacent la carte, par UN jeton monotone :
///
/// - le cadrage d'OUVERTURE, choisi par l'entrée, joué UNE fois : le lieu d'une publication ; la personne attendue
///   (son vol, quand sa position arrive) ; moi (Feed, « Ma position ») ; tous mes proches (carte des proches).
///   La carte des publications ne se cadre JAMAIS sur mes amis, et un relevé tardif ne reprend pas la carte ;
/// - une personne choisie (rail, épingle, fiche) : chaque vol du modèle rejoue, même vers la même personne ;
/// - « ma position » (le bouton) : rejoue à chaque toucher.
struct UnifiedMapCamera: Equatable {
    /// Le rayon montré autour d'un lieu ou de moi, à l'ouverture et au bouton.
    static let aroundRadiusMeters: Double = 1_500
    static let peopleMargin = 1.6

    private(set) var focus: LocationMapFocus?
    private var hasFramedOpening = false
    private var playedFlightToken: Int?

    /// Le cadrage d'ouverture, rejoué à chaque donnée qui arrive tant qu'il n'a pas eu lieu.
    mutating func settle(opening: UnifiedMapOpening, me: UnifiedMapPoint?, people: [UnifiedMapPoint],
                         peopleAreSettled: Bool) {
        guard !hasFramedOpening,
              let region = Self.openingRegion(opening, me: me, people: people, peopleAreSettled: peopleAreSettled)
        else { return }
        hasFramedOpening = true
        play(region)
    }

    /// Le vol du modèle vers la personne choisie. Un vol déjà joué ne rejoue pas ; un nouveau jeton rejoue toujours.
    mutating func personChosen(_ flight: LocationMapFocus?) {
        guard let flight, flight.token != playedFlightToken else { return }
        playedFlightToken = flight.token
        hasFramedOpening = true
        play(flight.region)
    }

    /// Le bouton « ma position ».
    mutating func located(_ me: UnifiedMapPoint) {
        guard let region = Self.around(me) else { return }
        hasFramedOpening = true
        play(region)
    }

    private mutating func play(_ region: LocationMapRegion) {
        focus = LocationMapFocus(region: region, token: (focus?.token ?? 0) + 1)
    }

    private static func openingRegion(_ opening: UnifiedMapOpening, me: UnifiedMapPoint?, people: [UnifiedMapPoint],
                                      peopleAreSettled: Bool) -> LocationMapRegion? {
        if let center = opening.center { return around(center) }
        switch opening.kind {
        case .feed, .place, .me, .sharing:
            return me.flatMap { around($0) }
        case .person:
            return peopleAreSettled ? me.flatMap { around($0) } : nil
        case .people:
            guard people.isEmpty else { return fitting(people + [me].compactMap { $0 }) }
            return peopleAreSettled ? me.flatMap { around($0) } : nil
        }
    }

    private static func around(_ point: UnifiedMapPoint) -> LocationMapRegion? {
        LocationMapRegion.fitting([(latitude: point.latitude, longitude: point.longitude,
                                    radiusMeters: aroundRadiusMeters)], margin: 1)
    }

    private static func fitting(_ points: [UnifiedMapPoint]) -> LocationMapRegion? {
        LocationMapRegion.fitting(points.map { (latitude: $0.latitude, longitude: $0.longitude, radiusMeters: 0) },
                                  margin: peopleMargin)
    }
}
