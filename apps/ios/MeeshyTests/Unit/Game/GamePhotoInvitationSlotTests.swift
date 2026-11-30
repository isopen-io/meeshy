import XCTest
import MeeshySDK
@testable import Meeshy

/// L'invitation à immortaliser, à l'écran (#20818) : QUAND elle se lit et paraît (miroir de `photoAlertContextFree`,
/// `apps/web/src/lib/game-photo/alerts.ts`), ce qu'elle dit, et la lecture du jeu qui nourrit la file.
@MainActor
final class GamePhotoInvitationSlotTests: XCTestCase {

    private static let now = Date(timeIntervalSince1970: 1_792_670_400)

    @MainActor
    private final class Memories: PhotoAlertMemoryStoring {
        nonisolated deinit {}

        var stored: [String: PhotoAlertMemory] = [:]

        func memory(for userId: String) -> PhotoAlertMemory {
            stored[userId] ?? .empty
        }

        @discardableResult
        func store(_ memory: PhotoAlertMemory, for userId: String) -> Bool {
            stored[userId] = memory
            return true
        }
    }

    private final class FakeSource: PlayerBannerSourcing, @unchecked Sendable {
        var cachedBlock: GameBlock?
        private(set) var cachedCalls = 0
        private(set) var fetchCalls = 0

        func cached() async -> GameBlock? {
            cachedCalls += 1
            return cachedBlock
        }

        func fetch() async -> GameBlock? {
            fetchCalls += 1
            return nil
        }
    }

    private func makeInvitations(memories: Memories = Memories()) -> GamePhotoInvitations {
        let notebook = MockGamePhotoNotebook()
        return GamePhotoInvitations(
            memories: memories,
            notebook: { _ in notebook },
            acknowledge: { _ in },
            now: { GamePhotoInvitationSlotTests.now },
            sessionStartedAt: GamePhotoInvitationSlotTests.now.addingTimeInterval(-3600)
        )
    }

    /// Une Flamme de 6 jours posée, puis une Flamme de 7 constatée : l'invitation de `userId` attend un geste.
    private func pending(for userId: String = "u1", in invitations: GamePhotoInvitations) async -> PendingPhotoInvitation? {
        await invitations.observe(userId: userId, standing: PhotoCatchUpStanding(flameRecord: 6), photo: nil)
        await invitations.observe(userId: userId, standing: PhotoCatchUpStanding(flameRecord: 7), photo: nil)
        return invitations.pending
    }

    private func free(
        hosted: Bool = true, callLive: Bool = false, composerOrStoryOpen: Bool = false,
        onboarding: Bool = false, momentOnScreen: Bool = false
    ) -> GamePhotoInvitationGate.Context {
        GamePhotoInvitationGate.Context(hosted: hosted, callLive: callLive, composerOrStoryOpen: composerOrStoryOpen,
                                        onboarding: onboarding, momentOnScreen: momentOnScreen)
    }

    // MARK: - Ce qui se lit

    func test_reads_aSignedInAccountThatOffersPhotos_readsTheGame() {
        XCTAssertTrue(GamePhotoInvitationGate.reads(userId: "u1", offersPhotos: true))
    }

    func test_reads_hiddenGameOrCelebrationsOff_readsNothing() {
        XCTAssertFalse(GamePhotoInvitationGate.reads(userId: "u1", offersPhotos: false))
    }

    func test_reads_noAccount_readsNothing() {
        XCTAssertFalse(GamePhotoInvitationGate.reads(userId: nil, offersPhotos: true))
        XCTAssertFalse(GamePhotoInvitationGate.reads(userId: "", offersPhotos: true))
    }

    // MARK: - Quand elle paraît

    func test_isFree_aMainScreenWithNothingOnTop_isFree() {
        XCTAssertTrue(GamePhotoInvitationGate.isFree(free()))
    }

    func test_isFree_aCallTheComposerAStoryProgressionTheOnboardingOrACelebration_holdTheInvitation() {
        XCTAssertFalse(GamePhotoInvitationGate.isFree(free(hosted: false)), "Progression, un fil, une page du jeu")
        XCTAssertFalse(GamePhotoInvitationGate.isFree(free(callLive: true)), "en appel")
        XCTAssertFalse(GamePhotoInvitationGate.isFree(free(composerOrStoryOpen: true)), "au composer ou en story")
        XCTAssertFalse(GamePhotoInvitationGate.isFree(free(onboarding: true)), "pendant l'onboarding")
        XCTAssertFalse(GamePhotoInvitationGate.isFree(free(momentOnScreen: true)), "sous une célébration")
    }

    func test_shown_theInvitationOfTheSignedInAccountOnAFreeScreen_isShown() async {
        let invitations = makeInvitations()
        let invitation = await pending(in: invitations)

        let shown = GamePhotoInvitationGate.shown(invitation, userId: "u1", reads: true, context: free())

        XCTAssertEqual(shown?.announce.id, "flame:7")
    }

    func test_shown_anotherAccountsInvitation_isNeverShown() async {
        let invitations = makeInvitations()
        let invitation = await pending(in: invitations)

        XCTAssertNil(GamePhotoInvitationGate.shown(invitation, userId: "u2", reads: true, context: free()))
    }

    func test_shown_whileTheScreenIsBusyOrTheGameUnread_waitsInTheQueue() async {
        let invitations = makeInvitations()
        let invitation = await pending(in: invitations)

        XCTAssertNil(GamePhotoInvitationGate.shown(invitation, userId: "u1", reads: true, context: free(callLive: true)))
        XCTAssertNil(GamePhotoInvitationGate.shown(invitation, userId: "u1", reads: false, context: free()))
        XCTAssertNotNil(invitations.pending, "l'étape attend : rien n'est consommé ni accusé")
    }

    func test_bannerSeconds_matchTheWeb() {
        XCTAssertEqual(GamePhotoInvitationGate.bannerSeconds, 8, "PHOTO_ALERT_BANNER_MS = 8 000")
    }

    // MARK: - Ce qu'elle dit

    func test_resume_theStepProposedIsTheOneAnnounced_saysNothing() async {
        let invitations = makeInvitations()
        let invitation = await pending(in: invitations)

        XCTAssertNotNil(invitation)
        if let invitation { XCTAssertNil(GamePhotoInvitationCopy.resume(invitation)) }
    }

    func test_resume_anotherStepProposed_namesIt() throws {
        let announce = try XCTUnwrap(GamePhotoInvitations.moment("flame:30", standing: PhotoCatchUpStanding(flameRecord: 30)))
        let propose = try XCTUnwrap(GamePhotoInvitations.moment("flame:7", standing: PhotoCatchUpStanding(flameRecord: 30)))
        let alert = PhotoAlert(announce: announce.id, propose: propose.id, reached: [announce.id])
        let invitation = PendingPhotoInvitation(userId: "u1", announce: announce, propose: propose, alert: alert)

        let resume = try XCTUnwrap(GamePhotoInvitationCopy.resume(invitation))

        XCTAssertTrue(resume.contains(propose.title), "la phrase de reprise nomme l'étape proposée : \(resume)")
    }

    func test_accessibility_namesTheKickerAndTheTitle() async {
        let invitations = makeInvitations()
        let invitation = await pending(in: invitations)

        let label = invitation.map { GamePhotoInvitationCopy.accessibility($0.announce) } ?? ""

        XCTAssertTrue(label.contains(invitation?.announce.kicker ?? "∅"))
        XCTAssertTrue(label.contains(invitation?.announce.title ?? "∅"))
    }

    // MARK: - Un changement de compte

    func test_forget_anotherAccount_removesItsInvitation() async {
        let invitations = makeInvitations()
        _ = await pending(for: "u1", in: invitations)

        invitations.forget(otherThan: "u2")

        XCTAssertNil(invitations.pending)
    }

    func test_forget_theSameAccount_keepsItsInvitation() async {
        let invitations = makeInvitations()
        _ = await pending(for: "u1", in: invitations)

        invitations.forget(otherThan: "u1")

        XCTAssertEqual(invitations.pending?.userId, "u1")
    }

    func test_forget_noAccount_removesEveryInvitation() async {
        let invitations = makeInvitations()
        _ = await pending(for: "u1", in: invitations)

        invitations.forget(otherThan: nil)

        XCTAssertNil(invitations.pending)
    }

    // MARK: - La lecture du jeu

    func test_activate_aSignedInAccount_feedsTheQueueFromTheCache_withoutAnyRequest() async {
        let memories = Memories()
        let invitations = makeInvitations(memories: memories)
        let source = FakeSource()
        source.cachedBlock = GameFixture.game()
        let feed = GamePhotoInvitationFeed(invitations: invitations, source: { _ in source })

        await feed.activate(userId: "u1")

        XCTAssertNotNil(memories.stored["u1"], "la première lecture pose la situation du compte")
        XCTAssertEqual(source.fetchCalls, 0, "l'invitation ne lance aucune requête : elle lit le cache")
    }

    func test_activate_noAccount_readsNothing_andRemovesTheHeldInvitation() async {
        let memories = Memories()
        let invitations = makeInvitations(memories: memories)
        _ = await pending(for: "u1", in: invitations)
        let source = FakeSource()
        source.cachedBlock = GameFixture.game()
        let feed = GamePhotoInvitationFeed(invitations: invitations, source: { _ in source })

        await feed.activate(userId: nil)

        XCTAssertEqual(source.cachedCalls, 0)
        XCTAssertNil(invitations.pending)
    }

    func test_activate_anotherAccount_removesTheFirstAccountsInvitation() async {
        let invitations = makeInvitations()
        _ = await pending(for: "u1", in: invitations)
        let source = FakeSource()
        let feed = GamePhotoInvitationFeed(invitations: invitations, source: { _ in source })

        await feed.activate(userId: "u2")

        XCTAssertNil(invitations.pending)
    }
}
