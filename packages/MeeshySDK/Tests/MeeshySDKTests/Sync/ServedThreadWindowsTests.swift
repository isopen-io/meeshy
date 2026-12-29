import GRDB
import XCTest
@testable import MeeshySDK

/// #26651 — au retour d'une vraie absence, `/sync` joint les derniers messages des fils changés à la liste. Ils ne se
/// demandent pas quand l'appareil les a déjà, ni quand personne ne les lira.
final class ServedThreadWindowsTests: XCTestCase {

    private typealias MockSync = ConversationSyncEngineDeltaViaSyncTests.MockSyncDeltaClient

    private final class Clock: @unchecked Sendable {
        var now = Date(timeIntervalSince1970: 1_790_000_000)
    }

    private struct NoPeople: ConversationIdentityHydrating {
        func hydrate(_ conversations: [APIConversation]) async throws -> [APIConversation] { conversations }
    }

    private static let since = "2026-09-04T10:00:00.000Z"
    /// `{"userId":"ada"}`
    private static let token = "x.eyJ1c2VySWQiOiJhZGEifQ.x"

    private static func message(_ id: String, at instant: String = "2026-09-04T11:00:00.000Z") -> String {
        #"{"id":"\#(id)","conversationId":"c1","senderId":"bob","content":"m","createdAt":"\#(instant)"}"#
    }

    private static func delta(windows: String?, hasMore: Bool = false) -> String {
        let cursor = hasMore ? #""nextCursor":"p2","# : ""
        return """
        { "checkpoint": "2026-09-04T12:00:00.000Z", "hasGap": false, "hasMore": \(hasMore),
          \(windows.map { "\"windows\": \($0)," } ?? "")
          "collections": { "conversations": { "row": "list", \(cursor) "added": [], "deleted": [],
            "modified": [{ "id": "c1", "type": "group", "createdAt": "2026-08-01T10:00:00.000Z" }] } } }
        """
    }

    private static let window = #"{"c1":{"success":true,"data":[\#(message("m2")),\#(message("m1"))],"pagination":null,"etag":"e"}}"#

    private func makeWindows(clock: Clock = Clock(), welcome: Bool? = true) -> ServedThreadWindows {
        let windows = ServedThreadWindows(now: { clock.now })
        if let welcome { windows.welcome { welcome } }
        return windows
    }

    private func read(
        _ script: [MockSync.Scripte], windows: ServedThreadWindows, holdsMessages: Bool = false,
        credential: SyncDeltaCredential = .membre(jeton: ServedThreadWindowsTests.token), client: MockSync = MockSync()
    ) async -> [SyncDeltaRequest] {
        client.suite = script
        let list = ConversationListDelta(
            api: MockAPIClient(), client: client, identities: NoPeople(),
            threads: ThreadSweepStore(cursor: { _ in nil }, engrave: { _, _, _ in true }, holdsMessages: { _ in holdsMessages }),
            servedWindows: windows, requestedLanguages: { ["fr", "en"] }
        )
        _ = await list.read(
            since: Self.since, validator: nil, credential: credential, readerId: "ada", listed: { [] }, stillMine: { true }
        )
        return client.demandes
    }

    private func take(_ windows: ServedThreadWindows, ownerId: String = "ada", languages: [String]? = ["fr", "en"],
                      latest: String = "m2") -> [String]? {
        windows.take(conversationId: "c1", ownerId: ownerId, languages: languages, latestMessageId: latest,
                     latestMessageAt: .distantFuture)?.map(\.id)
    }

    // MARK: - La demande

    func test_changes_afterAnAbsence_asksForTheWindowsAndHandsThemOver() async {
        let windows = makeWindows()

        let requests = await read([.delta(json: Self.delta(windows: Self.window), validateur: nil)], windows: windows)

        XCTAssertEqual(requests.map(\.windows), [30])
        XCTAssertEqual(requests.map(\.languages), [["fr", "en"]])
        XCTAssertEqual(take(windows), ["m2", "m1"])
        XCTAssertNil(take(windows), "une fenêtre ne sert qu'une fois")
    }

    func test_changes_onlyTheFirstPageAsks() async {
        let requests = await read([
            .delta(json: Self.delta(windows: Self.window, hasMore: true), validateur: nil),
            .delta(json: Self.delta(windows: nil), validateur: nil)
        ], windows: makeWindows())

        XCTAssertEqual(requests.map(\.windows), [30, nil])
    }

    func test_changes_whenNobodyWillReadThem_doesNotAsk() async {
        for welcome in [false, nil] {
            let requests = await read([.inchange], windows: makeWindows(welcome: welcome))
            XCTAssertEqual(requests.map(\.windows), [nil])
        }
    }

    func test_changes_guestOrPushedMessages_doNotAsk() async {
        let guest = await read([.inchange], windows: makeWindows(), credential: .invite(session: "s"))
        let pushed = await read([.inchange], windows: makeWindows(), holdsMessages: true)

        XCTAssertEqual((guest + pushed).map(\.windows), [nil, nil])
    }

    func test_changes_olderGateway_leavesEachThreadToItsOwnRead() async {
        let windows = makeWindows()

        _ = await read([.delta(json: Self.delta(windows: nil), validateur: nil)], windows: windows)

        XCTAssertNil(take(windows))
    }

    func test_changes_unreadableWindows_keepTheList() async throws {
        let json = Self.delta(windows: #"{"c1":{"data":"?"}}"#)

        let delta = try MeeshyCoders.decoder(.api).decode(SyncDelta<APIConversation>.self, from: Data(json.utf8))

        XCTAssertTrue(delta.windows.isEmpty)
        XCTAssertEqual(delta.collections["conversations"]?.modified.map(\.id), ["c1"])
    }

    // MARK: - L'absence

    func test_absence_shortCutOfTheSocket_isNotOne() async {
        let clock = Clock()
        let windows = makeWindows(clock: clock)
        _ = await read([.inchange], windows: windows)
        windows.connected()

        windows.disconnected()
        clock.now += ServedThreadWindows.shortAbsence - 1
        let short = await windows.absence()
        clock.now += 1
        let long = await windows.absence()

        XCTAssertNil(short)
        XCTAssertNotNil(long)
    }

    /// Reconnectée à temps, la socket a déjà tout apporté : une coupure de quelques secondes ne devient pas une longue
    /// absence parce qu'aucune liste ne se relit avant une heure, ni parce qu'une autre coupure la suit.
    func test_absence_shortCutThenReconnected_neverBecomesALongOne() async {
        let clock = Clock()
        let windows = makeWindows(clock: clock)
        _ = await read([.inchange], windows: windows)
        windows.connected()

        windows.disconnected()
        clock.now += 5
        windows.connected()
        clock.now += 3_600
        let whileConnected = await windows.absence()
        windows.disconnected()
        clock.now += 5
        let secondShortCut = await windows.absence()

        XCTAssertNil(whileConnected)
        XCTAssertNil(secondShortCut)
    }

    func test_absence_longCut_staysToCatchUpOnceReconnected() async {
        let clock = Clock()
        let windows = makeWindows(clock: clock)
        _ = await read([.inchange], windows: windows)
        windows.connected()

        windows.disconnected()
        let cut = clock.now
        clock.now += ServedThreadWindows.shortAbsence
        windows.connected()
        let absence = await windows.absence()

        XCTAssertEqual(absence, cut)
    }

    func test_absence_aSilentGateway_leavesItToCatchUp_andAnAnswerSettlesIt() async {
        let windows = makeWindows()

        _ = await read([.muet], windows: windows)
        let pending = await windows.absence()
        _ = await read([.inchange], windows: windows)
        let settled = await windows.absence()

        XCTAssertNotNil(pending)
        XCTAssertNil(settled)
    }

    /// Les messages que les push ont apportés pendant une absence ne privent pas la suivante de ses fenêtres.
    func test_absence_broughtByPushes_isSettledToo() async {
        let clock = Clock()
        let windows = makeWindows(clock: clock)
        _ = await read([.inchange], windows: windows, holdsMessages: true)
        windows.connected()

        windows.disconnected()
        clock.now += 3_600
        let next = await windows.absence()

        XCTAssertEqual(next, clock.now - 3_600)
    }

    // MARK: - Ce qu'une fenêtre sert

    func test_take_anotherAccountAnotherLanguageOrAStaleWindow_servesNothing() async {
        let clock = Clock()
        let windows = makeWindows(clock: clock)
        _ = await read([.delta(json: Self.delta(windows: Self.window), validateur: nil)], windows: windows)

        XCTAssertNil(take(windows, ownerId: "eve"))
        XCTAssertNil(take(windows, languages: ["es"]))
        clock.now += ServedThreadWindows.lifetime
        XCTAssertNil(take(windows))
    }

    func test_take_aWindowOlderThanTheAnnouncedMessage_servesNothing() async {
        let windows = makeWindows()
        _ = await read([.delta(json: Self.delta(windows: Self.window), validateur: nil)], windows: windows)

        XCTAssertNil(take(windows, latest: "m3"))
    }

    func test_reset_forgetsTheWindows() async {
        let windows = makeWindows()
        _ = await read([.delta(json: Self.delta(windows: Self.window), validateur: nil)], windows: windows)

        windows.reset()

        XCTAssertNil(take(windows))
    }

    // MARK: - La base

    func test_holdsMessages_seesOnlyServedMessagesAfterTheInstant() async throws {
        let queue = try DatabaseQueue()
        try MessageDatabaseMigrations.runAll(on: queue)
        let store = MessagePersistenceActor(dbWriter: queue)
        let instant = Date(timeIntervalSince1970: 1_748_736_000)
        var served = MessageRecordFactory.make(localId: "m1", conversationId: "c1", state: .sent, createdAt: instant)
        served.serverId = "m1"
        try await store.insertOptimistic(served)

        let before = try await ConversationContiguity.holdsMessages(after: instant - 1, on: store)
        let after = try await ConversationContiguity.holdsMessages(after: instant, on: store)

        XCTAssertTrue(before)
        XCTAssertFalse(after)
    }
}
