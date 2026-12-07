import XCTest
@testable import Meeshy
import MeeshySDK

/// Le classement de mes amis (vue Amis v3, L1–L5, #22739) : chaque tri dans son sens naturel et retourné, l'ami sans la
/// donnée du tri après les autres, le départage par le nom, le menu qui ne montre que les tris servis, le choix gardé,
/// les en-têtes par tri. La loi est rejouée sur les vecteurs partagés des trois plateformes.
@MainActor
final class FriendsOrderTests: XCTestCase {

    private let french = Locale(identifier: "fr_FR")

    private struct Friend: Equatable {
        let id: String
        let facts: FriendsOrderFacts
    }

    private func friend(_ id: String, _ name: String, _ shape: (inout FriendsOrderFacts) -> Void = { _ in }) -> Friend {
        var facts = FriendsOrderFacts(name: name)
        shape(&facts)
        return Friend(id: id, facts: facts)
    }

    private func order(_ friends: [Friend], _ key: FriendsOrderKey, reversed: Bool = false) -> [String] {
        FriendsOrder.ordered(friends, by: FriendsOrderChoice(key: key, reversed: reversed), locale: french) { $0.facts }
            .map(\.id)
    }

    private let day: TimeInterval = 86_400
    private let origin = Date(timeIntervalSince1970: 1_800_000_000)

    // MARK: - Alphabet

    func test_alphabet_isTheDefault_andFoldsAccentsAndCase() {
        XCTAssertEqual(FriendsOrderChoice.standard, FriendsOrderChoice(key: .alphabet, reversed: false))
        let friends = [friend("z", "Zoé"), friend("e", "Élodie"), friend("m", "emma"), friend("b", "Bob")]
        XCTAssertEqual(order(friends, .alphabet), ["b", "e", "m", "z"])
    }

    func test_alphabet_readsNumbersAsNumbers() {
        let friends = [friend("ten", "Jean 10"), friend("two", "Jean 2")]
        XCTAssertEqual(order(friends, .alphabet), ["two", "ten"])
    }

    func test_alphabet_putsWhatIsNotALatinLetterLast_inBothDirections() {
        let friends = [friend("digit", "007"), friend("a", "Alice"), friend("z", "Zoé")]
        XCTAssertEqual(order(friends, .alphabet), ["a", "z", "digit"])
        XCTAssertEqual(order(friends, .alphabet, reversed: true), ["z", "a", "digit"])
    }

    func test_alphabet_homonymsKeepTheServedOrder_inBothDirections() {
        let friends = [friend("first", "Bob"), friend("second", "Bob"), friend("a", "Alice")]
        XCTAssertEqual(order(friends, .alphabet), ["a", "first", "second"])
        XCTAssertEqual(order(friends, .alphabet, reversed: true), ["first", "second", "a"])
    }

    // MARK: - Série

    func test_streak_longestFirst_thenByName_thenThoseWithoutStreak() {
        let friends = [
            friend("none", "Alice"),
            friend("five-z", "Zoé") { $0.streakDays = 5 },
            friend("thirty", "Marc") { $0.streakDays = 30 },
            friend("five-b", "Bob") { $0.streakDays = 5 },
            friend("zero", "Carl") { $0.streakDays = 0 },
        ]
        XCTAssertEqual(order(friends, .streak), ["thirty", "five-b", "five-z", "none", "zero"])
    }

    func test_streak_reversed_keepsThoseWithoutStreakLast_andTheNameTieBreak() {
        let friends = [
            friend("none", "Alice"),
            friend("five-z", "Zoé") { $0.streakDays = 5 },
            friend("thirty", "Marc") { $0.streakDays = 30 },
            friend("five-b", "Bob") { $0.streakDays = 5 },
        ]
        XCTAssertEqual(order(friends, .streak, reversed: true), ["five-b", "five-z", "thirty", "none"])
    }

    // MARK: - Cercle

    func test_circle_closestFirst_bloodCloseFriendAcquaintance() {
        let friends = [
            friend("acq", "Alice") { $0.circle = .acquaintance },
            friend("friend", "Bob") { $0.circle = .friend },
            friend("blood", "Zoé") { $0.circle = .blood },
            friend("close", "Marc") { $0.circle = .close },
            friend("none", "Aaron"),
        ]
        XCTAssertEqual(order(friends, .circle), ["blood", "close", "friend", "acq", "none"])
        XCTAssertEqual(order(friends, .circle, reversed: true), ["acq", "friend", "close", "blood", "none"])
    }

    func test_circle_aLevelThatIsNotAFriendCircle_isNotServed() {
        let community = friend("community", "Alice") { $0.circle = .community }
        XCTAssertFalse(FriendsOrder.hasDatum(community.facts, for: .circle))
        XCTAssertEqual(FriendsOrder.circles, [.blood, .close, .friend, .acquaintance])
    }

    // MARK: - Activité récente

    func test_activity_onlineFirst_thenMostRecentActivity_thenUnknown() {
        let friends = [
            friend("unknown", "Alice"),
            friend("old", "Bob") { $0.lastActiveAt = self.origin.addingTimeInterval(-3 * self.day) },
            friend("online-z", "Zoé") { $0.online = true },
            friend("recent", "Marc") { $0.lastActiveAt = self.origin.addingTimeInterval(-60) },
            friend("online-a", "Anna") { $0.online = true; $0.lastActiveAt = self.origin.addingTimeInterval(-9 * self.day) },
        ]
        XCTAssertEqual(order(friends, .activity), ["online-a", "online-z", "recent", "old", "unknown"])
        XCTAssertEqual(order(friends, .activity, reversed: true), ["old", "recent", "online-a", "online-z", "unknown"])
    }

    // MARK: - Niveau, rang, ancienneté

    func test_level_highestFirst() {
        let friends = [
            friend("three", "Alice") { $0.level = 3 },
            friend("forty", "Bob") { $0.level = 40 },
            friend("none", "Aaron"),
        ]
        XCTAssertEqual(order(friends, .level), ["forty", "three", "none"])
    }

    func test_rank_highestRank_thenHighestDivision_thenGlory_gloryNotServedAfter() {
        let friends = [
            friend("voix-4", "Alice") { $0.rank = .voix; $0.division = 4; $0.glory = 7_200 },
            friend("mythe", "Bob") { $0.rank = .mythe },
            friend("voix-2-low", "Carl") { $0.rank = .voix; $0.division = 2; $0.glory = 11_000 },
            friend("voix-2-high", "Dora") { $0.rank = .voix; $0.division = 2; $0.glory = 12_000 },
            friend("voix-2-unserved", "Aaron") { $0.rank = .voix; $0.division = 2 },
            friend("none", "Abel"),
        ]
        XCTAssertEqual(order(friends, .rank), ["mythe", "voix-2-high", "voix-2-low", "voix-2-unserved", "voix-4", "none"])
        XCTAssertEqual(
            order(friends, .rank, reversed: true),
            ["voix-4", "voix-2-low", "voix-2-high", "voix-2-unserved", "mythe", "none"]
        )
    }

    func test_seniority_oldestFriendshipFirst() {
        let friends = [
            friend("new", "Alice") { $0.friendsSince = self.origin },
            friend("old", "Bob") { $0.friendsSince = self.origin.addingTimeInterval(-900 * self.day) },
            friend("none", "Aaron"),
        ]
        XCTAssertEqual(order(friends, .seniority), ["old", "new", "none"])
        XCTAssertEqual(order(friends, .seniority, reversed: true), ["new", "old", "none"])
    }

    // MARK: - Le menu

    func test_available_alphabetAlways_othersOnlyWhenServedForSomeone() {
        let bare = [friend("a", "Alice"), friend("b", "Bob")]
        XCTAssertEqual(FriendsOrder.available(bare) { $0.facts }, [.alphabet])
        XCTAssertEqual(FriendsOrder.available([Friend]()) { $0.facts }, [.alphabet])

        let served = [
            friend("a", "Alice") { $0.streakDays = 2 },
            friend("b", "Bob") { $0.circle = .close; $0.online = true },
        ]
        XCTAssertEqual(FriendsOrder.available(served) { $0.facts }, [.alphabet, .streak, .circle, .activity])
    }

    func test_resolve_keepsTheStoredChoice_onlyWhenItsOrderIsOnTheMenu() {
        let stored = FriendsOrderChoice(key: .streak, reversed: true)
        XCTAssertEqual(FriendsOrder.resolve(stored: stored, available: [.alphabet, .streak]), stored)
        XCTAssertEqual(FriendsOrder.resolve(stored: stored, available: [.alphabet, .circle]), .standard)
        XCTAssertEqual(FriendsOrder.resolve(stored: nil, available: [.alphabet, .streak]), .standard)
    }

    func test_storedChoice_unknownKeyIsNothing_unreadableDirectionIsNatural() {
        XCTAssertNil(FriendsOrderChoice.stored(key: nil, reversed: true))
        XCTAssertNil(FriendsOrderChoice.stored(key: "karma", reversed: true))
        XCTAssertEqual(FriendsOrderChoice.stored(key: "circle", reversed: nil), FriendsOrderChoice(key: .circle, reversed: false))
        XCTAssertEqual(FriendsOrderChoice.stored(key: "streak", reversed: true), FriendsOrderChoice(key: .streak, reversed: true))
    }

    func test_store_keepsTheChoiceOnTheDevice() throws {
        let suite = "friends-order-tests-\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        let store = FriendsOrderDefaultsStore(defaults: defaults)
        XCTAssertNil(store.stored())
        store.save(FriendsOrderChoice(key: .activity, reversed: true))
        XCTAssertEqual(FriendsOrderDefaultsStore(defaults: defaults).stored(), FriendsOrderChoice(key: .activity, reversed: true))

        let memory = FriendsOrderMemoryStore()
        XCTAssertNil(memory.stored())
        memory.save(.standard)
        XCTAssertEqual(memory.stored(), .standard)
    }

    // MARK: - Les en-têtes

    func test_sections_lettersUnderAlphabet_circlesUnderCircle_noneElsewhere() {
        XCTAssertEqual(FriendsOrder.sections(for: .alphabet), .letters)
        XCTAssertEqual(FriendsOrder.sections(for: .circle), .circles)
        for key in [FriendsOrderKey.streak, .level, .rank, .seniority, .activity] {
            XCTAssertEqual(FriendsOrder.sections(for: key), .flat, key.rawValue)
        }
    }

    func test_groups_areRunsOfNeighbours_inTheOrderGiven() {
        let friends = [
            friend("z", "Zoé") { $0.circle = .blood },
            friend("b", "Bob") { $0.circle = .friend },
            friend("e", "Élodie") { $0.circle = .friend },
            friend("x", "007"),
        ]
        let reversedAlphabet = FriendsOrder.ordered(friends, by: FriendsOrderChoice(key: .alphabet, reversed: true), locale: french) { $0.facts }
        let letters = FriendsOrder.groups(reversedAlphabet, key: .alphabet) { $0.facts }
        XCTAssertEqual(letters.map { $0.header?.wire }, ["Z", "E", "B", "#"])

        let byCircle = FriendsOrder.ordered(friends, by: FriendsOrderChoice(key: .circle, reversed: false), locale: french) { $0.facts }
        let circles = FriendsOrder.groups(byCircle, key: .circle) { $0.facts }
        XCTAssertEqual(circles.map { $0.header?.wire }, ["BLOOD", "FRIEND", nil])
        XCTAssertEqual(circles.map { $0.items.map(\.id) }, [["z"], ["b", "e"], ["x"]])

        let flat = FriendsOrder.groups(friends, key: .streak) { $0.facts }
        XCTAssertEqual(flat.count, 1)
        XCTAssertNil(flat.first?.header)
        XCTAssertEqual(flat.first?.items, friends)
    }

    // MARK: - Les vecteurs partagés des trois plateformes

    private struct Vectors: Decodable {
        struct Friend: Decodable {
            let id: String
            let name: String
            let streakDays: Int?
            let level: Int?
            let rank: String?
            let division: Int?
            let glory: Int?
            let friendsSince: String?
            let circle: String?
            let online: Bool?
            let lastActiveAt: String?
        }

        struct Group: Decodable, Equatable {
            let header: String?
            let ids: [String]
        }

        struct Expected: Decodable {
            let order: [String]
            let sections: String
            let groups: [Group]
            let available: [String]
        }

        struct Case: Decodable {
            let name: String
            let locale: String
            let key: String
            let reversed: Bool
            let friends: [Friend]
            let expected: Expected
        }

        struct Letter: Decodable {
            let name: String
            let letter: String
        }

        struct Stored: Decodable {
            let key: String?
            let reversed: Bool?

            private enum CodingKeys: String, CodingKey { case key, reversed }

            init(from decoder: Decoder) throws {
                let container = try decoder.container(keyedBy: CodingKeys.self)
                key = try? container.decode(String.self, forKey: .key)
                reversed = try? container.decode(Bool.self, forKey: .reversed)
            }
        }

        struct Choice: Decodable {
            struct Expected: Decodable {
                let key: String
                let reversed: Bool
            }

            let name: String
            let stored: Stored?
            let available: [String]
            let expected: Expected
        }

        let keys: [String]
        let defaultKey: String
        let circles: [String]
        let ranks: [String]
        let otherLetter: String
        let cases: [Case]
        let letters: [Letter]
        let choices: [Choice]
    }

    /// `packages/shared/design/friends/friends-order-vectors.json`, lu DANS LE DÉPÔT (écrit par
    /// `packages/shared/utils/friends-order.ts`).
    private static var vectorsURL: URL {
        URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .appendingPathComponent("packages/shared/design/friends/friends-order-vectors.json")
    }

    private func loadVectors() throws -> Vectors {
        try JSONDecoder().decode(Vectors.self, from: Data(contentsOf: Self.vectorsURL))
    }

    private func date(_ value: String?) -> Date? {
        guard let value else { return nil }
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter.date(from: value)
    }

    private func facts(_ friend: Vectors.Friend) -> FriendsOrderFacts {
        FriendsOrderFacts(
            name: friend.name,
            streakDays: friend.streakDays,
            level: friend.level,
            rank: friend.rank.flatMap(GloryRank.init(rawValue:)),
            division: friend.division,
            glory: friend.glory,
            friendsSince: date(friend.friendsSince),
            circle: friend.circle.flatMap(RelationLevel.init(rawValue:)),
            online: friend.online ?? false,
            lastActiveAt: date(friend.lastActiveAt)
        )
    }

    func test_sharedVectors_tableMatchesTheLaw() throws {
        let vectors = try loadVectors()
        XCTAssertEqual(vectors.keys, FriendsOrderKey.allCases.map(\.rawValue))
        XCTAssertEqual(vectors.defaultKey, FriendsOrderChoice.standard.key.rawValue)
        XCTAssertEqual(vectors.circles, FriendsOrder.circles.map(\.rawValue))
        XCTAssertEqual(vectors.ranks, GloryRank.allCases.map(\.rawValue))
        XCTAssertEqual(vectors.otherLetter, AlphabetIndex.other)
    }

    func test_sharedVectors_everyCaseOrdersGroupsAndOffersTheSame() throws {
        let vectors = try loadVectors()
        XCTAssertFalse(vectors.cases.isEmpty)
        for entry in vectors.cases {
            let key = try XCTUnwrap(FriendsOrderKey(rawValue: entry.key), entry.name)
            let locale = Locale(identifier: entry.locale)
            let ordered = FriendsOrder.ordered(
                entry.friends,
                by: FriendsOrderChoice(key: key, reversed: entry.reversed),
                locale: locale,
                facts: facts
            )
            XCTAssertEqual(ordered.map(\.id), entry.expected.order, entry.name)
            XCTAssertEqual(FriendsOrder.sections(for: key).rawValue, entry.expected.sections, entry.name)
            let groups = FriendsOrder.groups(ordered, key: key, facts: facts)
                .map { Vectors.Group(header: $0.header?.wire, ids: $0.items.map(\.id)) }
            XCTAssertEqual(groups, entry.expected.groups, entry.name)
            XCTAssertEqual(
                FriendsOrder.available(entry.friends, facts: facts).map(\.rawValue),
                entry.expected.available,
                entry.name
            )
        }
    }

    func test_sharedVectors_everyNameFallsUnderItsLetter() throws {
        for entry in try loadVectors().letters {
            XCTAssertEqual(AlphabetIndex.letter(of: entry.name), entry.letter, "« \(entry.name) »")
        }
    }

    func test_sharedVectors_everyStoredChoiceResolvesTheSame() throws {
        for entry in try loadVectors().choices {
            let stored = FriendsOrderChoice.stored(key: entry.stored?.key, reversed: entry.stored?.reversed)
            let resolved = FriendsOrder.resolve(stored: stored, available: entry.available.compactMap(FriendsOrderKey.init(rawValue:)))
            XCTAssertEqual(resolved.key.rawValue, entry.expected.key, entry.name)
            XCTAssertEqual(resolved.reversed, entry.expected.reversed, entry.name)
        }
    }
}
