import XCTest
import SwiftUI
@testable import Meeshy
import MeeshySDK
import MeeshyUI

/// Verifies the routing decision in `AudioBubbleRouter`: a bubble routes to
/// the shared coordinator engine iff `coordinator.activeContext.attachmentId`
/// matches its own `attachmentId`. The decision is observable via the
/// `isActiveForTesting` accessor so tests don't need to render the view tree.
@MainActor
final class AudioBubbleRouterTests: XCTestCase {

    private func makeRouter(
        attachmentId: String,
        coordinator: ConversationAudioCoordinator,
        fileUrl: String? = nil,
        createdAt: Date = Date(),
        transcription: MessageTranscription? = nil,
        autoRevealTranscription: Bool = true,
        audioKind: AudioKind? = nil
    ) -> AudioBubbleRouter {
        let attachment = MeeshyMessageAttachment(
            id: attachmentId,
            messageId: nil,
            fileName: "\(attachmentId).m4a",
            originalName: "\(attachmentId).m4a",
            mimeType: "audio/mp4",
            fileSize: 1234,
            filePath: "",
            fileUrl: fileUrl ?? "https://cdn/\(attachmentId).m4a",
            duration: 5_000,
            uploadedBy: "sender",
            createdAt: createdAt,
            audioKind: audioKind
        )
        return AudioBubbleRouter(
            attachmentId: attachmentId,
            attachment: attachment,
            accentColorHex: "FF6B6B",
            transcription: transcription,
            autoRevealTranscription: autoRevealTranscription,
            onPlayRequest: {},
            coordinatorForTesting: coordinator
        )
    }

    func test_isActive_falseWhenActiveContextNil() {
        let engine = MockAudioPlaybackEngine()
        let coord = ConversationAudioCoordinator(engine: engine)
        let router = makeRouter(attachmentId: "a1", coordinator: coord)
        XCTAssertFalse(router.isActiveForTesting)
    }

    func test_isActive_falseWhenActiveContextDifferent() {
        let engine = MockAudioPlaybackEngine()
        let coord = ConversationAudioCoordinator(engine: engine)
        coord.test_setActiveContext(attachmentId: "a99")
        let router = makeRouter(attachmentId: "a1", coordinator: coord)
        XCTAssertFalse(router.isActiveForTesting)
    }

    func test_isActive_trueWhenActiveContextMatches() {
        let engine = MockAudioPlaybackEngine()
        let coord = ConversationAudioCoordinator(engine: engine)
        coord.test_setActiveContext(attachmentId: "a1")
        let router = makeRouter(attachmentId: "a1", coordinator: coord)
        XCTAssertTrue(router.isActiveForTesting)
    }

    func test_isActive_updatesWhenContextChanges() async {
        let engine = MockAudioPlaybackEngine()
        let coord = ConversationAudioCoordinator(engine: engine)
        let router = makeRouter(attachmentId: "a1", coordinator: coord)
        XCTAssertFalse(router.isActiveForTesting)

        coord.test_setActiveContext(attachmentId: "a1")
        await Task.yield()
        XCTAssertTrue(router.isActiveForTesting)
    }

    // MARK: - Storm #1 — re-render isolation from engine ticks

    /// The router subscribes to a derived publisher built from
    /// `coordinator.$activeContext.map { $0?.attachmentId == self.attachmentId
    /// }.removeDuplicates()`. Tick-rate publishers (currentTime, progress,
    /// isPlaying) MUST NOT flip the derived bool, since they don't change
    /// `activeContext`. This test validates the routing decision is stable
    /// across engine ticks — proxying the perf claim "20Hz ticks no longer
    /// reach the router body".
    func test_router_onlyReactsToActiveContextChanges_notEngineTicks() async {
        let engine = MockAudioPlaybackEngine()
        let coord = ConversationAudioCoordinator(engine: engine)
        let router = makeRouter(attachmentId: "a1", coordinator: coord)

        XCTAssertFalse(router.isActiveForTesting)

        // Simulating engine ticks: currentTime / progress / isPlaying all
        // flow through the coordinator's `@Published` properties via
        // `wireEngineForwarding`, but none of them mutate `activeContext`.
        // The derived bool must stay `false`.
        engine.currentTime = 0.5
        engine.progress = 0.1
        engine.isPlaying = true
        engine.currentTime = 1.0
        engine.progress = 0.2
        engine.currentTime = 1.5
        engine.progress = 0.3
        await Task.yield()
        XCTAssertFalse(router.isActiveForTesting,
                       "engine tick must NOT flip the router's active decision")

        // Genuine activeContext change — derived bool flips true.
        coord.test_setActiveContext(attachmentId: "a1")
        await Task.yield()
        XCTAssertTrue(router.isActiveForTesting,
                      "activeContext change MUST flip the router's active decision")

        // More ticks while active — still no flip back to false.
        engine.currentTime = 2.0
        engine.progress = 0.4
        engine.currentTime = 2.5
        engine.progress = 0.5
        await Task.yield()
        XCTAssertTrue(router.isActiveForTesting,
                      "engine tick while active must NOT flip back to inactive")
    }

    // MARK: - D-AUDIO-03 (#4950) — reserveTranscriptionHeight primitive

    /// `reserveTranscriptionHeight` is computed once, at `init`, from
    /// `AudioTranscriptionPending.shouldReserveHeight` — these tests prove the
    /// PRIMITIVE the router hands to `AudioPlayerView`, not the shimmer
    /// rendering itself (that lives in `AudioTranscriptionPendingTests`,
    /// MeeshySDK, alongside the pure rule).
    func test_reserveTranscriptionHeight_recentAudioWithoutTranscription_isTrue() {
        let engine = MockAudioPlaybackEngine()
        let coord = ConversationAudioCoordinator(engine: engine)
        let router = makeRouter(
            attachmentId: "a1",
            coordinator: coord,
            createdAt: Date(),
            transcription: nil
        )
        XCTAssertTrue(router.reserveTranscriptionHeight)
    }

    func test_reserveTranscriptionHeight_transcriptionAlreadyPresent_isFalse() {
        let engine = MockAudioPlaybackEngine()
        let coord = ConversationAudioCoordinator(engine: engine)
        let router = makeRouter(
            attachmentId: "a1",
            coordinator: coord,
            createdAt: Date(),
            transcription: MessageTranscription(attachmentId: "a1", text: "bonjour", language: "fr")
        )
        XCTAssertFalse(router.reserveTranscriptionHeight)
    }

    func test_reserveTranscriptionHeight_olderThanNominalTimeout_isFalse() {
        let engine = MockAudioPlaybackEngine()
        let coord = ConversationAudioCoordinator(engine: engine)
        let staleDate = Date().addingTimeInterval(-(AudioTranscriptionPending.nominalTimeout + 30))
        let router = makeRouter(
            attachmentId: "a1",
            coordinator: coord,
            createdAt: staleDate,
            transcription: nil
        )
        XCTAssertFalse(router.reserveTranscriptionHeight)
    }

    func test_reserveTranscriptionHeight_localOptimisticDraft_isFalse() {
        let engine = MockAudioPlaybackEngine()
        let coord = ConversationAudioCoordinator(engine: engine)
        let router = makeRouter(
            attachmentId: "a1",
            coordinator: coord,
            fileUrl: "file:///tmp/a1.m4a",
            createdAt: Date(),
            transcription: nil
        )
        XCTAssertFalse(router.reserveTranscriptionHeight)
    }

    /// #21938 — un squelette dure AU PLUS la fenêtre nominale : le router sait
    /// ce qu'il lui reste et le retire de lui-même, sans attendre qu'un parent
    /// le reconstruise.
    func test_reserveTranscriptionRemaining_freshAudio_isBoundedByTheNominalWindow() throws {
        let coord = ConversationAudioCoordinator(engine: MockAudioPlaybackEngine())
        let router = makeRouter(attachmentId: "a1", coordinator: coord, createdAt: Date().addingTimeInterval(-10), transcription: nil)
        let remaining = try XCTUnwrap(router.reserveTranscriptionRemaining)
        XCTAssertGreaterThan(remaining, 0)
        XCTAssertLessThanOrEqual(remaining, AudioTranscriptionPending.nominalTimeout - 10)
    }

    func test_reserveTranscriptionRemaining_oldAudio_isNil() {
        let coord = ConversationAudioCoordinator(engine: MockAudioPlaybackEngine())
        let router = makeRouter(attachmentId: "a1", coordinator: coord, createdAt: Date().addingTimeInterval(-3_600), transcription: nil)
        XCTAssertNil(router.reserveTranscriptionRemaining)
    }

    func test_router_dropsTheReservationWhenItsWindowCloses() throws {
        let source = try String(contentsOf: Self.routerSource, encoding: .utf8)
        XCTAssertTrue(source.contains("Task.sleep(for: .seconds(remaining))"), "le squelette tombe à la fin de la fenêtre")
        XCTAssertTrue(source.contains("reserveTranscriptionHeight && !reservationExpired"))
    }

    private static var routerSource: URL {
        URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Meeshy/Features/Main/Views/Bubble/AudioBubbleRouter.swift")
    }

    // MARK: - #4956 — autoRevealTranscription forwarding

    /// The router forwards `autoRevealTranscription` verbatim to
    /// `AudioPlayerView` (via `AudioBubbleContent`) — it is an OPAQUE
    /// parameter, resolved by the caller (`isMe || audio.autoTranscribeIncoming`).
    /// These tests only prove the primitive reaches the router unchanged;
    /// the CTA rendering itself lives in `AudioTranscriptionRevealTests`
    /// (MeeshySDK), alongside the pure rule.
    func test_autoRevealTranscription_defaultsToTrue() {
        let engine = MockAudioPlaybackEngine()
        let coord = ConversationAudioCoordinator(engine: engine)
        let router = makeRouter(attachmentId: "a1", coordinator: coord)
        XCTAssertTrue(router.autoRevealTranscription)
    }

    func test_autoRevealTranscription_forwardsExplicitFalse() {
        let engine = MockAudioPlaybackEngine()
        let coord = ConversationAudioCoordinator(engine: engine)
        let router = makeRouter(attachmentId: "a1", coordinator: coord, autoRevealTranscription: false)
        XCTAssertFalse(router.autoRevealTranscription)
    }

    // MARK: - #21889 : la tenue de la bulle

    func test_talkie_isProgressOnly_andAnimatesItsWave() {
        let coord = ConversationAudioCoordinator(engine: MockAudioPlaybackEngine())
        let router = makeRouter(attachmentId: "t1", coordinator: coord, audioKind: .talkie)
        XCTAssertTrue(router.progressOnly, "un talkie ne dit que son décompte, son pourcentage et sa durée")
        XCTAssertTrue(router.animatesWaveWithLevel, "un talkie anime son onde sur le son joué")
    }

    func test_voiceAndUndeclared_keepTheFullPlayer() {
        let coord = ConversationAudioCoordinator(engine: MockAudioPlaybackEngine())
        for kind in [AudioKind.voice, .voicemail, .file, nil] {
            let router = makeRouter(attachmentId: "v1", coordinator: coord, audioKind: kind)
            XCTAssertFalse(router.progressOnly, "\(String(describing: kind))")
            XCTAssertFalse(router.animatesWaveWithLevel, "\(String(describing: kind))")
        }
    }

    func test_bubbleAudio_neverDrawsItsOwnFrame() {
        XCTAssertFalse(AudioBubbleRouter.framed, "le cadre de la bulle suffit ; en script et en focal, aucun cadre")
    }
}
