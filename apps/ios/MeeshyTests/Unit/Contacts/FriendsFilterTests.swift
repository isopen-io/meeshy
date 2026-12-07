import XCTest
@testable import Meeshy
import MeeshySDK

/// Les filtres de la section Amis et la recherche (vue Amis v3, M1–M2, #22739) : les puces non vides et leur compte,
/// le filtre retombé sur « Tous » quand sa puce disparaît, le filtre combiné au tri, la recherche sur le nom, le
/// @pseudo et le nom personnel. Chaque règle se vérifie sans vue.
@MainActor
final class FriendsFilterTests: XCTestCase {

    private struct Friend: Equatable {
        let id: String
        var name: String = ""
        var circle: RelationLevel?
        var online = false
    }

    private let friends = [
        Friend(id: "blood", name: "Zoé", circle: .blood, online: true),
        Friend(id: "friend-1", name: "Bob", circle: .friend),
        Friend(id: "friend-2", name: "Alice", circle: .friend, online: true),
        Friend(id: "acq", name: "Carl", circle: .acquaintance),
        Friend(id: "none", name: "Dora"),
    ]

    private func chips(_ friends: [Friend]) -> [FriendsFilterChip] {
        FriendsFilters.chips(friends, circle: { $0.circle }, online: { $0.online })
    }

    private func kept(_ filter: FriendsFilter) -> [String] {
        FriendsFilters.apply(filter, to: friends, circle: { $0.circle }, online: { $0.online }).map(\.id)
    }

    // MARK: - Les puces (M1)

    func test_chips_allThenFilledCirclesClosestFirst_thenOnline_withCounts() {
        XCTAssertEqual(chips(friends), [
            FriendsFilterChip(filter: .all, count: nil),
            FriendsFilterChip(filter: .circle(.blood), count: 1),
            FriendsFilterChip(filter: .circle(.friend), count: 2),
            FriendsFilterChip(filter: .circle(.acquaintance), count: 1),
            FriendsFilterChip(filter: .online, count: 2),
        ])
    }

    func test_chips_anEmptyChipDoesNotShow() {
        let filters = chips(friends).map(\.filter)
        XCTAssertFalse(filters.contains(.circle(.close)), "aucun Proche : pas de puce")
        let offline = chips([Friend(id: "a", circle: .close)])
        XCTAssertEqual(offline.map(\.filter), [.all, .circle(.close)], "personne en ligne : pas de puce « En ligne »")
    }

    func test_chips_noRowWhenNothingNarrows() {
        XCTAssertEqual(chips([]), [])
        XCTAssertEqual(chips([Friend(id: "a"), Friend(id: "b")]), [], "ni cercle servi ni ami en ligne : « Tous » seul ne se pose pas")
    }

    func test_chips_aLevelOutsideFriendCirclesIsNotCounted() {
        XCTAssertEqual(chips([Friend(id: "a", circle: .community)]), [])
    }

    func test_filterKeys_areStable() {
        XCTAssertEqual(FriendsFilter.all.key, "all")
        XCTAssertEqual(FriendsFilter.circle(.blood).key, "blood")
        XCTAssertEqual(FriendsFilter.circle(.acquaintance).key, "acquaintance")
        XCTAssertEqual(FriendsFilter.online.key, "online")
    }

    // MARK: - Le filtre en vigueur

    func test_resolve_fallsBackToAll_whenTheChipIsGone() {
        let shown = chips(friends)
        XCTAssertEqual(FriendsFilters.resolve(.online, among: shown), .online)
        XCTAssertEqual(FriendsFilters.resolve(.circle(.close), among: shown), .all)
        XCTAssertEqual(FriendsFilters.resolve(.online, among: []), .all)
    }

    func test_apply_keepsTheOrderGiven() {
        XCTAssertEqual(kept(.all), ["blood", "friend-1", "friend-2", "acq", "none"])
        XCTAssertEqual(kept(.circle(.friend)), ["friend-1", "friend-2"])
        XCTAssertEqual(kept(.online), ["blood", "friend-2"])
        XCTAssertEqual(kept(.circle(.close)), [])
    }

    func test_filterAndOrderCombine_theFilterKeeps_theOrderRanges() {
        let retained = FriendsFilters.apply(.circle(.friend), to: friends, circle: { $0.circle }, online: { $0.online })
        let ordered = FriendsOrder.ordered(retained, by: .standard, locale: Locale(identifier: "fr_FR")) {
            FriendsOrderFacts(name: $0.name, circle: $0.circle, online: $0.online)
        }
        XCTAssertEqual(ordered.map(\.id), ["friend-2", "friend-1"], "Alice avant Bob, parmi les Amis seuls")
    }

    func test_showsRow_onlyWhenFriendsAloneOnScreen_outsideSearch() {
        XCTAssertTrue(FriendsFilters.showsRow(visible: [.friends], isSearching: false))
        XCTAssertFalse(FriendsFilters.showsRow(visible: [.friends], isSearching: true))
        XCTAssertFalse(FriendsFilters.showsRow(visible: [.toAnswer, .friends], isSearching: false))
        XCTAssertFalse(FriendsFilters.showsRow(visible: [.suggestions], isSearching: false))
    }

    // MARK: - La recherche (M2)

    private let french = Locale(identifier: "fr_FR")

    private func matches(_ query: String, name: String = "Élodie Martin", username: String? = "elo_m", contactName: String? = "Maman") -> Bool {
        PeopleSearch.matches(query: query, name: name, username: username, contactName: contactName, locale: french)
    }

    func test_search_answersOnName_username_andContactName() {
        XCTAssertTrue(matches("martin"), "le nom")
        XCTAssertTrue(matches("elo_"), "le pseudo")
        XCTAssertTrue(matches("@elo"), "le pseudo, avec son arobase")
        XCTAssertTrue(matches("mam"), "le nom personnel")
        XCTAssertFalse(matches("zoé"))
    }

    func test_search_foldsAccentsAndCase() {
        XCTAssertTrue(matches("elodie"))
        XCTAssertTrue(matches("ÉLODIE"))
        XCTAssertTrue(matches("  Élo  "))
    }

    func test_search_underTwoCharacters_isNotASearch() {
        XCTAssertNil(PeopleSearch.needle("é", locale: french))
        XCTAssertNil(PeopleSearch.needle(" @a ", locale: french))
        XCTAssertTrue(matches("z"), "sous deux caractères, tout le monde reste")
        XCTAssertEqual(PeopleSearch.needle("@Élo", locale: french), "elo")
    }

    func test_search_readsAFriend() {
        let friend = FriendRequestUser(id: "u1", username: "elo_m", displayName: "Élodie Martin", contactName: "Maman")
        XCTAssertTrue(PeopleSearch.matches(friend, query: "maman", locale: french))
        XCTAssertTrue(PeopleSearch.matches(friend, query: "@elo_m", locale: french))
        XCTAssertFalse(PeopleSearch.matches(friend, query: "papa", locale: french))
        let bare = FriendRequestUser(id: "u2", username: "zed")
        XCTAssertTrue(PeopleSearch.matches(bare, query: "ze", locale: french))
    }
}
