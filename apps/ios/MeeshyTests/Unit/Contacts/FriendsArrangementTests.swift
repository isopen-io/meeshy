import XCTest
@testable import Meeshy
import MeeshySDK

/// La section Amis rangée (vue Amis v3, L1–L5, M1–M2, #22739) : le tri en vigueur et le menu « Classer », les puces de
/// filtre quand la section est seule, le filtre combiné au tri, les en-têtes par tri, l'index sous l'alphabet seul,
/// l'ordre de la recherche gardé — et la recherche sur le nom, le @pseudo et le nom personnel dans toutes les sections.
@MainActor
final class FriendsArrangementTests: XCTestCase {

    private func friend(_ id: String, _ name: String, contactName: String? = nil) -> FriendRequestUser {
        FriendRequestUser(id: id, username: id, displayName: name, contactName: contactName)
    }

    /// L'ordre SERVI : ni alphabétique, ni par cercle.
    private var friends: [FriendRequestUser] {
        [friend("carl", "Carl"), friend("zoe", "Zoé"), friend("bob", "Bob"), friend("dora", "Dora"), friend("alice", "Alice")]
    }

    private let known: [String: FriendsOrderFacts] = [
        "zoe": FriendsOrderFacts(name: "Zoé", streakDays: 12, circle: .blood, online: true),
        "bob": FriendsOrderFacts(name: "Bob", streakDays: 3, circle: .friend),
        "alice": FriendsOrderFacts(name: "Alice", circle: .friend, online: true),
        "carl": FriendsOrderFacts(name: "Carl", circle: .acquaintance),
        "dora": FriendsOrderFacts(name: "Dora"),
    ]

    private func arrange(
        _ people: [FriendRequestUser]? = nil,
        stored: FriendsOrderChoice? = nil,
        filter: FriendsFilter = .all,
        visible: [FriendsSection] = [.friends],
        filters: Bool = true,
        isSearching: Bool = false
    ) -> FriendsArrangement {
        let table = known
        return FriendsArrangement.make(
            friends: people ?? friends, stored: stored, requestedFilter: filter,
            alone: FriendsFilters.showsRow(visible: visible, isSearching: isSearching), filters: filters,
            isSearching: isSearching, locale: Locale(identifier: "fr"),
            facts: { table[$0.id] ?? FriendsOrderFacts(name: $0.shownName) }
        )
    }

    private func by(_ key: FriendsOrderKey, reversed: Bool = false) -> FriendsOrderChoice {
        FriendsOrderChoice(key: key, reversed: reversed)
    }

    // MARK: - Le tri en vigueur et le menu (L1, L3, L4)

    func test_default_isTheAlphabet_underItsLetters() {
        let arranged = arrange()
        XCTAssertEqual(arranged.choice, .standard)
        XCTAssertEqual(arranged.friends.map(\.id), ["alice", "bob", "carl", "dora", "zoe"])
        XCTAssertEqual(arranged.letterGroups?.map(\.letter), ["A", "B", "C", "D", "Z"])
        XCTAssertNil(arranged.circleGroups)
    }

    func test_menu_offersOnlyTheOrdersServedForSomeone() {
        XCTAssertEqual(arrange().available, [.alphabet, .streak, .circle, .activity],
                       "ni Niveau, ni Rang, ni Ancienneté : leur donnée n'est servie pour aucun ami")
    }

    func test_storedOrder_thatIsNoLongerOnTheMenu_fallsBackToTheAlphabet() {
        XCTAssertEqual(arrange(stored: by(.level, reversed: true)).choice, .standard)
        XCTAssertEqual(arrange(stored: by(.streak, reversed: true)).choice, by(.streak, reversed: true))
    }

    func test_choosing_anotherOrderStartsInItsNaturalDirection_theSameKeepsItsDirection() {
        let arranged = arrange(stored: by(.streak, reversed: true))
        XCTAssertEqual(arranged.choosing(.circle), by(.circle))
        XCTAssertEqual(arranged.choosing(.streak), by(.streak, reversed: true))
        XCTAssertEqual(arranged.reversing(false), by(.streak))
        XCTAssertEqual(arrange().reversing(true), by(.alphabet, reversed: true))
    }

    func test_orderChip_showsFromTwoFriends_outsideSearch() {
        XCTAssertFalse(FriendsArrangement.showsOrder(friends: 1, isSearching: false), "rien à ranger")
        XCTAssertTrue(FriendsArrangement.showsOrder(friends: 2, isSearching: false))
        XCTAssertFalse(FriendsArrangement.showsOrder(friends: 20, isSearching: true))
    }

    // MARK: - Les en-têtes et l'index (L5)

    func test_streak_isAFlatList_noHeader_noIndex() {
        let arranged = arrange(stored: by(.streak))
        XCTAssertEqual(arranged.friends.map(\.id), ["zoe", "bob", "alice", "carl", "dora"])
        XCTAssertNil(arranged.groups)
        XCTAssertNil(arranged.letterGroups)
        XCTAssertNil(arranged.circleGroups)
        XCTAssertFalse(arranged.showsIndex(isSearching: false))
    }

    func test_circle_headsEachLevelClosestFirst_thoseWithoutCircleFollowUnheaded() throws {
        let arranged = arrange(stored: by(.circle))
        let groups = try XCTUnwrap(arranged.circleGroups)
        XCTAssertEqual(groups.map(\.header), [.circle(.blood), .circle(.friend), .circle(.acquaintance), nil])
        XCTAssertEqual(groups.map { $0.items.map(\.id) }, [["zoe"], ["alice", "bob"], ["carl"], ["dora"]])
        XCTAssertNil(arranged.letterGroups, "pas de lettre sous le cercle")
        XCTAssertFalse(arranged.showsIndex(isSearching: false))
    }

    func test_index_onlyUnderTheAlphabet_onAListLongEnoughToScroll() {
        let many = (0..<AlphabetIndex.minimumEntries).map { friend("f\($0)", "Ami \($0)") }
        XCTAssertTrue(arrange(many).showsIndex(isSearching: false))
        XCTAssertFalse(arrange(many, isSearching: true).showsIndex(isSearching: true))
        XCTAssertFalse(arrange().showsIndex(isSearching: false), "cinq amis ne défilent pas")
        let both = many + friends
        XCTAssertTrue(arrange(both).showsIndex(isSearching: false))
        XCTAssertFalse(arrange(both, stored: by(.activity)).showsIndex(isSearching: false), "l'index n'existe que sous l'alphabet")
    }

    // MARK: - Les filtres (M1)

    func test_filters_showOnlyWhenFriendsAreAloneOnScreen_theOrderStillRanges() {
        let alone = arrange(stored: by(.streak))
        XCTAssertEqual(alone.chips.map(\.filter), [.all, .circle(.blood), .circle(.friend), .circle(.acquaintance), .online])
        XCTAssertEqual(alone.chips.map(\.count), [nil, 1, 2, 1, 2])

        let among = arrange(stored: by(.circle), filter: .online, visible: FriendsSection.allCases)
        XCTAssertEqual(among.chips, [], "avec les autres sections à l'écran, pas de seconde rangée")
        XCTAssertEqual(among.filter, .all, "… et pas de filtre")
        XCTAssertNil(among.groups, "… ni d'en-tête")
        XCTAssertEqual(among.friends.map(\.id), ["zoe", "alice", "bob", "carl", "dora"], "le tri, lui, range partout")
    }

    func test_filterAndOrder_combine() {
        let arranged = arrange(stored: by(.streak), filter: .circle(.friend))
        XCTAssertEqual(arranged.filter, .circle(.friend))
        XCTAssertEqual(arranged.friends.map(\.id), ["bob", "alice"])

        let online = arrange(filter: .online)
        XCTAssertEqual(online.friends.map(\.id), ["alice", "zoe"])
        XCTAssertEqual(online.letterGroups?.map(\.letter), ["A", "Z"])
        XCTAssertEqual(online.chips.count, 5, "les puces comptent tous les amis, pas ceux que le filtre retient")
    }

    func test_filter_fallsBackToAll_whenItsChipIsGone() {
        let arranged = arrange(filter: .circle(.close))
        XCTAssertEqual(arranged.filter, .all)
        XCTAssertEqual(arranged.friends.count, 5)
    }

    func test_noFilterRow_whenNothingNarrows() {
        let plain = [friend("x", "Xavier"), friend("y", "Yann")]
        XCTAssertEqual(arrange(plain).chips, [])
    }

    /// « Mes amis » porte « Classer » sans la rangée de filtres : le tri range, le cercle garde ses en-têtes.
    func test_aScreenWithoutFilters_stillRangesAndHeadsItsCircles() throws {
        let arranged = arrange(stored: by(.circle), filter: .online, filters: false)
        XCTAssertEqual(arranged.chips, [])
        XCTAssertEqual(arranged.filter, .all)
        XCTAssertEqual(arranged.friends.map(\.id), ["zoe", "alice", "bob", "carl", "dora"])
        XCTAssertEqual(try XCTUnwrap(arranged.circleGroups).map(\.header), [.circle(.blood), .circle(.friend), .circle(.acquaintance), nil])
    }

    // MARK: - Pendant une recherche (L5)

    func test_searching_keepsTheServedOrder_noFilter_noHeader() {
        let arranged = arrange(stored: by(.streak), filter: .online, isSearching: true)
        XCTAssertEqual(arranged.friends.map(\.id), friends.map(\.id), "l'ordre de la recherche reste")
        XCTAssertEqual(arranged.chips, [])
        XCTAssertEqual(arranged.filter, .all)
        XCTAssertNil(arranged.groups)
        XCTAssertFalse(arranged.showsIndex(isSearching: true))
    }

    // MARK: - La recherche dans toutes les sections (M2)

    private func request(_ id: String, from sender: FriendRequestUser? = nil, to receiver: FriendRequestUser? = nil) -> FriendRequest {
        FriendRequest(
            id: id, senderId: sender?.id ?? "me", receiverId: receiver?.id ?? "me", status: "pending",
            sender: sender, receiver: receiver, createdAt: Date(timeIntervalSince1970: 0), targetLevel: nil
        )
    }

    private var sections: FriendsSections {
        FriendsSections(
            toAnswer: [request("q1", from: friend("awa", "Awa Diop")), request("q2", from: friend("leo", "Léo"))],
            friends: [friend("marie", "Marie"), friend("u77", "Jean", contactName: "Maman")],
            pending: [request("q3", to: friend("malik", "Malik")), request("q4", to: friend("nina", "Nina"))],
            suggestions: [
                FriendSuggestion(id: "s1", username: "mado", displayName: "Madeleine", reasons: [.inYourContacts]),
                FriendSuggestion(id: "s2", username: "tom", displayName: "Tom", reasons: [.inYourContacts]),
            ]
        )
    }

    func test_search_reducesEverySection_onName_username_andTheNameIGive() {
        let found = sections.matching("ma")
        XCTAssertEqual(found.toAnswer.map(\.id), [])
        XCTAssertEqual(found.friends.map(\.id), ["marie", "u77"], "« Maman » : le nom que je lui donne")
        XCTAssertEqual(found.pending.map(\.id), ["q3"])
        XCTAssertEqual(found.suggestions.map(\.id), ["s1"])

        XCTAssertEqual(sections.matching("@leo").toAnswer.map(\.id), ["q2"], "le @pseudo")
        XCTAssertEqual(sections.matching("LEO").toAnswer.map(\.id), ["q2"], "accents et casse repliés")
        XCTAssertEqual(sections.matching("diop").toAnswer.map(\.id), ["q1"])
    }

    func test_search_underTwoCharacters_answersNothing() {
        XCTAssertTrue(sections.matching("m").isEmpty)
        XCTAssertTrue(sections.matching("  ").isEmpty)
    }

    func test_personIds_nameEveryoneTheSectionsShow() {
        XCTAssertEqual(sections.personIds, ["awa", "leo", "marie", "u77", "malik", "nina", "s1", "s2"])
        XCTAssertEqual(sections.matching("ma").personIds, ["marie", "u77", "malik", "s1"], "la recherche de comptes ne les redit pas")
    }

    func test_myFriends_search_readsNameUsernameAndTheNameIGive() {
        let mine = [friend("marie", "Marie"), friend("u77", "Jean", contactName: "Maman"), friend("zoe", "Zoé")]
        XCTAssertEqual(MyFriendsSections.matching(mine, query: "mam").map(\.id), ["u77"])
        XCTAssertEqual(MyFriendsSections.matching(mine, query: "@u7").map(\.id), ["u77"])
        XCTAssertEqual(MyFriendsSections.matching(mine, query: "zoe").map(\.id), ["zoe"])
        XCTAssertEqual(MyFriendsSections.matching(mine, query: "z").map(\.id), mine.map(\.id), "sous deux caractères, pas de recherche")
    }

    // MARK: - Les mots (R)

    func test_orderWords_everyOrderHasANameAndAGlyph_voiceOverSaysTheCurrentOne() {
        for key in FriendsOrderKey.allCases {
            XCTAssertFalse(FriendsOrderCopy.title(key).isEmpty, key.rawValue)
            XCTAssertFalse(FriendsOrderCopy.symbol(key).isEmpty, key.rawValue)
            XCTAssertTrue(FriendsOrderCopy.spoken(key).contains(FriendsOrderCopy.title(key)), key.rawValue)
        }
        XCTAssertEqual(Set(FriendsOrderKey.allCases.map { FriendsOrderCopy.title($0) }).count, FriendsOrderKey.allCases.count)
    }

    func test_filterWords_everyChipHasAName() {
        let filters: [FriendsFilter] = [.all, .online] + FriendsOrder.circles.map { FriendsFilter.circle($0) }
        for filter in filters {
            XCTAssertFalse(FriendsFilterCopy.title(filter).isEmpty, filter.key)
        }
        XCTAssertEqual(Set(filters.map { FriendsFilterCopy.title($0) }).count, filters.count)
    }

    private func catalog() throws -> [String: Any] {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Meeshy/Localizable.xcstrings")
        let json = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
        return try XCTUnwrap(json["strings"] as? [String: Any])
    }

    func test_catalog_orderAndFilterWordsAreTranslatedInTheSevenLanguages() throws {
        let strings = try catalog()
        let keys = FriendsOrderKey.allCases.map { "friends.order.\($0.rawValue)" }
            + ["friends.order.action", "friends.order.spoken", "friends.order.reverse", "friends.filter.label",
               "friends.filter.all", "friends.filter.blood", "friends.filter.close", "friends.filter.friend",
               "friends.filter.acquaintance", "friends.filter.online"]
        for key in keys {
            let entry = try XCTUnwrap(strings[key] as? [String: Any], key)
            let localizations = try XCTUnwrap(entry["localizations"] as? [String: Any], key)
            for language in ["ar", "de", "en", "es", "fr", "it", "pt-BR"] {
                let unit = try XCTUnwrap((localizations[language] as? [String: Any])?["stringUnit"] as? [String: Any], "\(key) \(language)")
                XCTAssertFalse((unit["value"] as? String ?? "").isEmpty, "\(key) \(language)")
            }
        }
    }

    // MARK: - La vue pose ce que la règle rend

    private func code(_ file: String) throws -> String {
        AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Contacts/\(file)"))
    }

    func test_friendsView_posesTheOrderChipFirst_theFilterRow_andKeepsTheChoiceOnTheDevice() throws {
        let view = try code("PeopleDiscoveryView.swift")
        XCTAssertTrue(view.contains("FriendsOrderChip(arrangement:"))
        XCTAssertTrue(view.contains("FriendsFilterRow(chips:"))
        XCTAssertTrue(view.contains("FriendsOrderDefaultsStore.shared.stored()"), "le tri gardé sur l'appareil se relit à l'ouverture")
        XCTAssertTrue(view.contains("FriendsOrderDefaultsStore.shared.save("), "… et se garde au choix")
        let chip = try XCTUnwrap(view.range(of: "FriendsOrderChip(arrangement:"))
        let rail = try XCTUnwrap(view.range(of: "ContactsSectionRail(", range: chip.upperBound..<view.endIndex), "« Classer » précède les puces de section")
        XCTAssertLessThan(view.distance(from: chip.upperBound, to: rail.lowerBound), 600)
    }

    /// L1 : « Mes amis » porte aussi « Classer », en première puce de son rail, sur le même choix gardé ; il range ses
    /// amis par la même règle et pose l'en-tête de chaque cercle. Il ne porte pas la rangée de filtres.
    func test_myFriends_posesTheOrderChipFirst_onTheSameStoredChoice_withoutTheFilterRow() throws {
        let tab = try code("ContactsListTab.swift")
        let chip = try XCTUnwrap(tab.range(of: "FriendsOrderChip(arrangement:"))
        let rail = try XCTUnwrap(tab.range(of: "ContactsSectionRail(", range: chip.upperBound..<tab.endIndex), "« Classer » précède les puces de section")
        XCTAssertLessThan(tab.distance(from: chip.upperBound, to: rail.lowerBound), 600)
        XCTAssertTrue(tab.contains("FriendsOrderDefaultsStore.shared.stored()"))
        XCTAssertTrue(tab.contains("FriendsOrderDefaultsStore.shared.save("))
        XCTAssertTrue(tab.contains("friendRows(arrangement(sections, rail: rail))"), "la liste pose ce que la règle rend")
        XCTAssertTrue(tab.contains("FriendsCircleHeader(level:"))
        XCTAssertTrue(tab.contains("filters: false"))
        XCTAssertFalse(tab.contains("FriendsFilterRow("))
    }

    /// Les deux écrans lisent d'un ami la même chose, par la même lecture : rien n'est deviné d'un écran à l'autre.
    func test_bothScreens_readAFriendTheSameWay() throws {
        for file in ["PeopleDiscoveryView.swift", "ContactsListTab.swift"] {
            XCTAssertTrue(try code(file).contains("FriendsKnownFacts.of($0, flames: flames, circles: circleLevels)"), file)
        }
        let law = try code("FriendsArrangement.swift")
        let reading = try XCTUnwrap(law.range(of: "enum FriendsKnownFacts"))
        let words = try XCTUnwrap(law.range(of: "enum FriendsOrderCopy", range: reading.upperBound..<law.endIndex))
        let read = String(law[reading.lowerBound..<words.lowerBound])
        for served in ["streakDays:", "circle:", "online:", "lastActiveAt:"] {
            XCTAssertTrue(read.contains(served), served)
        }
        for notServed in ["level:", "rank:", "friendsSince:", "glory:"] {
            XCTAssertFalse(read.contains(notServed), "\(notServed) n'est pas servi avec la liste d'amis : son tri ne paraît pas")
        }
    }

    func test_orderChip_isAKitChipFace_underANativeMenu_withTheCheckedOrderAndTheReverseEntry() throws {
        let chip = try code("FriendsArrangement.swift")
        XCTAssertTrue(chip.contains("kind: .menu"), "la face est une puce du kit")
        XCTAssertTrue(chip.contains(".pickerStyle(.inline)"), "le tri en vigueur est coché")
        XCTAssertTrue(chip.contains("Toggle(isOn: reversed)"), "« Inverser l'ordre »")
        XCTAssertTrue(chip.contains(".frame(minHeight: MeeshyControlSize.tapTarget)"), "la cible de 44 pt")
        XCTAssertTrue(chip.contains(".accessibilityLabel(FriendsOrderCopy.spoken(arrangement.choice.key))"), "« Classer : <tri courant> »")
        XCTAssertTrue(chip.contains("ForEach(arrangement.available"), "un tri sans donnée servie n'est pas au menu")
    }

    func test_friendsList_posesACircleHeaderPerLevel_andLettersOnlyFromTheRule() throws {
        let list = try code("FriendsSectionList.swift")
        XCTAssertTrue(list.contains("FriendsCircleHeader(level:"))
        XCTAssertTrue(list.contains("ForEach(AlphabetIndex.anchored("), "les lettres gardent leurs ancres d'index")
    }
}
