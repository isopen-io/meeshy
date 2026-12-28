import XCTest
import MeeshySDK
@testable import Meeshy

/// #22821 — l'auteur permet de garder le rendu : dans ⋯ du composer, éteinte par défaut, et à l'édition.
@MainActor
final class KeepingPermissionChoiceTests: XCTestCase {

    private func draft(_ format: ComposerFormat) -> ComposerDocumentDraft {
        ComposerDocumentDraft.document(
            format: format, forcePlainPost: false, text: "bonjour", visibility: .public, visibilityUserIds: [],
            repostOfId: nil, localMedia: [], location: nil, discoverabilityPrecision: nil, originalLanguage: nil,
            mobileTranscription: nil, references: [], storyEffects: nil, mediaCaptions: [:], mediaAlts: [:],
            mediaObjectIds: [:], allowSoundExtraction: nil
        )
    }

    // MARK: - Composer

    func test_theChoice_isOfferedOnlyWhenCreatingAWorkWithAScene() {
        for format in [ComposerFormat.post, .reel, .story] {
            XCTAssertTrue(ComposerKeepingPermission.isOffered(format: format, origin: .feedComposer, isServed: true))
        }
        XCTAssertFalse(ComposerKeepingPermission.isOffered(format: .status, origin: .feedComposer, isServed: true))
        XCTAssertFalse(ComposerKeepingPermission.isOffered(format: .post, origin: .edit(postId: "p", documentFormat: .post), isServed: true))
        XCTAssertFalse(ComposerKeepingPermission.isOffered(format: .post, origin: .repost(ofPostId: "p", sourceFormat: .post), isServed: true))
    }

    func test_theMenu_servesItAfterTheComments_andOnlyWhenOffered() {
        var context = ComposerMoreMenuPolicy.Context(addsSlides: false, backgroundMedia: nil, offeredDoors: [.hashtag],
                                                     overflow: [], offersSoundReuse: true, offersCommentSettings: true)
        XCTAssertFalse(ComposerMoreMenuPolicy.entries(context).contains(.allowKeeping))

        context.offersKeepingPermission = true

        XCTAssertEqual(Array(ComposerMoreMenuPolicy.entries(context).suffix(2)), [.commentsOff, .allowKeeping])
    }

    func test_theDraft_isRefusedByDefault_andFollowsTheChoice() {
        XCTAssertFalse(draft(.post).allowKeeping)
        XCTAssertFalse(draft(.post).allowingKeeping(false).allowKeeping)
        XCTAssertTrue(draft(.reel).allowingKeeping(true).allowKeeping)
        XCTAssertFalse(draft(.status).allowingKeeping(true).allowKeeping)
    }

    func test_theQueuedRow_carriesThePermission_andNothingWhenRefused() async {
        let queue = MockOfflineQueue()

        _ = await ComposerDocumentDurablePublisher.publish(draft(.post).allowingKeeping(true), queue: queue, isOffline: false)
        _ = await ComposerDocumentDurablePublisher.publish(draft(.post), queue: queue, isOffline: false)

        XCTAssertEqual(queue.enqueuePostMediaCalls.map(\.allowKeeping), [true, nil])
    }

    func test_theStoryLoad_keepsThePermissionWhenItAlsoLeavesAsAReel() {
        XCTAssertNil(ComposerMediaAccessibility.empty.allowKeeping)
        XCTAssertNil(ComposerMediaAccessibility.empty.allowingKeeping(false).allowKeeping)

        let load = ComposerMediaAccessibility.empty.allowingKeeping(true).carryingAlsoAsReel(true)

        XCTAssertEqual(load.allowKeeping, true)
        XCTAssertTrue(load.alsoAsReel)
    }

    // MARK: - Édition

    func test_set_isOptimistic_andKeepsTheWrittenState() async {
        let service = MockPostService()
        service.setAllowKeepingResult = .success(false)
        let permission = KeepingPermission(service: service, refused: { XCTFail("aucun refus") })
        XCTAssertTrue(permission.isAllowed("p1", served: true))

        await permission.set(true, on: "p1")

        XCTAssertEqual(service.setAllowKeepingCalls.map(\.allowed), [true])
        XCTAssertFalse(permission.isAllowed("p1", served: true), "l'état écrit fait foi")
    }

    func test_set_whenRefused_putsTheServedStateBack_andSaysIt() async {
        let service = MockPostService()
        service.setAllowKeepingResult = .failure(MeeshyError.forbidden(reason: nil, body: nil))
        var refusals = 0
        let permission = KeepingPermission(service: service, refused: { refusals += 1 })

        await permission.set(true, on: "p1")

        XCTAssertFalse(permission.isAllowed("p1", served: false))
        XCTAssertEqual(refusals, 1)
    }

    /// Deux appuis rapides : la réponse du premier arrive après le second geste, qui reste celui qui compte.
    func test_set_twice_theOlderAnswerNeverUndoesTheLatestGesture() async {
        let service = MockPostService()
        let (firstAnswer, answerFirst) = AsyncStream<Void>.makeStream()
        let (firstSent, sendFirst) = AsyncStream<Void>.makeStream()
        service.beforeSetAllowKeepingAnswers = { allowed in
            guard allowed else { return }
            sendFirst.finish()
            for await _ in firstAnswer {}
        }
        let permission = KeepingPermission(service: service, refused: { XCTFail("aucun refus") })

        let first = Task { await permission.set(true, on: "p1") }
        for await _ in firstSent {}
        let second = Task { await permission.set(false, on: "p1") }
        while permission.isAllowed("p1", served: true) { await Task.yield() }
        answerFirst.finish()
        await first.value
        XCTAssertFalse(permission.isAllowed("p1", served: true), "la première réponse ne touche plus à l'état")
        await second.value

        XCTAssertEqual(service.setAllowKeepingCalls.map(\.allowed), [true, false])
        XCTAssertFalse(permission.isAllowed("p1", served: true))
    }

    /// L'écran qui part pendant l'écriture n'annule que son attente : l'état affiché reste celui de la passerelle.
    func test_set_whenItsScreenGoesAway_keepsWhatTheGatewayWrote() async {
        let service = MockPostService()
        let (answer, giveAnswer) = AsyncStream<Void>.makeStream()
        let (sent, send) = AsyncStream<Void>.makeStream()
        service.beforeSetAllowKeepingAnswers = { _ in
            send.finish()
            for await _ in answer {}
            XCTAssertFalse(Task.isCancelled, "l'écriture survit à l'écran")
        }
        service.setAllowKeepingResult = .success(true)
        let permission = KeepingPermission(service: service, refused: { XCTFail("aucun refus") })

        let screen = Task { await permission.set(false, on: "p1") }
        for await _ in sent {}
        screen.cancel()
        giveAnswer.finish()
        await screen.value

        XCTAssertTrue(permission.isAllowed("p1", served: true), "« interdit » ne reste pas affiché quand la passerelle permet")
    }

    /// Le dernier geste refusé rend ce que la passerelle avait ÉCRIT, pas ce qui avait seulement été touché.
    func test_set_twice_whenBothAreRefused_putsTheServedStateBack_andSaysItOnce() async {
        let service = MockPostService()
        service.setAllowKeepingResult = .failure(MeeshyError.forbidden(reason: nil, body: nil))
        let (firstAnswer, answerFirst) = AsyncStream<Void>.makeStream()
        let (firstSent, sendFirst) = AsyncStream<Void>.makeStream()
        service.beforeSetAllowKeepingAnswers = { allowed in
            guard allowed else { return }
            sendFirst.finish()
            for await _ in firstAnswer {}
        }
        var refusals = 0
        let permission = KeepingPermission(service: service, refused: { refusals += 1 })

        let first = Task { await permission.set(true, on: "p1") }
        for await _ in firstSent {}
        let second = Task { await permission.set(false, on: "p1") }
        while permission.isAllowed("p1", served: true) { await Task.yield() }
        answerFirst.finish()
        await first.value
        await second.value

        XCTAssertTrue(permission.written.isEmpty)
        XCTAssertEqual(refusals, 1)
    }

    func test_theMenuEntry_isOfferedToTheAuthorOfAComposedWorkOnly() {
        var scened = FeedPost(id: "p", author: "Moi", authorId: "moi", type: "POST", content: "x")
        XCTAssertFalse(KeepingPermission.isOffered(for: scened, viewerId: "moi", isServed: true), "un média sans scène se garde déjà tel quel")
        scened.storyEffects = StoryEffects()

        XCTAssertTrue(KeepingPermission.isOffered(for: scened, viewerId: "moi", isServed: true))
        XCTAssertFalse(KeepingPermission.isOffered(for: scened, viewerId: "autre", isServed: true))
        XCTAssertFalse(KeepingPermission.isOffered(for: scened, viewerId: nil, isServed: true))
        scened.copiesEphemeralSource = true
        XCTAssertFalse(KeepingPermission.isOffered(for: scened, viewerId: "moi", isServed: true))
    }

    /// Le réglage ne change plus rien à ce que les autres gardent (#26059) : il est absent partout, jamais sans effet.
    func test_theChoice_isAbsent_whileNothingObeysIt() {
        var mine = FeedPost(id: "p", author: "Moi", authorId: "moi", type: "POST", content: "x")
        mine.storyEffects = StoryEffects()

        XCTAssertFalse(KeepingPermission.isOffered(for: mine, viewerId: "moi"))
        XCTAssertFalse(ComposerKeepingPermission.isOffered(format: .story, origin: .feedComposer))
    }

    /// Android copie encore le rendu d'une œuvre qui le permet : l'accord déjà donné doit pouvoir se retirer d'ici.
    func test_aPermissionAlreadyGiven_staysInTheMenu_soItCanBeWithdrawn() {
        var mine = FeedPost(id: "p", author: "Moi", authorId: "moi", type: "POST", content: "x")
        mine.storyEffects = StoryEffects()
        mine.allowKeeping = true

        XCTAssertTrue(KeepingPermission.isOffered(for: mine, viewerId: "moi"))
        XCTAssertFalse(KeepingPermission.isOffered(for: mine, viewerId: "autre"))
    }

    func test_aDraftSavedWithThePermission_noLongerGivesItSilently() {
        XCTAssertFalse(ComposerKeepingPermission.restored(true))
        XCTAssertTrue(ComposerKeepingPermission.restored(true, isServed: true))
        XCTAssertFalse(ComposerKeepingPermission.restored(false, isServed: true))
    }

    func test_theStoryMenu_offersItOnlyWhenAsked() {
        let offered = StoryOptionsMenuPlan.resolve(hasStory: true, isOwnStory: true, hasAudioTranscript: false,
                                                   canCompose: false, canToggleComments: true, setsKeeping: true)
        let silent = StoryOptionsMenuPlan.resolve(hasStory: true, isOwnStory: true, hasAudioTranscript: false, canCompose: false)

        XCTAssertTrue(offered.sections.contains([.commentSettings, .keepingPermission, .delete]))
        XCTAssertFalse(silent.entries.contains(.keepingPermission))
    }
}
