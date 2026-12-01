import XCTest
@testable import Meeshy

@MainActor
final class AudioRecorderManagerTests: XCTestCase {

    private func makeSUT() -> AudioRecorderManager {
        AudioRecorderManager()
    }

    // MARK: - Initial State

    func test_init_isRecordingIsFalse() {
        let sut = makeSUT()
        XCTAssertFalse(sut.isRecording)
    }

    func test_init_durationIsZero() {
        let sut = makeSUT()
        XCTAssertEqual(sut.duration, 0)
    }

    func test_init_recordedFileURLIsNil() {
        let sut = makeSUT()
        XCTAssertNil(sut.recordedFileURL)
    }

    func test_init_audioLevelsHas15Elements() {
        let sut = makeSUT()
        XCTAssertEqual(sut.audioLevels.count, 15)
    }

    func test_init_audioLevelsAreAllZero() {
        let sut = makeSUT()
        XCTAssertTrue(sut.audioLevels.allSatisfy { $0 == 0 })
    }

    // MARK: - Stop Recording without starting

    func test_stopRecording_withoutStarting_returnsNil() {
        let sut = makeSUT()
        let url = sut.stopRecording()
        XCTAssertNil(url)
    }

    func test_stopRecording_withoutStarting_isRecordingRemainsFalse() {
        let sut = makeSUT()
        _ = sut.stopRecording()
        XCTAssertFalse(sut.isRecording)
    }

    // MARK: - Cancel Recording without starting

    func test_cancelRecording_withoutStarting_doesNotCrash() {
        let sut = makeSUT()
        sut.cancelRecording()
        XCTAssertFalse(sut.isRecording)
    }

    func test_cancelRecording_resetsRecordedFileURL() {
        let sut = makeSUT()
        sut.cancelRecording()
        XCTAssertNil(sut.recordedFileURL)
    }

    func test_cancelRecording_resetsDurationToZero() {
        let sut = makeSUT()
        sut.cancelRecording()
        XCTAssertEqual(sut.duration, 0)
    }

    func test_cancelRecording_resetsAudioLevelsToZero() {
        let sut = makeSUT()
        sut.cancelRecording()
        XCTAssertEqual(sut.audioLevels.count, 15)
        XCTAssertTrue(sut.audioLevels.allSatisfy { $0 == 0 })
    }

    // MARK: - Cancel is idempotent

    func test_cancelRecording_calledMultipleTimes_doesNotCrash() {
        let sut = makeSUT()
        sut.cancelRecording()
        sut.cancelRecording()
        sut.cancelRecording()
        XCTAssertFalse(sut.isRecording)
        XCTAssertNil(sut.recordedFileURL)
    }

    // MARK: - Stop then Cancel sequence

    func test_stopThenCancel_doesNotCrash() {
        let sut = makeSUT()
        _ = sut.stopRecording()
        sut.cancelRecording()
        XCTAssertFalse(sut.isRecording)
        XCTAssertNil(sut.recordedFileURL)
    }

    // MARK: - A3 — Audio session cleanup on failure

    /// Idempotency contract: the helper must be safe to call when no
    /// session is active (no-op) and must not throw. Pinning this lets
    /// `startRecording`'s catch path call it without `try?` boilerplate.
    func test_deactivateAudioSessionAfterFailure_isIdempotent() {
        let sut = makeSUT()
        sut.deactivateAudioSessionAfterFailure()
        sut.deactivateAudioSessionAfterFailure()
        sut.deactivateAudioSessionAfterFailure()
        // No crash, no precondition. The OS no-ops if nothing is active.
        XCTAssertFalse(sut.isRecording)
    }

    /// Regression guard: the helper is referenced by the AVAudioRecorder
    /// init failure path. If someone removes the call from `startRecording`,
    /// the test below ensures the helper still exists (compile-time pin).
    func test_deactivateAudioSessionAfterFailure_isCallable() {
        let sut = makeSUT()
        // Method is internal; simply being able to call it = invariant holds.
        sut.deactivateAudioSessionAfterFailure()
        XCTAssertFalse(sut.isRecording)
    }

    // MARK: - Un appel arrête l'enregistrement

    /// Au début d'un appel, seuls les lecteurs s'arrêtaient : un vocal en cours
    /// d'enregistrement capturait l'appel (arrivé par le socket, au premier plan,
    /// sans interruption système) et disputait le micro à WebRTC.
    func test_callStart_stopsTheRecordersToo() throws {
        let source = try AppSourceGuard.unit("Meeshy/Features/Call/Services/CallManager.swift")
        let start = try XCTUnwrap(source.range(of: "if active && !oldValue.isActive {"))
        let block = String(source[start.upperBound...].prefix(900))
        XCTAssertTrue(block.contains("RecorderCallGuard.shared.stopAllForCall()"))
    }

    func test_startRecording_registersWithTheCallGuard() throws {
        let source = try AppSourceGuard.unit("Meeshy/Features/Main/Services/AudioRecorderManager.swift")
        XCTAssertTrue(source.contains("RecorderCallGuard.shared.register(self)"))
    }

    /// #9887 — le niveau suit un lien d'affichage, qui ne tire pas en
    /// arrière-plan : un vocal arrêté depuis l'îlot gardait la durée du
    /// dernier écran (et tombait sous la durée minimale). La durée se relève
    /// à l'arrêt, avant que `stop()` ne remette `currentTime` à zéro.
    func test_stop_readsTheRecorderTimeBeforeStopping() throws {
        let source = try AppSourceGuard.unit("Meeshy/Features/Main/Services/AudioRecorderManager.swift")
        for (opening, stop) in [("func stopRecording() -> URL? {", "recorder?.stop()"), ("func stopForCall() {", "recorder.stop()")] {
            let start = try XCTUnwrap(source.range(of: opening), opening)
            let body = String(source[start.upperBound...].prefix(600))
            let read = try XCTUnwrap(body.range(of: "duration = recorder.currentTime"), "\(opening) relève la durée")
            let stopped = try XCTUnwrap(body.range(of: stop), opening)
            XCTAssertLessThan(read.lowerBound, stopped.lowerBound, "\(opening) relève la durée avant l'arrêt")
        }
    }

    /// #9887 — en arrière-plan, l'îlot est le seul écran : il relève lui-même
    /// le niveau, sinon son vumètre restait figé sur le dernier niveau vu.
    func test_liveActivity_metersTheRecorderWhileTheAppIsOffScreen() throws {
        let source = try AppSourceGuard.unit("Meeshy/Features/LiveActivity/VoiceRecordingLiveActivityCoordinator.swift")
        let start = try XCTUnwrap(source.range(of: "private func meterOffScreen() {"))
        let body = String(source[start.upperBound...].prefix(300))
        XCTAssertTrue(body.contains("UIApplication.shared.applicationState != .active"))
        XCTAssertTrue(body.contains("session?.recorder?.updateMetering()"))
        XCTAssertTrue(source.contains(".sink { [weak self] _ in self?.meterOffScreen() }"))
    }

    /// #21184 — le vocal du fil s'arrête à 75 s et rejoint le plateau, prêt à
    /// envoyer, réécouter ou jeter ; le plafond se pose aussi au matériel, pour
    /// qu'une prise suivie depuis l'îlot s'arrête à l'heure.
    func test_conversationVoice_isCappedAndLandsInTheTray() throws {
        let handlers = try AppSourceGuard.unit("Meeshy/Features/Main/Views/ConversationView+AttachmentHandlers.swift")
        XCTAssertTrue(handlers.contains(
            "recorder.configure(settings: .voiceMessage, onMaxDurationReached: { _ = stopRecordingToAttachment() })"))
        let manager = try AppSourceGuard.unit("Meeshy/Features/Main/Services/AudioRecorderManager.swift")
        XCTAssertTrue(manager.contains("recorder.record(forDuration: limit)"), "le plafond tient en arrière-plan")
        XCTAssertTrue(manager.contains("CaptureCountdown.of(elapsed: duration, limit: settings.maxDuration) != .reached"))
        let composer = try AppSourceGuard.unit("Meeshy/Features/Main/Views/ConversationView+Composer.swift")
        XCTAssertTrue(composer.contains("recordingLimit: CaptureLimits.voiceRecordingMax"), "la barre montre le compte à rebours")
    }

    func test_configureWithoutCap_neverReachesALimit() {
        let sut = makeSUT()
        var reached = 0
        sut.configure(settings: .standard, onMaxDurationReached: { reached += 1 })

        sut.updateMetering()

        XCTAssertEqual(reached, 0)
    }

    /// #21184 — le rappel du plafond tient la vue de la conversation : la prise close, il se relâche, sinon
    /// l'enregistreur gardait la conversation quittée en mémoire jusqu'au vocal suivant.
    func test_stopAndCancel_releaseTheLimitCallback() {
        final class Witness {}
        for close in [{ (sut: AudioRecorderManager) in _ = sut.stopRecording() }, { $0.cancelRecording() }] {
            let sut = makeSUT()
            var witness: Witness? = Witness()
            weak var released = witness
            sut.configure(settings: .voiceMessage, onMaxDurationReached: { [witness] in _ = witness })
            witness = nil
            XCTAssertNotNil(released, "le rappel tient la vue tant que la prise est ouverte")

            close(sut)

            XCTAssertNil(released, "la prise close relâche le rappel du plafond")
        }
    }

    func test_stopForCall_whenIdle_keepsTheRecorderIdle() {
        let sut = makeSUT()
        sut.stopForCall()
        XCTAssertFalse(sut.isRecording)
        XCTAssertNil(sut.recordedFileURL)
    }

    /// Cycle 4 — un second démarrage pendant une prise écrasait le recorder en
    /// cours (fichier orphelin, micro tenu) ou relançait une demande de
    /// permission : il ne fait plus rien.
    func test_startRecording_whileAlreadyRecording_startsNothing() {
        let sut = makeSUT()
        sut.isRecording = true

        sut.startRecording()

        XCTAssertNil(sut.recordedFileURL, "aucune seconde prise")
        XCTAssertFalse(sut.awaitsMicrophonePermission, "aucune demande de permission")
        sut.isRecording = false
    }

    /// Cycle 4 (iPad) — la vue conversation démontée par la mise en page
    /// (panneau, fenêtre redimensionnée) jetait le vocal en cours. Il rejoint
    /// le plateau AVANT que le brouillon ne soit persisté.
    func test_conversationDisappearing_keepsTheRecordingInTheTray() throws {
        let source = try AppSourceGuard.unit("Meeshy/Features/Main/Views/ConversationView.swift")
        let start = try XCTUnwrap(source.range(of: "private func conversationDidDisappear() {\n        composerText.flushPendingChange()"))
        let block = String(source[start.upperBound...].prefix(2_500))
        let keep = try XCTUnwrap(block.range(of: "if audioRecorder.isRecording { _ = stopRecordingToAttachment() }"))
        let persist = try XCTUnwrap(block.range(of: "persistDraftAttachmentsForBackground()"))
        XCTAssertLessThan(keep.lowerBound, persist.lowerBound, "le vocal rejoint le plateau avant la persistance du brouillon")
        XCTAssertFalse(block.contains("audioRecorder.cancelRecording()"), "le démontage ne jette plus le vocal")
    }
}

/// **Démarrer un vocal ne gèle plus l'écran** (#18489) : `record()` part hors du
/// fil principal, et l'enregistreur revenu se juge sur la tentative courante.
final class RecorderStartOutcomeTests: XCTestCase {

    func test_sameAttempt_andStarted_isLive() {
        XCTAssertEqual(RecorderStartOutcome.resolve(attemptAtStart: 3, attemptNow: 3, started: true), .live)
    }

    func test_sameAttempt_notStarted_isFailed() {
        XCTAssertEqual(RecorderStartOutcome.resolve(attemptAtStart: 3, attemptNow: 3, started: false), .failed)
    }

    func test_attemptMovedOn_isStale_whetherStartedOrNot() {
        XCTAssertEqual(RecorderStartOutcome.resolve(attemptAtStart: 3, attemptNow: 4, started: true), .stale,
                       "un arrêt pendant le démarrage l'emporte : ce qui a démarré s'arrête")
        XCTAssertEqual(RecorderStartOutcome.resolve(attemptAtStart: 3, attemptNow: 4, started: false), .stale)
    }

    /// Garde de source : le matériel audio ne démarre que sur la file dédiée.
    func test_recordStartsOnTheDedicatedQueue_neverInline() throws {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Meeshy/Features/Main/Services/AudioRecorderManager.swift")
        let code = AppSourceGuard.stripComments(try String(contentsOf: url, encoding: .utf8))
        XCTAssertFalse(code.contains("recorder?.record()"), "record() ne part plus du fil principal (#18489)")
        XCTAssertTrue(code.contains("Self.startQueue.async"), "le démarrage passe par la file dédiée")
        XCTAssertTrue(code.contains("$0.prepareToRecord() && Self.record($0, upTo: limit)"), "préparation et départ ensemble, hors du fil principal")
        XCTAssertTrue(code.contains("RecorderStartOutcome.resolve("), "le retour se juge par la loi de tentative")
    }
}
