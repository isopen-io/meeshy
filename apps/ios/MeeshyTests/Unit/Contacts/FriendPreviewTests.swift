import XCTest
import Combine
@testable import Meeshy
import MeeshySDK
import MeeshyUI

/// L'aperçu d'un ami au long press (vue Amis v2, B1–B2, #22468) : l'ordre du menu et ce qui y paraît (une action n'est
/// là que si son geste existe), ce que l'aperçu dit (rien que le servi), l'épingle tirée de la position partagée, et
/// « Renommer » qui a quitté le menu contextuel nu pour celui de l'aperçu.
@MainActor
final class FriendPreviewTests: XCTestCase {

    // MARK: - Fabriques

    private let now = Date(timeIntervalSince1970: 1_800_000_000)
    private let french = Locale(identifier: "fr_FR")
    private let everyGesture = Set(FriendPreviewAction.allCases)

    private func entry(circle: RelationLevel? = .blood, motion: SharedLocationMotion? = nil,
                       updatedAt: Date? = nil) -> SharedLocationEntry {
        SharedLocationEntry(latitude: 48.853, longitude: 2.369, precision: .exact, radiusMeters: 0,
                            updatedAt: updatedAt ?? now.addingTimeInterval(-60),
                            deadline: now.addingTimeInterval(3_600), circle: circle, motion: motion)
    }

    private func friend() -> FriendRequestUser {
        FriendRequestUser(id: "awa", username: "awa", displayName: "Awa Diallo", avatar: "https://cdn/awa.jpg",
                          contactName: "Awa ma sœur")
    }

    private func bloodDistance(expiresIn seconds: TimeInterval) -> BloodDistanceState {
        BloodDistanceState(userId: "awa", distance: BloodDistanceValue(meters: 800, bucket: .meters),
                           measuredAt: now.addingTimeInterval(-30), expiresAt: now.addingTimeInterval(seconds))
    }

    private func groups(_ gestures: Set<FriendPreviewAction>? = nil, sharesPosition: Bool = true,
                        circle: RelationLevel? = .blood, sentMine: Bool = false) -> [[FriendPreviewAction]] {
        FriendPreviewActions.groups(gestures: gestures ?? everyGesture, sharesPosition: sharesPosition, circle: circle,
                                    sentMine: sentMine)
    }

    // MARK: - Le menu (B2)

    func test_menu_everyGestureOfABloodSharingHisPosition_inTheOrderOfTheMockup() {
        XCTAssertEqual(groups(), [
            [.profile, .write, .call, .circle],
            [.directions, .whereAreYou, .battery, .rename],
            [.block]
        ])
    }

    func test_menu_directions_onlyWhenHeSharesHisPosition() {
        XCTAssertEqual(groups(sharesPosition: false)[1], [.whereAreYou, .battery, .rename])
    }

    func test_menu_batteryQuestion_onlyForABlood() {
        XCTAssertEqual(groups(circle: .close)[1], [.directions, .whereAreYou, .rename])
        XCTAssertEqual(groups(circle: .friend)[1], [.directions, .whereAreYou, .rename])
        XCTAssertEqual(groups(circle: nil)[1], [.directions, .rename])
    }

    // MARK: - « Tu es où ? » (#23175)

    func test_menu_whereAreYou_offeredFromFriend_atTheLevelOfLocationTemporary() {
        XCTAssertEqual(RelationFeature.locationTemporary.minimumLevel, .friend)
        XCTAssertTrue(groups(circle: .friend)[1].contains(.whereAreYou))
        XCTAssertFalse(groups(circle: .acquaintance).flatMap { $0 }.contains(.whereAreYou), "sous Ami, rien")
        XCTAssertFalse(groups(circle: nil).flatMap { $0 }.contains(.whereAreYou))
    }

    func test_menu_withdrawMyPosition_onlyWhenItWasSent() {
        XCTAssertFalse(groups().flatMap { $0 }.contains(.withdrawPosition))
        XCTAssertEqual(groups(sentMine: true)[1], [.directions, .whereAreYou, .battery, .withdrawPosition, .rename])
    }

    func test_whereAreYou_isNamedLikeEverywhereElse() {
        XCTAssertEqual(FriendPreviewCopy.title(.whereAreYou), LocationAskWording.action)
        XCTAssertEqual(FriendPreviewCopy.title(.withdrawPosition), LocationKnownWording.withdraw)
    }

    func test_menu_anActionWithoutItsGesture_isAbsent() {
        let gestures = everyGesture.subtracting([.call, .rename, .whereAreYou])
        XCTAssertEqual(groups(gestures), [[.profile, .write, .circle], [.directions, .battery], [.block]])
    }

    func test_menu_anEmptyGroup_isDropped_blockStaysLastAndAlone() {
        let gestures: Set<FriendPreviewAction> = [.profile, .directions, .battery, .rename, .block]
        XCTAssertEqual(groups(gestures, sharesPosition: false, circle: .close), [[.profile], [.rename], [.block]])
        XCTAssertEqual(groups([.block], sharesPosition: false, circle: nil), [[.block]])
        XCTAssertEqual(groups([], sharesPosition: true, circle: .blood), [])
    }

    func test_menu_eachActionHasItsWordsAndItsGlyph() {
        let titles = FriendPreviewAction.allCases.map(FriendPreviewCopy.title)
        XCTAssertFalse(titles.contains(where: \.isEmpty))
        XCTAssertEqual(Set(titles).count, titles.count, "deux actions ne se disent pas pareil")
        let symbols = FriendPreviewAction.allCases.map(FriendPreviewCopy.symbol)
        XCTAssertEqual(Set(symbols).count, symbols.count)
        XCTAssertEqual(FriendPreviewCopy.title(.battery), BatteryAskWording.action)
    }

    func test_blockMessage_namesThePerson() {
        XCTAssertTrue(FriendPreviewCopy.blockMessage(name: "Awa").contains("Awa"))
    }

    // MARK: - Ce que l'aperçu dit (B1)

    func test_facts_nothingServed_saysNothing() {
        let facts = FriendPreviewFacts.make(circle: nil, live: FriendLiveSignals(), pin: nil, place: nil, me: nil,
                                            now: now, locale: french)
        XCTAssertNil(facts.detail)
        XCTAssertFalse(facts.hasChips)
    }

    /// #24049 — le cercle ne s'écrit pas à côté de l'avatar qui le porte : sans position, la ligne n'existe pas.
    func test_facts_withoutPosition_theCircleIsNotWritten() {
        let facts = FriendPreviewFacts.make(circle: .close, live: FriendLiveSignals(), pin: nil, place: nil, me: nil,
                                            now: now, locale: french)
        XCTAssertNil(facts.detail, "la pastille de l'avatar dit « Proche »")
        XCTAssertNil(facts.distance)
        XCTAssertNil(facts.motion)
    }

    func test_facts_withPosition_detailIsPlaceThenFreshness_withoutTheCircle() throws {
        let pin = FriendPreviewPlace.pin(of: friend(), entry: entry())
        let facts = FriendPreviewFacts.make(circle: .blood, live: FriendLiveSignals(), pin: pin, place: "Bastille",
                                            me: nil, now: now, locale: french)
        let detail = try XCTUnwrap(facts.detail)
        XCTAssertTrue(detail.hasPrefix("Bastille · "), "lieu · fraîcheur : \(detail)")
        XCTAssertGreaterThan(detail.count, "Bastille · ".count, "la fraîcheur suit le lieu")
        XCTAssertFalse(detail.contains(CircleLevelNames.title(of: .blood)), detail)
    }

    func test_facts_distanceFromMe_needsHisPositionAndMine() {
        let pin = FriendPreviewPlace.pin(of: friend(), entry: entry())
        let me = UnifiedMapPoint(latitude: 48.86, longitude: 2.35)
        let withMe = FriendPreviewFacts.make(circle: .blood, live: FriendLiveSignals(), pin: pin, place: nil, me: me,
                                             now: now, locale: french)
        XCTAssertNotNil(withMe.distance)
        let withoutMe = FriendPreviewFacts.make(circle: .blood, live: FriendLiveSignals(), pin: pin, place: nil, me: nil,
                                                now: now, locale: french)
        XCTAssertNil(withoutMe.distance)
    }

    func test_facts_withoutPosition_aBloodDistanceStillSaysHowFar_whileItLives() {
        var live = FriendLiveSignals()
        live.distance = bloodDistance(expiresIn: 600)
        let blood = FriendPreviewFacts.make(circle: .blood, live: live, pin: nil, place: nil, me: nil, now: now,
                                            locale: french)
        let value = BloodDistanceValue(meters: 800, bucket: .meters)
        XCTAssertEqual(blood.distance, BloodDistanceWording.figure(value, locale: french))
        XCTAssertNotEqual(blood.distance, BloodDistanceWording.line(value, locale: french),
                          "#24049 : le glyphe de la pastille dit « à », le chiffre s'écrit seul")

        live.distance = bloodDistance(expiresIn: -1)
        XCTAssertNil(FriendPreviewFacts.make(circle: .blood, live: live, pin: nil, place: nil, me: nil, now: now,
                                             locale: french).distance, "passée son échéance, la distance s'efface")

        live.distance = bloodDistance(expiresIn: 600)
        XCTAssertNil(FriendPreviewFacts.make(circle: .close, live: live, pin: nil, place: nil, me: nil, now: now,
                                             locale: french).distance, "un lien redescendu sous Sang ne la montre plus")
    }

    func test_facts_motion_onlyFromAFreshPosition_andNeverStill() {
        let walking = FriendPreviewPlace.pin(of: friend(), entry: entry(motion: .walking))
        XCTAssertEqual(FriendPreviewFacts.make(circle: .blood, live: FriendLiveSignals(), pin: walking, place: nil,
                                               me: nil, now: now, locale: french).motion, .walking)

        let stale = FriendPreviewPlace.pin(of: friend(), entry: entry(motion: .walking, updatedAt: now.addingTimeInterval(-600)))
        XCTAssertNil(FriendPreviewFacts.make(circle: .blood, live: FriendLiveSignals(), pin: stale, place: nil, me: nil,
                                             now: now, locale: french).motion)

        let still = FriendPreviewPlace.pin(of: friend(), entry: entry(motion: .stationary))
        XCTAssertNil(FriendPreviewFacts.make(circle: .blood, live: FriendLiveSignals(), pin: still, place: nil, me: nil,
                                             now: now, locale: french).motion)
    }

    func test_facts_listening_isWhatIsServed() {
        var live = FriendLiveSignals()
        live.listening = AvatarListening(glyph: "♪", text: "Fela Kuti", spoken: "En ce moment : Fela Kuti")
        let facts = FriendPreviewFacts.make(circle: .friend, live: live, pin: nil, place: nil, me: nil, now: now,
                                            locale: french)
        XCTAssertEqual(facts.listening, live.listening)
        XCTAssertTrue(facts.hasChips)
    }

    /// #24049 — la batterie se montre une seule fois : la capsule de l'avatar, jamais une pastille de plus.
    func test_facts_battery_hasNoChip_theAvatarCarriesIt() throws {
        var live = FriendLiveSignals()
        live.battery = BatteryReaderState(userId: "awa", phase: .low, level: 12, charging: false, lowPower: false,
                                          measuredAt: now)
        let facts = FriendPreviewFacts.make(circle: .friend, live: live, pin: nil, place: nil, me: nil, now: now,
                                            locale: french)
        XCTAssertFalse(facts.hasChips, "servie seule, la batterie n'ouvre aucune pastille")

        let preview = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Contacts/FriendPreview.swift"))
        XCTAssertEqual(preview.components(separatedBy: "BatteryGlyph(").count - 1, 1, "la capsule de l'avatar, et elle seule")
        XCTAssertFalse(preview.contains("UnifiedMapPeopleCopy.battery("), "plus de pastille de batterie")
    }

    /// #24049 — « Itinéraire » part dans l'app choisie (`DirectionsLauncher`), plus à pied d'office dans Plans.
    func test_directions_goThroughTheLauncher() throws {
        let preview = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Contacts/FriendPreview.swift"))
        XCTAssertTrue(preview.contains("DirectionsLauncher.shared.start(to: DirectionsDestination(pin: pin))"))
        XCTAssertTrue(preview.contains("DirectionsRequestChooser(request: $directions)"))
        XCTAssertFalse(preview.contains("PersonLocationMapScreen.openDirections"))
    }

    // MARK: - La mini-carte (B1)

    func test_map_withoutMyPosition_framesHisPositionAlone() throws {
        let pin = FriendPreviewPlace.pin(of: friend(), entry: entry())
        let spots = FriendPreviewMapFrame.spots(pin: pin, me: nil)
        XCTAssertEqual(spots.count, 1)
        XCTAssertEqual(spots[0].latitude, pin.latitude)
        XCTAssertEqual(spots[0].longitude, pin.longitude)
        let region = try XCTUnwrap(FriendPreviewMapFrame.region(pin: pin, me: nil))
        XCTAssertEqual(region.centerLatitude, pin.latitude, accuracy: 1e-9)
        XCTAssertEqual(region.centerLongitude, pin.longitude, accuracy: 1e-9)
    }

    /// Ma position connue : la carte nous cadre tous les deux, et le trait entre nous tient dedans.
    func test_map_withMyPosition_framesUsBoth() throws {
        let pin = FriendPreviewPlace.pin(of: friend(), entry: entry())
        let me = try XCTUnwrap(SharedLocationFix(latitude: 48.87, longitude: 2.33))
        let spots = FriendPreviewMapFrame.spots(pin: pin, me: me)
        XCTAssertEqual(spots.count, 2)
        XCTAssertEqual(spots[1].latitude, me.latitude)
        XCTAssertEqual(spots[1].radiusMeters, 0, "ma position n'a pas de flou")
        let region = try XCTUnwrap(FriendPreviewMapFrame.region(pin: pin, me: me))
        for (latitude, longitude) in [(pin.latitude, pin.longitude), (me.latitude, me.longitude)] {
            XCTAssertLessThan(abs(latitude - region.centerLatitude), region.latitudeDelta / 2)
            XCTAssertLessThan(abs(longitude - region.centerLongitude), region.longitudeDelta / 2)
        }
    }

    func test_map_reframesOnlyWhenAPositionMoves() throws {
        let pin = FriendPreviewPlace.pin(of: friend(), entry: entry())
        let me = try XCTUnwrap(SharedLocationFix(latitude: 48.87, longitude: 2.33))
        let moved = try XCTUnwrap(SharedLocationFix(latitude: 48.80, longitude: 2.33))
        XCTAssertEqual(FriendPreviewMapFrame.token(pin: pin, me: me), FriendPreviewMapFrame.token(pin: pin, me: me))
        XCTAssertNotEqual(FriendPreviewMapFrame.token(pin: pin, me: me), FriendPreviewMapFrame.token(pin: pin, me: moved))
        XCTAssertNotEqual(FriendPreviewMapFrame.token(pin: pin, me: nil), FriendPreviewMapFrame.token(pin: pin, me: me))
    }

    /// La mini-carte de l'aperçu est la sienne : son repère, le mien et le trait entre nous — pas la miniature de la
    /// fiche, qui ne pose que lui.
    func test_card_drawsThePreviewMap_onlyWithASharedPosition() throws {
        let source = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Contacts/FriendPreview.swift"))
        XCTAssertTrue(source.contains("FriendPreviewMap(pin: pin, me: me, height: Self.mapHeight)"))
        XCTAssertFalse(source.contains("ProfileWhereMiniature(pin:"))
        XCTAssertTrue(source.contains("LocationMapPinsLayer(viewport: viewport, pins: [pin], selectedId: pin.id, me: me)"))
    }

    // MARK: - Sa position, telle que servie

    func test_pin_isThePositionAsServed_underTheNameISeeHim() {
        let served = entry(circle: .close, motion: .cycling)
        let pin = FriendPreviewPlace.pin(of: friend(), entry: served)
        XCTAssertEqual(pin.id, "awa")
        XCTAssertEqual(pin.name, "Awa ma sœur")
        XCTAssertEqual(pin.avatarURL, "https://cdn/awa.jpg")
        XCTAssertEqual(pin.latitude, served.latitude)
        XCTAssertEqual(pin.longitude, served.longitude)
        XCTAssertEqual(pin.precision, served.precision)
        XCTAssertEqual(pin.circle, .close)
        XCTAssertEqual(pin.motion, .cycling)
        XCTAssertEqual(pin.updatedAt, served.updatedAt)
        XCTAssertEqual(pin.deadline, served.deadline)
    }

    func test_position_followsHisEntryOnly_withoutRepeats() {
        let store = CurrentValueSubject<[String: SharedLocationEntry], Never>([:])
        var seen: [SharedLocationEntry?] = []
        let watch = FriendPreviewPlace.position(of: "awa", in: store.eraseToAnyPublisher())
            .sink { seen.append($0) }
        let first = entry()
        store.send(["awa": first])
        store.send(["awa": first, "léo": entry(circle: .friend)])
        store.send([:])
        watch.cancel()
        XCTAssertEqual(seen, [nil, first, nil])
    }

    // MARK: - La ligne pose l'aperçu

    func test_friendRow_opensThePreviewMenu_andRenameLivesInIt() throws {
        let tab = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Contacts/ContactsListTab.swift"))
        XCTAssertTrue(tab.contains(".modifier(FriendPreviewMenu("), "un appui long sur la ligne ouvre l'aperçu")
        XCTAssertFalse(tab.contains("FriendRenameMenu"), "« Renommer » a quitté le menu contextuel nu")
        XCTAssertTrue(tab.contains("onRename: onRename"), "… pour le menu de l'aperçu, offert si l'hôte le sait faire")
    }
}
