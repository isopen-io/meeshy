import Combine
import XCTest
@testable import Meeshy
import MeeshySDK

/// #26655 — rouvrir une publication dans les cinq minutes ne la relit pas, tant que rien n'a pu la changer sans se dire.
@MainActor
final class PublicationReadsTests: XCTestCase {
    private let postId = "reopened-26655"

    override func setUp() async throws {
        try await super.setUp()
        await CacheCoordinator.shared.feed.invalidate(for: postId)
    }

    override func tearDown() async throws {
        await CacheCoordinator.shared.feed.invalidate(for: postId)
        try await super.tearDown()
    }

    // MARK: - La règle

    func test_isFresh_underFiveMinutesOnTheSameConnection_only() {
        let rig = Rig()
        XCTAssertFalse(rig.reads.isFresh(postId))
        rig.read(served())

        rig.now += 5 * 60 - 1
        XCTAssertTrue(rig.reads.isFresh(postId))
        rig.now += 1
        XCTAssertFalse(rig.reads.isFresh(postId))
    }

    func test_isFresh_whateverMayHaveChangedThePost_cancelsTheRead_afterItAndDuringIt() async {
        let cancels: [(String, (Rig) -> Void)] = [
            ("une coupure", { $0.socket.simulateDisconnect() }),
            ("une coupure suivie d'un retour", { $0.cutAndReturn() }),
            ("un changement de langues", { $0.reader = ["u1", "es"] }),
            ("un changement de compte", { $0.reader = ["u2", "fr"] }),
            ("une déconnexion suivie du même compte", { $0.signOutAndBackIn() }),
            ("une modification", { $0.socket.postUpdated.send(self.served()) }),
            ("un retrait", { $0.socket.simulatePostDeleted(self.postId) }),
        ]
        for (why, happens) in cancels {
            let after = Rig()
            after.read(served())
            happens(after)
            await drainMainQueue()
            XCTAssertFalse(after.reads.isFresh(postId), "\(why), après")

            let during = Rig()
            let reading = during.reads.begin(postId)
            happens(during)
            await drainMainQueue()
            during.reads.settle(reading, served: served())
            XCTAssertFalse(during.reads.isFresh(postId), "\(why), pendant")
        }
    }

    func test_isFresh_ofAReadMadeWithoutConnection_staysFalseOnceItReturns() {
        let rig = Rig()
        rig.socket.simulateDisconnect()
        rig.read(served())
        rig.socket.connect()
        XCTAssertFalse(rig.reads.isFresh(postId))
    }

    func test_isFresh_ofAProtectedOrVanishingPost_isNeverTrue() {
        for mark in [
            #""referenceAccess":"granted""#, #""copiesEphemeralSource":true"#, #""expiresAt":"2026-12-28T20:00:00.000Z""#,
        ] {
            let rig = Rig()
            rig.read(served(mark: mark))
            XCTAssertFalse(rig.reads.isFresh(postId), mark)
        }
        let ordinary = Rig()
        ordinary.read(served(mark: #""referenceAccess":"none""#))
        XCTAssertTrue(ordinary.reads.isFresh(postId))
    }

    // MARK: - La fiche

    func test_loadPost_reopened_readsNothing_untilTheConnectionWasCut() async {
        let rig = Rig()
        let service = MockPostService()
        service.getPostResult = .success(served())

        await makeModel(service, rig).loadPost(postId)
        let reopened = makeModel(service, rig)
        await reopened.loadPost(postId)

        XCTAssertEqual(service.getPostCallCount, 1)
        XCTAssertEqual(reopened.post?.id, postId)

        rig.cutAndReturn()
        await makeModel(service, rig).loadPost(postId)
        XCTAssertEqual(service.getPostCallCount, 2, "Le cache a moins de cinq minutes, mais une coupure a pu taire un changement.")
    }

    // MARK: - Fabriques

    @MainActor
    private final class Rig {
        nonisolated deinit {}
        let socket = MockSocialSocket()
        var now = Date(timeIntervalSince1970: 1_800_000_000)
        var reader: [String?] = ["u1", "fr"]
        private let accounts = CurrentValueSubject<String?, Never>("u1")
        private(set) lazy var reads = PublicationReads(
            socket: socket, reader: { [unowned self] in self.reader }, accounts: accounts.eraseToAnyPublisher(),
            now: { [unowned self] in self.now })

        init() {
            socket.connect()
            _ = reads
        }

        func read(_ post: APIPost) {
            reads.settle(reads.begin(post.id), served: post)
        }

        /// Le SDK oublie la connexion quittée : la suivante ne se dit pas un retour.
        func signOutAndBackIn() {
            socket.disconnect()
            accounts.send(nil)
            accounts.send("u1")
            socket.connect()
        }

        func cutAndReturn() {
            socket.simulateDisconnect()
            socket.didReconnect.send(())
            socket.connect()
        }
    }

    private func makeModel(_ service: MockPostService, _ rig: Rig) -> PostDetailViewModel {
        PostDetailViewModel(
            postService: service, languageProvider: MockLanguageProvider(preferredLanguages: []),
            offlineQueue: MockOfflineQueue(), socialSocket: rig.socket, audience: service, reads: rig.reads)
    }

    private func served(mark: String? = nil) -> APIPost {
        JSONStub.decode("""
        {"id":"\(postId)","type":"POST","content":"Bonjour","createdAt":"2026-12-28T00:00:00.000Z",\
        "author":{"id":"a1","username":"awa"}\(mark.map { "," + $0 } ?? "")}
        """)
    }

    /// Les évènements arrivent par la file principale : un tour de plus les a tous livrés.
    private func drainMainQueue() async {
        await withCheckedContinuation { done in DispatchQueue.main.async { done.resume() } }
    }
}
