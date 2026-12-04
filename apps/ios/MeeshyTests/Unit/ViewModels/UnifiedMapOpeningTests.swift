import XCTest
import MeeshySDK
@testable import Meeshy

/// Les entrées de la carte unifiée (#21326) : chaque bouton ouvre la même carte, sur le bon focus, la bonne personne et
/// le bon centre ; la porte décide par CAS ce qui garde l'ancien écran.
@MainActor
final class UnifiedMapOpeningTests: XCTestCase {

    private let lina = "0000000000000000000000b1"

    private func makeDefaults() -> UserDefaults {
        UserDefaults(suiteName: "unified-map-door-\(UUID().uuidString)") ?? .standard
    }

    // MARK: - L'ouverture

    func test_place_withCoordinate_focusesPublicationsOnCenter() {
        let opening = UnifiedMapOpening.place(RouteCoordinate(latitude: 48.85, longitude: 2.35))

        XCTAssertEqual(opening.entry, .place)
        XCTAssertEqual(opening.entry.focus, .publications)
        XCTAssertEqual(opening.center, UnifiedMapPoint(latitude: 48.85, longitude: 2.35))
        XCTAssertNil(opening.personId)
    }

    func test_place_withoutCoordinate_equalsFeed() {
        XCTAssertEqual(UnifiedMapOpening.place(nil), .feed)
        XCTAssertEqual(UnifiedMapOpening.feed.entry, .feed)
        XCTAssertNil(UnifiedMapOpening.feed.center)
    }

    func test_person_selectsPersonAndFriendsFocus() {
        let opening = UnifiedMapOpening.person(userId: lina, displayName: "Lina")

        XCTAssertEqual(opening.entry, .person(id: lina))
        XCTAssertEqual(opening.entry.focus, .friends)
        XCTAssertEqual(opening.personId, lina)
        XCTAssertEqual(opening.displayName, "Lina")
    }

    func test_people_noSelection_friendsFocus() {
        XCTAssertEqual(UnifiedMapOpening.people.entry, .chats)
        XCTAssertEqual(UnifiedMapOpening.people.entry.focus, .friends)
        XCTAssertNil(UnifiedMapOpening.people.personId)
    }

    func test_chats_isTheMapOfMyPeople() {
        XCTAssertEqual(UnifiedMapOpening.chats, .people)
    }

    func test_me_friendsFocus_centersOnMe_distinctFromPeople() {
        XCTAssertEqual(UnifiedMapOpening.me.entry.focus, .friends)
        XCTAssertEqual(UnifiedMapOpening.me.kind, .me)
        XCTAssertNotEqual(UnifiedMapOpening.me, .people)
    }

    func test_id_distinguishesTwoPeople() {
        XCTAssertNotEqual(UnifiedMapOpening.person(userId: "a", displayName: "A").id,
                          UnifiedMapOpening.person(userId: "b", displayName: "B").id)
    }

    // MARK: - La porte

    func test_destination_unified_returnsUnifiedWithOpening() {
        XCTAssertEqual(UnifiedMapDoor.destination(.feed, context: UnifiedMapDoorContext()), .unified(.feed))
    }

    func test_destination_switchedOff_returnsLegacy() {
        XCTAssertEqual(UnifiedMapDoor.destination(.people, context: UnifiedMapDoorContext(isUnified: false)), .legacy)
    }

    func test_destination_personWithProfileColumn_keepsLegacySplit() {
        let opening = UnifiedMapOpening.person(userId: lina, displayName: "Lina")

        XCTAssertEqual(UnifiedMapDoor.destination(opening, context: UnifiedMapDoorContext(keepsProfileColumn: true)), .legacy)
        XCTAssertEqual(UnifiedMapDoor.destination(.feed, context: UnifiedMapDoorContext(keepsProfileColumn: true)),
                       .unified(.feed), "la colonne de fiche ne concerne que la carte d'une personne")
    }

    func test_isUnified_untouchedDefaults_isOn() {
        XCTAssertTrue(UnifiedMapDoor.isUnified(makeDefaults()))
    }

    func test_isUnified_legacyFlagSet_isOff() {
        let defaults = makeDefaults()
        defaults.set(true, forKey: UnifiedMapDoor.legacyKey)

        XCTAssertFalse(UnifiedMapDoor.isUnified(defaults))
    }

    // MARK: - L'outil du staff reste atteignable

    func test_staffTool_privilegedRole_isOffered() {
        XCTAssertTrue(UnifiedMapStaffTool.isOffered(role: "ADMIN"))
    }

    func test_staffTool_ordinaryUserOrUnknown_isAbsent() {
        XCTAssertFalse(UnifiedMapStaffTool.isOffered(role: "USER"))
        XCTAssertFalse(UnifiedMapStaffTool.isOffered(role: nil))
    }

    // MARK: - Écrire et appeler quittent la carte présentée

    func test_leaving_presentedMap_dismissesBeforeActing() {
        var order: [String] = []
        let action = UnifiedMapLeaving.wrap({ order.append("act") }, isPresented: true, leave: { order.append("leave") })

        action?()

        XCTAssertEqual(order, ["leave", "act"])
    }

    func test_leaving_pushedMap_actsWithoutLeaving() {
        var order: [String] = []
        let action = UnifiedMapLeaving.wrap({ order.append("act") }, isPresented: false, leave: { order.append("leave") })

        action?()

        XCTAssertEqual(order, ["act"])
    }

    func test_leaving_noAction_staysAbsent() {
        XCTAssertNil(UnifiedMapLeaving.wrap(nil, isPresented: true, leave: {}))
    }
}
