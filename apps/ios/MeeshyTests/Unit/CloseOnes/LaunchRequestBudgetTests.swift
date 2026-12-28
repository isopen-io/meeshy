import Combine
import GRDB
import XCTest
@testable import MeeshySDK
@testable import Meeshy

/// COMBIEN DE REQUÊTES COÛTE UN LANCEMENT (#26689) — les lecteurs d'un lancement à froid, avec leurs vrais services et le
/// vrai client réseau, sur un transport qui compte ce qui part. Le plafond est écrit ici : une lecture de plus le dépasse
/// et le témoin nomme les requêtes parties.
///
/// Rejoué : les liens (pastilles des avatars), les amis et les demandes, les blocages, la liste de conversations, et les
/// treize états de proches lus à la connexion de la socket.
///
/// PAS couvert, faute de pouvoir y brancher un autre client que `APIClient.shared` : la session et le profil
/// (`AuthManager`), les réglages, les consentements et les règles de traduction (`UserPreferencesManager`), le compteur de
/// notifications, l'inscription au push, la socket elle-même, le fil et les stories. L'enchaînement de
/// `runLaunchSequence` n'est pas exécuté non plus : un lecteur ajouté là s'ajoute ici à la main.
@MainActor
final class LaunchRequestBudgetTests: XCTestCase {

    /// Une lecture par sujet : liens, demandes, blocages, conversations.
    private static let ceilingWithoutLink = 4
    /// Un proche n'ajoute que la lecture commune des états.
    private static let ceilingWithCloseOne = 5

    private static let commonReads: Set<String> = [
        "GET /relations", "GET /directory/friend-requests", "GET /directory/blocks", "GET /conversations"
    ]

    private nonisolated static let viewerId = "507f1f77bcf86cd799439011"

    private var checkpoint: SyncCheckpoint?

    override func setUp() async throws {
        try await super.setUp()
        checkpoint = ConversationSyncEngine.shared.currentSyncCheckpoint()
        FriendshipCache.shared.clear()
        await CirclesLinkStore.live().invalidate(for: CirclesViewModel.cacheKey)
    }

    override func tearDown() async throws {
        LaunchWire.reset()
        FriendshipCache.shared.clear()
        await CirclesLinkStore.live().invalidate(for: CirclesViewModel.cacheKey)
        if let checkpoint { ConversationSyncEngine.shared.restoreSyncCheckpoint(checkpoint) }
        try await super.tearDown()
    }

    func test_launch_anAccountWithoutLink_staysUnderTheCeilingAndReadsNoState() async throws {
        let sent = try await launch(links: "[]")

        XCTAssertLessThanOrEqual(sent.count, Self.ceilingWithoutLink, "Requêtes parties : \(sent)")
        XCTAssertEqual(Set(sent), Self.commonReads, "Sans lien, aucun état de proche ne se lit")
    }

    func test_launch_anAccountWithACloseOne_readsEveryStateInOneRequest() async throws {
        let sent = try await launch(links: """
        [{"userId":"507f1f77bcf86cd799439012","effectiveLevel":"CLOSE","grantedByMe":"CLOSE","progress":{}}]
        """)

        XCTAssertLessThanOrEqual(sent.count, Self.ceilingWithCloseOne, "Requêtes parties : \(sent)")
        XCTAssertEqual(Set(sent), Self.commonReads.union(["GET /relations/states"]), "Aucune route unitaire ne part")
    }

    // MARK: - Le lancement

    /// Rejoue les lecteurs d'un lancement et rend ce qui est parti, dans l'ordre.
    private func launch(links: String) async throws -> [String] {
        LaunchWire.open(answers: [
            "/relations": links,
            "/relations/states": Self.emptyStates,
            "/directory/friend-requests": "[]",
            "/directory/blocks": "[]",
            "/conversations": "[]"
        ])
        let api = Self.client()
        let relations = RelationsService(api: api)
        let directory = AvatarCircleDirectory(levelEvents: Empty<RelationLevelRaisedEvent, Never>().eraseToAnyPublisher(), relations: relations)
        let engine = try Self.engine(api: api)

        async let circles: Void = directory.load(viewerId: Self.viewerId)
        async let friends: Void = FriendshipCache.shared.hydrate(
            friendService: FriendService(api: api), viewerId: Self.viewerId, seedSource: { nil }
        )
        async let blocks = BlockService(api: api).listBlockedUsers()
        async let conversations = engine.fullSync()
        async let states: Void = Self.readEveryState(through: relations, api: api)

        _ = try await (circles, friends, blocks, states)
        let isListSynced = await conversations
        XCTAssertTrue(isListSynced, "La liste de conversations n'a pas abouti : le compte ne prouverait rien")
        XCTAssertTrue(FriendshipCache.shared.isHydrated, "Les amis n'ont pas abouti : le compte ne prouverait rien")
        return LaunchWire.sent
    }

    /// Les treize lecteurs que la connexion de la socket réveille ensemble, chacun avec sa vraie route de repli.
    private static func readEveryState(through relations: RelationsService, api: APIClient) async throws {
        let (opened, open) = AsyncStream<Void>.makeStream()
        let catchUp = CircleStatesCatchUp(
            relations: relations,
            states: relations,
            viewerRole: { "USER" },
            levelEvents: Empty<RelationLevelRaisedEvent, Never>().eraseToAnyPublisher(),
            pause: { for await _ in opened { return } }
        )
        async let activity = catchUp.read(.activity, from: { $0.activity }) { try await DailyActivityService(api: api).snapshot() }
        async let battery = catchUp.read(.battery, from: { $0.battery }) { try await BatteryService(api: api).snapshot() }
        async let calls = catchUp.read(.callAvailability, from: { $0.callAvailability }) {
            try await CallAvailabilityService(api: api).snapshot()
        }
        async let distances = catchUp.read(.distances, from: { $0.distances }) { try await BloodDistanceService(api: api).snapshot() }
        async let falls = catchUp.read(.falls, from: { $0.falls }) { try await FallDetectionService(api: api).snapshot() }
        async let inactivity = catchUp.read(.inactivity, from: { $0.inactivity }) {
            try await InactivityCheckService(api: api).snapshot()
        }
        async let localTimes = catchUp.read(.localTimes, from: { $0.localTimes }) { try await LocalTimeService(api: api).snapshot() }
        async let motion = catchUp.read(.motion, from: { $0.motion }) { try await MotionService(api: api).snapshot() }
        async let nowPlaying = catchUp.read(.nowPlaying, from: { $0.nowPlaying }) { try await relations.nowPlaying() }
        async let phoneCalls = catchUp.read(.phoneCalls, from: { $0.phoneCalls }) { try await PhoneCallService(api: api).snapshot() }
        async let phones = catchUp.read(.phoneReachability, from: { $0.phoneReachability }) {
            try await PhoneReachabilityService(api: api).snapshot()
        }
        async let sleep = catchUp.read(.sleep, from: { $0.sleep }) { try await SleepService(api: api).snapshot() }
        async let unwell = catchUp.read(.unwell, from: { $0.unwell }) { try await UnwellService(api: api).snapshot() }
        // Une sortie sur erreur ouvre aussi la rafale : les lecteurs l'attendent, et le témoin avec eux.
        defer { open.finish() }

        let deadline = Date().addingTimeInterval(5)
        while catchUp.waiting.count < RelationStateKind.allCases.count, Date() < deadline {
            try await Task.sleep(for: .milliseconds(5))
        }
        XCTAssertEqual(catchUp.waiting.count, RelationStateKind.allCases.count, "Les treize lecteurs n'ont pas rejoint la rafale")
        open.finish()
        _ = try await (activity, battery, calls, distances, falls, inactivity)
        _ = try await (localTimes, motion, nowPlaying, phoneCalls, phones, sleep, unwell)
    }

    private static let emptyStates: String = {
        let blocks = RelationStateKind.allCases.map { "\"\($0.rawValue)\":{\"items\":[]}" }
        return "{\"states\":{\(blocks.joined(separator: ","))}}"
    }()

    /// `exp` loin devant : un jeton illisible se lit « échu », et le client demanderait un rafraîchissement au lieu d'envoyer.
    private static let validJWT: String = {
        let claims = Data(#"{"exp":4102444800,"sub":"\#(viewerId)"}"#.utf8).base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
        return "header.\(claims).signature"
    }()

    private static func client() -> APIClient {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [LaunchWire.self]
        let api = APIClient(urlSession: URLSession(configuration: configuration))
        api.setTokens(auth: validJWT, anonymous: nil)
        return api
    }

    /// Le vrai moteur de la liste, sur une base vide à lui : un premier lancement.
    private static func engine(api: APIClient) throws -> ConversationSyncEngine {
        let db = try DatabaseQueue()
        try AppDatabase.runMigrations(on: db)
        let messageSocket = MockMessageSocket()
        let socialSocket = MockSocialSocket()
        return ConversationSyncEngine(
            cache: CacheCoordinator(messageSocket: messageSocket, socialSocket: socialSocket, db: db),
            conversationService: ConversationService(api: api),
            messageService: MockMessageService(),
            messageSocket: messageSocket,
            socialSocket: socialSocket,
            api: api,
            currentUserId: { viewerId }
        )
    }
}

/// Le fil d'un lancement : il note chaque requête et répond ce qu'on lui a donné. Une route qu'on n'attend pas répond
/// 404, et compte.
private final class LaunchWire: URLProtocol, @unchecked Sendable {
    private struct State {
        var answers: [String: String] = [:]
        var sent: [String] = []
    }

    private static let lock = NSLock()
    nonisolated(unsafe) private static var state = State()

    static var sent: [String] { lock.withLock { state.sent } }
    static func open(answers: [String: String]) { lock.withLock { state = State(answers: answers) } }
    static func reset() { lock.withLock { state = State() } }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        guard let url = request.url else { return }
        let path = url.path.components(separatedBy: "/api/v1").last ?? url.path
        let line = "\(request.httpMethod ?? "GET") \(path)"
        let answer = Self.lock.withLock { () -> String? in
            Self.state.sent.append(line)
            return Self.state.answers[path]
        }
        let body = answer.map { data in
            "{\"success\":true,\"data\":\(data),\"pagination\":{\"total\":0,\"hasMore\":false,\"limit\":100,\"offset\":0}}"
        } ?? "{\"success\":false,\"error\":\"Route inattendue\"}"
        guard let response = HTTPURLResponse(
            url: url, statusCode: answer == nil ? 404 : 200, httpVersion: "HTTP/1.1",
            headerFields: ["Content-Type": "application/json"]
        ) else { return }
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(body.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }

    override func stopLoading() {}
}
