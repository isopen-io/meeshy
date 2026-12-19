import XCTest
import MeeshySDK
import MeeshyUI
@testable import Meeshy

@MainActor
final class ShareRecipientBoardTests: XCTestCase {

    private func person(_ id: String, _ name: String, _ circle: RelationLevel?, username: String? = nil) -> ShareMyLocationRecipient {
        ShareMyLocationRecipient(userId: id, name: name, circle: circle, username: username)
    }

    private var everyone: [ShareMyLocationRecipient] {
        [
            person("u-zoe", "Zoé", .friend, username: "zoe.b"),
            person("u-awa", "Awa", .blood, username: "awa"),
            person("u-eli", "Élise", .close, username: "elise"),
            person("u-bob", "Bob", .friend, username: "bobby"),
            person("u-sam", "Sam", .acquaintance, username: "samuel"),
            person("u-ano", "Quelqu'un", nil),
        ]
    }

    private func board(
        _ recipients: [ShareMyLocationRecipient]? = nil,
        recents: [String] = [],
        requested: MeeshySectionRailItem<ShareRecipientSection> = .all,
        query: String = "",
        found: [ShareMyLocationRecipient] = []
    ) -> ShareRecipientBoard {
        ShareRecipientBoard(recipients: recipients ?? everyone, recents: recents, requested: requested, query: query,
                            found: found)
    }

    // MARK: La plateforme (#25032)

    private func platform(_ id: String, _ name: String, username: String) -> ShareMyLocationRecipient {
        ShareMyLocationRecipient(userId: id, name: name, circle: nil, username: username, reach: .conversation)
    }

    func test_board_searching_listsMyMatchesFirst_thenThePlatform_withoutDuplicates() {
        let sut = board(query: "zo", found: [platform("u-zoe", "Zoé", username: "zoe.b"),
                                             platform("u-zora", "Zora", username: "zora")])

        XCTAssertEqual(sut.people.map(\.userId), ["u-zoe", "u-zora"])
        XCTAssertEqual(sut.people.map(\.reach), [.map, .conversation], "qui est dans mes cercles garde la carte")
    }

    func test_board_notSearching_ignoresWhatThePlatformFound() {
        let sut = board(found: [platform("u-zora", "Zora", username: "zora")])

        XCTAssertFalse(sut.people.contains { $0.userId == "u-zora" })
    }

    func test_board_searching_noLocalMatch_stillListsThePlatform() {
        let sut = board(query: "kofi", found: [platform("u-kofi", "Kofi", username: "kofi")])

        XCTAssertEqual(sut.people.map(\.userId), ["u-kofi"])
    }

    func test_board_allByDefault_listsEveryoneFromTheClosestCircleThenByName() {
        let sut = board()

        XCTAssertEqual(sut.rail.selection, .all)
        XCTAssertEqual(sut.people.map(\.userId), ["u-awa", "u-eli", "u-bob", "u-zoe", "u-sam", "u-ano"])
    }

    func test_board_rail_showsOnlyTheSectionsThatHaveSomeone_inTheirFixedOrder() {
        let sut = board(recents: ["u-bob"])

        XCTAssertEqual(sut.rail.items, [.all, .section(.recents), .section(.blood), .section(.close), .section(.friend),
                                        .section(.acquaintance)])

        let noAcquaintance = board(everyone.filter { $0.circle != .acquaintance })
        XCTAssertEqual(noAcquaintance.rail.items, [.all, .section(.blood), .section(.close), .section(.friend)])
    }

    func test_board_recentsChip_isAbsentWhenNoRecentIsAmongTheRecipients() {
        let sut = board(recents: ["u-gone"])

        XCTAssertFalse(sut.rail.items.contains(.section(.recents)))
    }

    func test_board_recentsSection_keepsTheMostRecentFirst_andSkipsThoseNotOffered() {
        let sut = board(recents: ["u-sam", "u-gone", "u-awa"], requested: .section(.recents))

        XCTAssertEqual(sut.rail.selection, .section(.recents))
        XCTAssertEqual(sut.people.map(\.userId), ["u-sam", "u-awa"])
    }

    func test_board_circleSection_listsThatCircleOnly_byName() {
        let sut = board(requested: .section(.friend))

        XCTAssertEqual(sut.people.map(\.userId), ["u-bob", "u-zoe"])
    }

    func test_board_requestedSectionThatEmptied_fallsBackToAll() {
        let sut = board(everyone.filter { $0.circle != .acquaintance }, requested: .section(.acquaintance))

        XCTAssertEqual(sut.rail.selection, .all)
        XCTAssertEqual(sut.people.count, 5)
    }

    func test_board_fewerThanThreeSections_posesNoRail_andListsEveryone() {
        let two = [person("a", "Awa", .blood), person("b", "Bob", .friend)]

        let sut = board(two, requested: .section(.friend))

        XCTAssertFalse(sut.rail.showsRail)
        XCTAssertEqual(sut.people.map(\.userId), ["a", "b"])
    }

    func test_board_counts_sayHowManyPeopleEachSectionHolds() {
        let sut = board(recents: ["u-bob", "u-awa"])

        XCTAssertEqual(sut.count(of: .recents), 2)
        XCTAssertEqual(sut.count(of: .blood), 1)
        XCTAssertEqual(sut.count(of: .friend), 2)
        XCTAssertEqual(sut.count(of: .acquaintance), 1)
    }

    func test_board_search_matchesTheNameWithoutCaseNorAccent_acrossEverySection() {
        let sut = board(requested: .section(.friend), query: "  eli ")

        XCTAssertTrue(sut.isSearching)
        XCTAssertFalse(sut.rail.showsRail, "le rail sort pendant la recherche")
        XCTAssertEqual(sut.people.map(\.userId), ["u-eli"])
    }

    func test_board_search_matchesTheUsername_withOrWithoutTheAtSign() {
        XCTAssertEqual(board(query: "samu").people.map(\.userId), ["u-sam"])
        XCTAssertEqual(board(query: "@bobb").people.map(\.userId), ["u-bob"])
    }

    func test_board_search_withoutMatch_listsNoOne() {
        XCTAssertTrue(board(query: "xyz").people.isEmpty)
    }

    func test_board_blankQuery_isNotASearch() {
        let sut = board(query: "   ")

        XCTAssertFalse(sut.isSearching)
        XCTAssertTrue(sut.rail.showsRail)
        XCTAssertEqual(sut.people.count, 6)
    }

    func test_board_sameRecipientOfferedTwice_isListedOnce() {
        let sut = board([person("a", "Awa", .blood), person("a", "Awa", .blood), person("b", "Bob", .friend)])

        XCTAssertEqual(sut.people.map(\.userId), ["a", "b"])
    }

    func test_section_level_mapsEachCircleChip_andRecentsHasNone() {
        XCTAssertNil(ShareRecipientSection.recents.level)
        XCTAssertEqual(ShareRecipientSection.blood.level, .blood)
        XCTAssertEqual(ShareRecipientSection.close.level, .close)
        XCTAssertEqual(ShareRecipientSection.friend.level, .friend)
        XCTAssertEqual(ShareRecipientSection.acquaintance.level, .acquaintance)
    }

    func test_recorded_putsTheLatestSendFirst_withoutDuplicate() {
        XCTAssertEqual(ShareRecentRecipients.recorded(["a", "b", "c"], sent: ["c", "d"]), ["c", "d", "a", "b"])
    }

    func test_recorded_isBoundedToEight_droppingTheOldest() {
        let existing = (1...8).map { "old-\($0)" }

        let next = ShareRecentRecipients.recorded(existing, sent: ["new"])

        XCTAssertEqual(next.count, ShareRecentRecipients.limit)
        XCTAssertEqual(ShareRecentRecipients.limit, 8)
        XCTAssertEqual(next.first, "new")
        XCTAssertFalse(next.contains("old-8"))
    }

    func test_recorded_ignoresEmptyIdentifiers_andAnEmptySendChangesNothing() {
        XCTAssertEqual(ShareRecentRecipients.recorded(["a"], sent: ["", "b"]), ["b", "a"])
        XCTAssertEqual(ShareRecentRecipients.recorded(["a"], sent: []), ["a"])
    }

    private func isolatedDefaults() -> UserDefaults {
        let suite = "shareRecentRecipients.tests." + UUID().uuidString
        let defaults = UserDefaults(suiteName: suite)!
        defaults.removePersistentDomain(forName: suite)
        return defaults
    }

    func test_store_record_survivesANewStoreOfTheSameAccount_mostRecentFirst() {
        let defaults = isolatedDefaults()
        let sut = ShareRecentRecipientsStore(userId: "me", defaults: defaults)

        sut.record(["a"])
        sut.record(["b", "c"])

        XCTAssertEqual(ShareRecentRecipientsStore(userId: "me", defaults: defaults).recent(), ["b", "c", "a"])
    }

    func test_store_isKeptPerAccount() {
        let defaults = isolatedDefaults()
        ShareRecentRecipientsStore(userId: "me", defaults: defaults).record(["a"])

        XCTAssertEqual(ShareRecentRecipientsStore(userId: "other", defaults: defaults).recent(), [])
    }

    func test_store_withoutAccount_keepsNothing() {
        let defaults = isolatedDefaults()
        let sut = ShareRecentRecipientsStore(userId: "", defaults: defaults)

        sut.record(["a"])

        XCTAssertEqual(sut.recent(), [])
    }

    func test_candidates_floorIsUnchanged_andCarriesTheUsername() {
        XCTAssertEqual(UnifiedMapShareCandidates.floor, .friend)
        let links = [RelationLink(userId: "awa", effectiveLevel: .friend, grantedByMe: .friend),
                     RelationLink(userId: "sam", effectiveLevel: .acquaintance, grantedByMe: .acquaintance)]
        let directory = ["awa": CirclePerson(id: "awa", name: "Awa", username: "awa.d", avatarURL: nil),
                         "sam": CirclePerson(id: "sam", name: "Sam", username: "sam", avatarURL: nil)]

        let candidates = UnifiedMapShareCandidates.make(recipients: [], links: links, directory: directory)

        XCTAssertEqual(candidates.map(\.userId), ["awa"])
        XCTAssertEqual(candidates.first?.username, "awa.d")
    }

    func test_details_sayTheUsernameThenTheCircle_andOnlyWhatIsKnown() {
        XCTAssertEqual(ShareRecipientDetails.line(username: "awa", circleTitle: "Sang"), "@awa · Sang")
        XCTAssertEqual(ShareRecipientDetails.line(username: nil, circleTitle: "Ami"), "Ami")
        XCTAssertEqual(ShareRecipientDetails.line(username: " ", circleTitle: nil), nil)
        XCTAssertEqual(ShareRecipientDetails.line(username: "@zoe", circleTitle: nil), "@zoe")
    }

    func test_tint_isThePersonsAccent_seededByTheUserId_neverByTheNameAlone() {
        let awa = person("u-awa", "Awa", .blood)

        XCTAssertEqual(ShareRecipientDetails.accentHex(of: awa),
                       DynamicColorGenerator.profileAccentHex(userId: "u-awa", name: "Awa"))
    }

    func test_sheet_noLongerTintsByTheNameAlone_andHostsThePickerForSeveralRecipients() throws {
        let sheet = AppSourceGuard.stripComments(
            try AppSourceGuard.unit("Meeshy/Features/SharedLocation/Map/ShareMyLocationSheet.swift"))
        let picker = AppSourceGuard.stripComments(
            try AppSourceGuard.unit("Meeshy/Features/SharedLocation/Map/ShareMyLocationRecipientPicker.swift"))

        XCTAssertFalse(sheet.contains("colorForName("))
        XCTAssertFalse(picker.contains("colorForName("))
        XCTAssertTrue(sheet.contains("ShareMyLocationRecipientPicker("))
        XCTAssertTrue(picker.contains("LazyVGrid"))
        XCTAssertTrue(picker.contains("input: .search"))
        XCTAssertTrue(picker.contains("MeeshyChipRow("))
        XCTAssertTrue(picker.contains("ShareMyLocationRecipientTile("))
    }

    /// #24877 — deux colonnes, comme nos conversations en commun du profil ; chaque tuile choisit, envoie dans notre
    /// conversation privée et ouvre le profil.
    func test_picker_listsPeopleInTwoColumns_withChooseSendAndProfileGestures() throws {
        let picker = AppSourceGuard.stripComments(
            try AppSourceGuard.unit("Meeshy/Features/SharedLocation/Map/ShareMyLocationRecipientPicker.swift"))

        XCTAssertTrue(picker.contains("static let columns = 2"))
        XCTAssertFalse(picker.contains("LazyVStack"), "une seule colonne ne parcourt pas plus vite")
        XCTAssertTrue(picker.contains("\"paperplane\""))
        XCTAssertTrue(picker.contains("\"chevron.forward\""), "le chevron se retourne en arabe (#24990)")
        XCTAssertTrue(picker.contains("LiveLocationDirectSend.run("))
        XCTAssertTrue(picker.contains(".profileCover(item:"))
    }

    func test_tileWords_nameThePerson_andDifferPerGesture() {
        let words = [ShareMyLocationRecipientTileCopy.choose("Léa"), ShareMyLocationRecipientTileCopy.send("Léa"),
                     ShareMyLocationRecipientTileCopy.openProfile("Léa")]
        XCTAssertEqual(Set(words).count, 3)
        XCTAssertTrue(words.allSatisfy { $0.contains("Léa") })
    }

    private static let languages = ["ar", "de", "en", "es", "fr", "it", "pt-BR"]

    func test_newWords_areTranslatedInEveryLanguage() throws {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Meeshy/Localizable.xcstrings")
        let catalog = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
        let strings = try XCTUnwrap(catalog["strings"] as? [String: Any])
        let keys = ["locationMap.share.search", "locationMap.share.search.prompt", "locationMap.share.search.none",
                    "locationMap.share.rail.label", "locationMap.share.section.recents", "locationMap.share.section.blood",
                    "locationMap.share.section.close", "locationMap.share.section.friend",
                    "locationMap.share.section.acquaintance", "locationMap.share.row.chosen",
                    "locationMap.share.precision.question", "locationMap.share.notify.question",
                    "locationMap.share.battery.question", "sharedLocation.share.tile.choose",
                    "sharedLocation.share.tile.send", "sharedLocation.share.tile.profile",
                    "sharedLocation.share.tile.sendMessage", "location.live.card.notPosted"]
        for key in keys {
            let entry = try XCTUnwrap(strings[key] as? [String: Any], key)
            let localizations = try XCTUnwrap(entry["localizations"] as? [String: Any], key)
            for language in Self.languages {
                let unit = (localizations[language] as? [String: Any])?["stringUnit"] as? [String: Any]
                XCTAssertFalse((unit?["value"] as? String ?? "").isEmpty, "\(key) [\(language)]")
            }
        }
        XCTAssertFalse(ShareMyLocationCopy.sectionTitle(.recents).isEmpty)
    }
}
