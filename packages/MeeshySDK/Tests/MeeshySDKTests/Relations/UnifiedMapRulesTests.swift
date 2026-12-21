import Foundation
import Testing
@testable import MeeshySDK

/// LA CARTE UNIFIÉE, SES RÈGLES (#21323, planche `docs/product/carte-unifiee-vue-finale.html`) : une seule carte porte
/// la densité des publications par type et les amis localisés. Des règles pures : quelle couche a le focus, dans quel
/// ordre le rail range les personnes, qui vient au balayage, quelle distance se dit, quelles actions le lien ouvre,
/// comment une cellule de densité se teinte.
struct UnifiedMapRulesTests {

    private func person(_ id: String, _ circle: RelationLevel?, meters: Double? = nil) -> NearbyPlacement {
        NearbyPlacement(id: id, circle: circle, distanceMeters: meters)
    }

    // MARK: - Focus selon l'entrée

    @Test("le bouton de Chats ouvre les amis, celui de Feed les publications")
    func entry_choosesTheFocus() {
        #expect(UnifiedMapEntry.chats.focus == .friends)
        #expect(UnifiedMapEntry.feed.focus == .publications)
        #expect(UnifiedMapEntry.person(id: "awa").focus == .friends)
        #expect(UnifiedMapEntry.place.focus == .publications)
    }

    @Test("seule l'entrée par une personne arrive avec quelqu'un de choisi")
    func entry_selectedPerson() {
        #expect(UnifiedMapEntry.person(id: "awa").selectedPersonId == "awa")
        #expect(UnifiedMapEntry.chats.selectedPersonId == nil)
        #expect(UnifiedMapEntry.feed.selectedPersonId == nil)
    }

    @Test("la couche sans focus s'atténue, elle ne disparaît pas ; le rail n'est déplié que côté amis")
    func focus_layersStayVisible() {
        #expect(UnifiedMapFocus.publications.densityOpacity == 1)
        #expect(UnifiedMapFocus.friends.densityOpacity > 0)
        #expect(UnifiedMapFocus.friends.densityOpacity < 1)
        #expect(UnifiedMapFocus.friends.expandsRail)
        #expect(!UnifiedMapFocus.publications.expandsRail)
    }

    @Test("la couche Amis s'atténue quand les publications ont le focus, sans jamais disparaître (#22640)")
    func focus_peopleLayer_dimsOnPublications() {
        #expect(UnifiedMapFocus.friends.peopleOpacity == 1)
        #expect(UnifiedMapFocus.publications.peopleOpacity > 0)
        #expect(UnifiedMapFocus.publications.peopleOpacity < 1)
    }

    @Test("toucher une zone dense ou une publication passe côté publications ; un ami ou le rail, côté amis")
    func touch_choosesTheFocus() {
        #expect(UnifiedMapFocus.friends.after(.denseZone) == .publications)
        #expect(UnifiedMapFocus.friends.after(.publication) == .publications)
        #expect(UnifiedMapFocus.publications.after(.person) == .friends)
        #expect(UnifiedMapFocus.publications.after(.rail) == .friends)
    }

    @Test("toucher la carte à vide ne change pas le focus")
    func touch_emptyMap_keepsTheFocus() {
        #expect(UnifiedMapFocus.publications.after(.emptyMap) == .publications)
        #expect(UnifiedMapFocus.friends.after(.emptyMap) == .friends)
    }

    // MARK: - Boutons flottants

    @Test("le bouton d'affichage tourne : densité, épingles, liste, puis densité")
    func publicationMode_cycles() {
        #expect(UnifiedMapPublicationMode.density.next == .pins)
        #expect(UnifiedMapPublicationMode.pins.next == .list)
        #expect(UnifiedMapPublicationMode.list.next == .density)
    }

    @Test("le bouton de fond tourne : plan, satellite, relief, puis plan")
    func mapStyle_cycles() {
        #expect(UnifiedMapStyle.standard.next == .satellite)
        #expect(UnifiedMapStyle.satellite.next == .relief)
        #expect(UnifiedMapStyle.relief.next == .standard)
    }

    @Test("un fond retenu qu'on ne reconnaît plus revient au plan")
    func mapStyle_restoredFromStorage() {
        #expect(UnifiedMapStyle(stored: "satellite") == .satellite)
        #expect(UnifiedMapStyle(stored: "globe") == .standard)
        #expect(UnifiedMapStyle(stored: nil) == .standard)
    }

    @Test("plus une zone compte de publications, plus sa teinte est vive, sans jamais s'éteindre")
    func density_vividness_growsWithQuantity() {
        #expect(UnifiedMapDensity.vividness(intensity: 0) == 0.2)
        #expect(UnifiedMapDensity.vividness(intensity: 1) == 0.95)
        #expect(UnifiedMapDensity.vividness(intensity: 0.5) > UnifiedMapDensity.vividness(intensity: 0.25))
        #expect(UnifiedMapDensity.vividness(intensity: 7) == 0.95)
    }

    // MARK: - Ordre du rail

    @Test("avec ma position, le rail va du plus près au plus loin, les distances inconnues à la fin")
    func rail_nearestFirst() {
        let order = UnifiedMapRail.order([
            person("tariq", .friend, meters: 8_000),
            person("ines", .close),
            person("awa", .close, meters: 1_200),
            person("mina", .blood, meters: 4_800),
        ], names: [:])
        #expect(order == ["awa", "mina", "tariq", "ines"])
    }

    @Test("sans ma position, le rail se range par cercle (Sang, Proche, Ami) puis par nom")
    func rail_withoutMyPosition_byCircleThenName() {
        let order = UnifiedMapRail.order([
            person("u1", .friend), person("u2", .close), person("u3", .blood), person("u4", .close), person("u5", nil),
        ], names: ["u1": "Tariq", "u2": "Inès", "u3": "Mina", "u4": "awa", "u5": "Zoé"])
        #expect(order == ["u3", "u4", "u2", "u1", "u5"])
    }

    // MARK: - Les personnes autour d'une zone

    private let zone = UnifiedMapPoint(latitude: 48.8700, longitude: 2.3650)

    private func located(_ id: String, _ circle: RelationLevel?, latitude: Double) -> UnifiedMapZonePerson {
        UnifiedMapZonePerson(id: id, circle: circle, point: UnifiedMapPoint(latitude: latitude, longitude: 2.3650))
    }

    @Test("la liste d'une zone range un cercle de la personne la plus proche de la ZONE à la plus éloignée")
    func zonePeople_nearestToTheZoneFirst() {
        let people = [located("ines", .close, latitude: 48.8900), located("awa", .close, latitude: 48.8730),
                      located("mina", .blood, latitude: 48.8701), located("leo", .friend, latitude: 48.8705)]
        #expect(UnifiedMapZonePeople.order(people, around: zone, circle: .close) == ["awa", "ines"])
        #expect(UnifiedMapZonePeople.order(people, around: zone, circle: .blood) == ["mina"])
        #expect(UnifiedMapZonePeople.order(people, around: zone, circle: .friend) == ["leo"])
    }

    @Test("un cercle sans personne localisée rend une liste vide ; un cercle non servi n'entre dans aucun")
    func zonePeople_emptyCircle() {
        let people = [located("awa", .close, latitude: 48.8730), located("zoe", nil, latitude: 48.8701)]
        #expect(UnifiedMapZonePeople.order(people, around: zone, circle: .blood).isEmpty)
        #expect(UnifiedMapZonePeople.order(people, around: zone, circle: .close) == ["awa"])
    }

    // MARK: - Balayage

    @Test("balayer passe à la personne suivante ou précédente dans l'ordre du rail")
    func swipe_movesAlongTheRail() {
        let rail = ["awa", "leo", "mina"]
        #expect(UnifiedMapRail.neighbor(of: "leo", in: rail, direction: .next) == "mina")
        #expect(UnifiedMapRail.neighbor(of: "leo", in: rail, direction: .previous) == "awa")
    }

    @Test("en bout de rail la fiche résiste : pas de boucle")
    func swipe_resistsAtTheEnds() {
        let rail = ["awa", "leo", "mina"]
        #expect(UnifiedMapRail.neighbor(of: "mina", in: rail, direction: .next) == nil)
        #expect(UnifiedMapRail.neighbor(of: "awa", in: rail, direction: .previous) == nil)
    }

    @Test("une personne sortie du rail (partage fini) rend la main à la première ; un rail vide ne rend personne")
    func swipe_fromSomeoneGone() {
        #expect(UnifiedMapRail.neighbor(of: "sofia", in: ["awa", "leo"], direction: .next) == "awa")
        #expect(UnifiedMapRail.neighbor(of: "sofia", in: ["awa", "leo"], direction: .previous) == "awa")
        #expect(UnifiedMapRail.neighbor(of: "awa", in: [], direction: .next) == nil)
    }

    // MARK: - Distance libellée

    private let me = UnifiedMapPoint(latitude: 48.8566, longitude: 2.3522)

    @Test("un partage exact donne la distance et les minutes à pied")
    func distance_exact() {
        let distance = UnifiedMapDistance.resolve(from: me, to: UnifiedMapPoint(latitude: 48.8666, longitude: 2.3522),
                                                  precision: .exact)
        guard case let .exact(meters, walkingMinutes) = distance else {
            Issue.record("attendu .exact, reçu \(distance)")
            return
        }
        #expect(meters > 1_050 && meters < 1_170)
        #expect(walkingMinutes == 14)
    }

    @Test("un partage au quartier ne dit qu'« à environ », au kilomètre, jamais sous la maille")
    func distance_neighborhood_isApproximate() {
        let far = UnifiedMapDistance.resolve(from: me, to: UnifiedMapPoint(latitude: 48.9366, longitude: 2.3522),
                                             precision: .neighborhood)
        #expect(far == .approximate(meters: 9_000))
        let near = UnifiedMapDistance.resolve(from: me, to: UnifiedMapPoint(latitude: 48.8576, longitude: 2.3522),
                                              precision: .neighborhood)
        #expect(near == .approximate(meters: 1_000))
    }

    @Test("un partage à la ville s'arrondit à la dizaine de kilomètres")
    func distance_city_isCoarser() {
        let distance = UnifiedMapDistance.resolve(from: me, to: UnifiedMapPoint(latitude: 49.0566, longitude: 2.3522),
                                                  precision: .city)
        #expect(distance == .approximate(meters: 20_000))
    }

    @Test("sans ma position, aucune distance ne s'invente")
    func distance_withoutMe_isUnknown() {
        let distance = UnifiedMapDistance.resolve(from: nil, to: UnifiedMapPoint(latitude: 48.86, longitude: 2.35),
                                                  precision: .exact)
        #expect(distance == .unknown)
    }

    // MARK: - Actions selon le lien

    @Test("un Ami : appeler, écrire, Bring ; pas de talkie")
    func actions_friend() {
        let actions = UnifiedMapPersonActions.offered(circle: .friend, isOffline: false, bringIsAvailable: true)
        #expect(actions == [.call, .write, .bring])
    }

    @Test("un Proche et un Sang : le talkie s'ajoute")
    func actions_closeAndBlood() {
        #expect(UnifiedMapPersonActions.offered(circle: .close, isOffline: false, bringIsAvailable: true)
            == [.call, .write, .talkie, .bring])
        #expect(UnifiedMapPersonActions.offered(circle: .blood, isOffline: false, bringIsAvailable: true)
            == [.call, .write, .talkie, .bring])
    }

    @Test("un Bring que la passerelle ne sert pas (quota épuisé, réception coupée) est absent")
    func actions_bringNotServed() {
        #expect(UnifiedMapPersonActions.offered(circle: .close, isOffline: false, bringIsAvailable: false)
            == [.call, .write, .talkie])
    }

    @Test("un cercle non servi n'ouvre que ce qui ne dépend pas du cercle")
    func actions_unknownCircle_failClosed() {
        #expect(UnifiedMapPersonActions.offered(circle: nil, isOffline: false, bringIsAvailable: true) == [.call, .write])
    }

    @Test("hors ligne, seul écrire reste : il part en file")
    func actions_offline() {
        #expect(UnifiedMapPersonActions.offered(circle: .blood, isOffline: true, bringIsAvailable: true) == [.write])
    }

    // MARK: - Densité par type

    private func cell(_ counts: [PublicationKind: Int]?, total: Int) -> UnifiedMapDensityCell {
        UnifiedMapDensityCell(latitude: 48.86, longitude: 2.35, counts: counts, total: total)
    }

    @Test("une cellule mêlée se teinte à la part de chaque type")
    func density_mixedCell_sharesByKind() {
        let paint = UnifiedMapDensity.paint(cell([.post: 2, .reel: 6, .story: 2], total: 10),
                                            enabled: Set(PublicationKind.allCases), peak: 10)
        guard case let .typed(shares, intensity) = paint else {
            Issue.record("attendu .typed, reçu \(String(describing: paint))")
            return
        }
        #expect(shares[.reel] == 0.6)
        #expect(shares[.post] == 0.2)
        #expect(shares[.story] == 0.2)
        #expect(intensity == 1)
    }

    @Test("un type éteint sort du mélange et de l'intensité")
    func density_filteredKind() {
        let paint = UnifiedMapDensity.paint(cell([.post: 2, .reel: 6, .story: 2], total: 10), enabled: [.story], peak: 4)
        #expect(paint == .typed(shares: [.story: 1], intensity: 0.5))
    }

    @Test("une cellule qui n'a plus rien d'allumé ne se peint pas")
    func density_nothingLeft_isHidden() {
        #expect(UnifiedMapDensity.paint(cell([.reel: 6], total: 6), enabled: [.story], peak: 4) == nil)
    }

    @Test("sous le seuil, la cellule est neutre : ni type ni compte ; elle se retire dès qu'un filtre est posé")
    func density_belowThreshold_isNeutral() {
        let below = cell(nil, total: 0)
        #expect(UnifiedMapDensity.paint(below, enabled: Set(PublicationKind.allCases), peak: 10) == .neutral)
        #expect(UnifiedMapDensity.paint(below, enabled: [.story, .reel], peak: 10) == nil)
    }

    @Test("le pic se mesure sur les types allumés seulement")
    func density_peak_followsTheFilter() {
        let cells = [cell([.post: 9, .story: 1], total: 10), cell([.story: 4], total: 4), cell(nil, total: 0)]
        #expect(UnifiedMapDensity.peak(cells, enabled: Set(PublicationKind.allCases)) == 10)
        #expect(UnifiedMapDensity.peak(cells, enabled: [.story]) == 4)
    }

    @Test("une zone se nomme par son type dominant ; à égalité elle est mêlée")
    func density_dominantKind() {
        #expect(UnifiedMapDensity.dominant(cell([.post: 2, .reel: 6, .story: 2], total: 10),
                                           enabled: Set(PublicationKind.allCases)) == .reel)
        #expect(UnifiedMapDensity.dominant(cell([.post: 3, .reel: 3], total: 6),
                                           enabled: Set(PublicationKind.allCases)) == nil)
        #expect(UnifiedMapDensity.dominant(cell(nil, total: 0), enabled: Set(PublicationKind.allCases)) == nil)
    }
}
