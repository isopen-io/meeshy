import Foundation
import MeeshySDK

/// LA CAMÉRA DE LA CARTE UNIFIÉE (#21326). Quatre causes déplacent la carte, par UN jeton monotone :
///
/// - le cadrage d'OUVERTURE, choisi par l'entrée, joué UNE fois : le lieu d'une publication ; la personne attendue
///   (son vol, quand sa position arrive) ; moi (Feed, « Ma position ») ; tous mes proches (carte des proches).
///   La carte des publications ne se cadre JAMAIS sur mes amis, et un relevé tardif ne reprend pas la carte ;
/// - une personne choisie (rail, épingle, fiche) : chaque vol du modèle rejoue, même vers la même personne ; le
///   balayage des fiches arrive en ressort (#24116) ;
/// - « ma position » (le bouton) : rejoue à chaque toucher.
struct UnifiedMapCamera: Equatable {
    /// Le rayon montré autour d'un lieu ou de moi, à l'ouverture et au bouton.
    static let aroundRadiusMeters: Double = 1_500
    static let peopleMargin = 1.6
    /// La part du bas de la carte que ma carte de configuration ouverte peut couvrir (#22199) : le cadrage se pose
    /// au-dessus, pour que la carte ne masque jamais mon épingle.
    static let selfCardClearance = 0.4
    /// La réserve la plus haute : au-delà, la carte disparaîtrait sous ma fiche.
    static let maximumClearance = 0.8

    private(set) var focus: LocationMapFocus?
    private var hasFramedOpening = false
    private var playedFlightToken: Int?

    /// Le cadrage d'ouverture, rejoué à chaque donnée qui arrive tant qu'il n'a pas eu lieu.
    mutating func settle(opening: UnifiedMapOpening, me: UnifiedMapPoint?, people: [UnifiedMapPoint],
                         peopleAreSettled: Bool, bottomClearance: Double = 0) {
        guard !hasFramedOpening,
              let region = Self.openingRegion(opening, me: me, people: people, peopleAreSettled: peopleAreSettled)
        else { return }
        hasFramedOpening = true
        play(Self.clearing(region, bottom: bottomClearance))
    }

    /// Le vol du modèle vers la personne choisie. Un vol déjà joué ne rejoue pas ; un nouveau jeton rejoue toujours.
    /// Sous « Réduire les animations », la carte se pose sans voler (#22642), et donc sans ressort.
    mutating func personChosen(_ flight: LocationMapFocus?, reduceMotion: Bool = false) {
        guard let flight, flight.token != playedFlightToken else { return }
        playedFlightToken = flight.token
        hasFramedOpening = true
        play(flight.region, animated: !reduceMotion, springs: flight.springs && !reduceMotion)
    }

    /// Le bouton « ma position » ; revenir sur ma fiche en balayant les fiches y vole en ressort (#24116).
    mutating func located(_ me: UnifiedMapPoint, bottomClearance: Double = 0, reduceMotion: Bool = false,
                          springs: Bool = false) {
        guard let region = Self.around(me) else { return }
        hasFramedOpening = true
        play(Self.clearing(region, bottom: bottomClearance), animated: !reduceMotion, springs: springs && !reduceMotion)
    }

    /// Toucher, dans le rail, un ami dont je connais la dernière position (#24949) : la carte s'y pose, au-dessus de
    /// sa fiche.
    mutating func knownChosen(_ point: UnifiedMapPoint, bottomClearance: Double = 0, reduceMotion: Bool = false) {
        guard let region = Self.around(point) else { return }
        hasFramedOpening = true
        play(Self.clearing(region, bottom: bottomClearance), animated: !reduceMotion)
    }

    /// Toucher un groupe de personnes (#22664) : la carte se rapproche jusqu'à les montrer toutes ; sous « Réduire les
    /// animations », elle s'y pose sans voler.
    mutating func grouped(_ points: [UnifiedMapPoint], reduceMotion: Bool = false) {
        guard let region = Self.fitting(points) else { return }
        hasFramedOpening = true
        play(region, animated: !reduceMotion)
    }

    /// La part du bas que ma fiche couvre, MESURÉE sur la carte réelle (#22231) : sa hauteur occupée sur celle de la
    /// carte, plafonnée ; tant que l'une des deux n'est pas mesurée, la part fixe.
    static func clearance(occupied: Double, mapHeight: Double) -> Double {
        guard occupied > 0, mapHeight > 0 else { return selfCardClearance }
        return min(maximumClearance, occupied / mapHeight)
    }

    /// La même région, montrée dans la part HAUTE de la carte : son bord haut ne bouge pas, l'étendue grandit d'autant
    /// que le bas est couvert.
    static func clearing(_ region: LocationMapRegion, bottom share: Double) -> LocationMapRegion {
        guard share > 0, share < 1 else { return region }
        let delta = region.latitudeDelta / (1 - share)
        let top = region.centerLatitude + region.latitudeDelta / 2
        return LocationMapRegion(centerLatitude: top - delta / 2, centerLongitude: region.centerLongitude,
                                 latitudeDelta: delta, longitudeDelta: region.longitudeDelta)
    }

    private mutating func play(_ region: LocationMapRegion, animated: Bool = true, springs: Bool = false) {
        focus = LocationMapFocus(region: region, token: (focus?.token ?? 0) + 1, animated: animated, springs: springs)
    }

    private static func openingRegion(_ opening: UnifiedMapOpening, me: UnifiedMapPoint?, people: [UnifiedMapPoint],
                                      peopleAreSettled: Bool) -> LocationMapRegion? {
        if let center = opening.center { return around(center) }
        switch opening.kind {
        case .feed, .place, .sharedPlace, .me, .sharing:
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
