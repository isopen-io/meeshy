import XCTest
import MeeshySDK
@testable import Meeshy

/// #24948 — « Partager ma position » a deux faces : « Tous » pour ajouter une personne, « Me voient » pour qui me voit,
/// depuis quand et pour combien de temps. Une tuile choisie se dit par son contour, à la couleur du profil.
@MainActor
final class ShareMySeeingTests: XCTestCase {
    private let now = Date(timeIntervalSince1970: 1_800_000_000)
    private let locale = Locale(identifier: "fr_FR")

    private func person(_ id: String, _ name: String, _ circle: RelationLevel?) -> ShareMyLocationRecipient {
        ShareMyLocationRecipient(userId: id, name: name, circle: circle)
    }

    private func share(_ id: String, _ precision: SharedLocationPrecision = .city, since: TimeInterval? = -600,
                       until: TimeInterval? = 3_000) -> ShareMySeeing.Share {
        ShareMySeeing.Share(userId: id, precision: precision, since: since.map { now.addingTimeInterval($0) },
                            until: until.map { now.addingTimeInterval($0) })
    }

    // MARK: - L'onglet d'ouverture

    func test_opening_aShareRunning_opensOnThoseSeeingMe_otherwiseOnEveryone() {
        XCTAssertEqual(ShareMyLocationTab.opening(isSharing: true), .seeing)
        XCTAssertEqual(ShareMyLocationTab.opening(isSharing: false), .all)
    }

    func test_actionBar_staysUnderEveryoneOnly_andUnderTheSinglePerson() {
        let list = ShareMyLocationSheetLayout.form(listsPeople: true)
        XCTAssertTrue(list.pinsActionBar(on: .all))
        XCTAssertFalse(list.pinsActionBar(on: .seeing))
        XCTAssertTrue(ShareMyLocationSheetLayout.form(listsPeople: false).pinsActionBar(on: .seeing))
        XCTAssertFalse(ShareMyLocationSheetLayout.sharing.pinsActionBar(on: .all))
    }

    // MARK: - Qui me voit

    func test_rows_listMySharesAndMyBloods_eachOnce_closestCircleFirst() {
        let known = [person("u-ami", "Zoé", .friend), person("u-sang", "Awa", .blood), person("u-sang2", "Bo", .blood),
                     person("u-proche", "Léa", .close)]
        let rows = ShareMySeeing.rows(shares: [share("u-ami"), share("U-SANG2", .exact)], known: known, someone: "?",
                                      isGhost: false, now: now)

        XCTAssertEqual(rows.map(\.id), ["u-sang", "u-sang2", "u-ami"])
        XCTAssertEqual(rows.map(\.isShare), [false, true, true])
        XCTAssertEqual(rows[1].precision, .exact)
    }

    func test_rows_inGhost_nobodySeesMe_bloodsIncluded() {
        let rows = ShareMySeeing.rows(shares: [share("u-ami")], known: [person("u-sang", "Awa", .blood)], someone: "?",
                                      isGhost: true, now: now)

        XCTAssertTrue(rows.isEmpty)
    }

    func test_rows_dropAnExpiredShare_andNameAnUnknownPerson() {
        let rows = ShareMySeeing.rows(shares: [share("u-fini", until: -1), share("u-inconnu")], known: [], someone: "Quelqu'un",
                                      isGhost: false, now: now)

        XCTAssertEqual(rows.map(\.id), ["u-inconnu"])
        XCTAssertEqual(rows.first?.person.name, "Quelqu'un")
    }

    func test_shares_readTheRoster_withSinceKeptAcrossARenewal_andNoEndWhenOpenEnded() {
        let first = SharedLocationRoster.empty.adding(userId: "U1", precision: .city, term: .bounded(.oneHour), now: now)
        let renewed = first.adding(userId: "u1", precision: .exact, term: .untilStopped, now: now.addingTimeInterval(900))

        let shares = ShareMySeeing.shares(of: renewed, now: now.addingTimeInterval(901))

        XCTAssertEqual(shares, [ShareMySeeing.Share(userId: "u1", precision: .exact, since: now, until: nil)])
    }

    func test_rosterEntry_since_survivesStorage_andAnOlderStoredListReadsWithoutIt() throws {
        let roster = SharedLocationRoster.empty.adding(userId: "u1", precision: .city, term: .bounded(.oneHour), now: now)
        let restored = try JSONDecoder().decode(SharedLocationRoster.self, from: JSONEncoder().encode(roster))
        XCTAssertEqual(restored.entry(for: "u1")?.since, now)

        let legacy = #"{"entries":{"u1":{"precision":"city","until":900000000}}}"#
        let old = try JSONDecoder().decode(SharedLocationRoster.self, from: Data(legacy.utf8))
        XCTAssertNotNil(old.entry(for: "u1"))
        XCTAssertNil(old.entry(for: "u1")?.since)
    }

    // MARK: - Depuis quand, pour combien de temps

    func test_remainingMinutes_roundUp_andNeverSayZero() {
        XCTAssertEqual(ShareMySeeing.remainingMinutes(until: now.addingTimeInterval(61), now: now), 2)
        XCTAssertEqual(ShareMySeeing.remainingMinutes(until: now.addingTimeInterval(5), now: now), 1)
    }

    func test_detail_saysSinceWhenAndForHowLong_orOnlyWhatIsKnown() {
        let known = person("u1", "Léa", .close)
        let bounded = ShareMySeeingRow(person: known, precision: .city, since: now.addingTimeInterval(-600),
                                       until: now.addingTimeInterval(4_800))
        let fromElsewhere = ShareMySeeingRow(person: known, precision: .city, since: nil, until: now.addingTimeInterval(4_800))
        let open = ShareMySeeingRow(person: known, precision: .city, since: nil, until: nil)
        let blood = ShareMySeeingRow(person: known, precision: nil, since: nil, until: nil)

        XCTAssertEqual(ShareMySeeingCopy.detail(bounded, now: now, locale: locale),
                       ShareMySeeingCopy.since(now.addingTimeInterval(-600), locale: locale) + " · "
                           + LocationMapCopy.remaining(minutes: 80))
        XCTAssertEqual(ShareMySeeingCopy.detail(fromElsewhere, now: now, locale: locale), LocationMapCopy.remaining(minutes: 80))
        XCTAssertEqual(ShareMySeeingCopy.detail(open, now: now, locale: locale), ShareMySeeingCopy.untilStopped)
        XCTAssertEqual(ShareMySeeingCopy.detail(blood, now: now, locale: locale), ShareMySeeingCopy.blood)
    }

    func test_tabTitle_countsThoseSeeingMe_onlyWhenThereAreSome() {
        XCTAssertEqual(ShareMySeeingCopy.title(.seeing, seeing: 0, locale: locale),
                       ShareMySeeingCopy.title(.seeing, seeing: -1, locale: locale))
        XCTAssertNotEqual(ShareMySeeingCopy.title(.seeing, seeing: 3, locale: locale),
                          ShareMySeeingCopy.title(.seeing, seeing: 0, locale: locale))
        XCTAssertNotEqual(ShareMySeeingCopy.title(.all, seeing: 3, locale: locale),
                          ShareMySeeingCopy.title(.seeing, seeing: 3, locale: locale))
    }

    // MARK: - La précision en un signe

    func test_precisionGlyph_shrinksWithTheZone_andOnlyTheExactPointIsFilled() {
        let sizes = [SharedLocationPrecision.city, .neighborhood, .exact].map(LocationPrecisionGlyphLaw.diameter(for:))

        XCTAssertEqual(sizes, sizes.sorted(by: >))
        XCTAssertEqual(Set(sizes).count, 3)
        XCTAssertLessThanOrEqual(sizes[0], LocationPrecisionGlyphLaw.side)
        XCTAssertEqual(SharedLocationPrecision.allCases.filter(LocationPrecisionGlyphLaw.isFilled), [.exact])
    }

    func test_selfCard_showsThePrecisionAsASign_andNoLongerListsWhoSeesMe() throws {
        let card = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/UnifiedMap/UnifiedMapSelfCard.swift"))

        XCTAssertTrue(card.contains("LocationPrecisionGlyph(precision: precision"))
        XCTAssertFalse(card.contains("onViewer"), "« Qui me voit » double l'onglet « Me voient » de la feuille de partage")
        XCTAssertFalse(card.contains("ForEach(model.viewers)"))
    }

    // MARK: - La tuile d'une personne

    func test_tile_isChosenByItsBorder_inThePersonsColour_withNoTickAndNoCircleWord() throws {
        let picker = AppSourceGuard.stripComments(
            try AppSourceGuard.unit("Meeshy/Features/SharedLocation/Map/ShareMyLocationRecipientPicker.swift"))

        XCTAssertGreaterThan(ShareRecipientTileLaw.borderWidth(isChosen: true), ShareRecipientTileLaw.borderWidth(isChosen: false))
        XCTAssertGreaterThan(ShareRecipientTileLaw.borderOpacity(isChosen: true), ShareRecipientTileLaw.borderOpacity(isChosen: false))
        XCTAssertTrue(picker.contains("ShareRecipientDetails.accentHex(of: person)"))
        XCTAssertFalse(picker.contains("MeeshyColors.indigo500"), "une couleur unique est revenue sur les tuiles")
        XCTAssertFalse(picker.contains("\"checkmark.circle.fill\""))
        XCTAssertFalse(picker.contains("CircleLevelNames.title"), "le cercle se lit sur l'avatar, plus après le pseudo")
    }

    func test_avatar_carriesTheCircleBadgeAndThePresence() throws {
        let sheet = AppSourceGuard.stripComments(
            try AppSourceGuard.unit("Meeshy/Features/SharedLocation/Map/ShareMyLocationSheet.swift"))

        XCTAssertTrue(sheet.contains("circleUserId: recipient.userId"))
        XCTAssertTrue(sheet.contains("presenceState: PresenceManager.shared.knownPresenceState(for: recipient.userId)"))
    }
}
