import XCTest
import MeeshySDK
import MeeshyUI
@testable import Meeshy

@MainActor
final class FeedbackToastManagerTests: XCTestCase {

    // FeedbackToastManager is a singleton with @MainActor. We test the public API
    // using the shared instance and clean up after each test.

    override func setUp() async throws {
        await MainActor.run {
            FeedbackToastManager.shared.dismiss()
            // Defensive: drain any crash diagnostics another test wrote to
            // disk via `CrashDiagnosticsManager.writeSync`. Without this, a
            // sibling test that boots `MeeshyApp.surfaceCrashReports` would
            // pop a toast mid-`Task.sleep` in
            // `test_show_autoDismissesAfterDelay`, and the assertion that
            // expects `currentToast == nil` after the dismiss delay would
            // see the polluting "Exception precedent" toast instead.
            _ = CrashDiagnosticsManager.shared.consumePending()
        }
    }

    override func tearDown() async throws {
        await MainActor.run {
            FeedbackToastManager.shared.dismiss()
        }
    }

    // MARK: - L'issue d'un geste adressé à quelqu'un (#25932)

    func test_outcomePill_sentAndRefused_goToTheToast() {
        let toasts = MockFeedbackToast()
        GestureOutcomePill.show("Demande envoyée", succeeded: true, toasts: toasts)
        GestureOutcomePill.show("Déjà demandé", succeeded: false, toasts: toasts)
        XCTAssertEqual(toasts.successMessages, ["Demande envoyée"])
        XCTAssertEqual(toasts.errorMessages, ["Déjà demandé"])
    }

    func test_outcomePill_battery_saysTheRequestOrTheRefusal() {
        let toasts = MockFeedbackToast()
        GestureOutcomePill.show(BatteryAskOutcome.tooSoon, toasts: toasts)
        XCTAssertEqual(toasts.errorMessages, [BatteryAskWording.notice(for: .tooSoon)].compactMap { $0 })
        XCTAssertTrue(toasts.successMessages.isEmpty)
    }

    func test_pillWindow_sitsAboveSheets_belowTheTalkieAndTheCall() {
        XCTAssertGreaterThan(FeedbackToastWindowPresenter.windowLevel, .normal)
        XCTAssertLessThan(FeedbackToastWindowPresenter.windowLevel, TalkieBannerPresenter.windowLevel)
        XCTAssertLessThan(FeedbackToastWindowPresenter.windowLevel, CallReturnPoint.windowLevel)
    }

    func test_pillWindow_livesOnlyAsLongAsTheToast() async {
        let sut = FeedbackToastWindowPresenter()
        sut.bind()
        XCTAssertFalse(sut.isWindowMounted, "aucune fenêtre au repos")
        FeedbackToastManager.shared.show("Envoyé")
        XCTAssertEqual(sut.isWindowMounted, DeviceLayout.activeWindowScene != nil)
        FeedbackToastManager.shared.dismiss()
        let deadline = Date().addingTimeInterval(5)
        while sut.isWindowMounted, Date() < deadline { await Task.yield() }
        XCTAssertFalse(sut.isWindowMounted)
    }

    /// Une limite ou un refus qui se corrige se lit en orange, jamais comme une panne (#26115).
    func test_showNotice_isOrange() {
        FeedbackToastManager.shared.showNotice("Plus de Bring aujourd’hui")
        XCTAssertEqual(FeedbackToastManager.shared.currentToast?.type, .warning)
    }

    /// Un simple rappel n'est pas un avertissement : il garde la couleur de l'information.
    func test_talkieHoldReminder_staysInformative() {
        TalkieHoldReminder.show(.live)
        XCTAssertEqual(FeedbackToastManager.shared.currentToast?.type, .info)
    }

    // MARK: - Un mot de passe ou un code refusé (#26115)

    /// Quatre chiffres faux sur le pavé d'une conversation : la pilule orange le dit, plus rien ne s'écrit sur le pavé.
    func test_wrongConversationCode_isSaidByTheOrangePill() async throws {
        let sheet = ConversationLockSheet(mode: .openConversation, conversationId: "zz-\(UUID().uuidString)",
                                          conversationName: "Awa", onSuccess: { XCTFail("un code faux n'ouvre rien") })
        let screen = RenderedScreen(sheet.environmentObject(ThemeManager.shared))
        defer { screen.dismount() }

        for digit in ["1", "2", "3", "4"] { XCTAssertTrue(screen.activate(labeled: digit), digit) }

        let toast = try XCTUnwrap(FeedbackToastManager.shared.currentToast)
        XCTAssertEqual(toast.type, .warning)
        XCTAssertEqual(toast.message, String(localized: "conversation.lock.error.codeIncorrect", defaultValue: "Code incorrect", bundle: .main))
        XCTAssertFalse(screen.activate(labeled: toast.message, borne: 0.2), "le refus ne s'écrit plus dans la feuille")
        try await Task.sleep(for: .milliseconds(600))
    }

    func test_passwordScreens_sayARefusalInThePill_notInThePage() throws {
        let views = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent().appendingPathComponent("Meeshy/Features")
        for path in ["Auth/Views/LoginView.swift", "Settings/Views/ChangePasswordView.swift",
                     "Settings/Views/TwoFactorSetupView.swift"] {
            let source = try String(contentsOf: views.appendingPathComponent(path), encoding: .utf8)
            XCTAssertTrue(source.contains("FeedbackToastManager.shared.showNotice("), path)
            for inline in ["Text(errorMessage)", "Text(codeError)", "Text(disableError)"] {
                XCTAssertFalse(source.contains(inline), "\(path) : \(inline)")
            }
        }
    }

    // MARK: - Show

    func test_show_setsCurrentToast() {
        let sut = FeedbackToastManager.shared
        sut.show("Test message")
        XCTAssertNotNil(sut.currentToast)
        XCTAssertEqual(sut.currentToast?.message, "Test message")
    }

    func test_show_defaultTypeIsSuccess() {
        let sut = FeedbackToastManager.shared
        sut.show("Success message")
        XCTAssertEqual(sut.currentToast?.type, .success)
    }

    func test_show_withErrorType_setsErrorToast() {
        let sut = FeedbackToastManager.shared
        sut.show("Error message", type: .error)
        XCTAssertEqual(sut.currentToast?.type, .error)
    }

    // MARK: - Show Error

    func test_showError_setsErrorType() {
        let sut = FeedbackToastManager.shared
        sut.showError("Something went wrong")
        XCTAssertNotNil(sut.currentToast)
        XCTAssertEqual(sut.currentToast?.type, .error)
        XCTAssertEqual(sut.currentToast?.message, "Something went wrong")
    }

    // MARK: - Show Success

    func test_showSuccess_setsSuccessType() {
        let sut = FeedbackToastManager.shared
        sut.showSuccess("Done!")
        XCTAssertNotNil(sut.currentToast)
        XCTAssertEqual(sut.currentToast?.type, .success)
        XCTAssertEqual(sut.currentToast?.message, "Done!")
    }

    // MARK: - Dismiss

    func test_dismiss_clearsCurrentToast() {
        let sut = FeedbackToastManager.shared
        sut.show("Test")
        sut.dismiss()
        XCTAssertNil(sut.currentToast)
    }

    // MARK: - Replacement

    func test_show_replacesExistingToast() {
        let sut = FeedbackToastManager.shared
        sut.show("First toast")
        let firstId = sut.currentToast?.id
        sut.show("Second toast")
        XCTAssertNotEqual(sut.currentToast?.id, firstId)
        XCTAssertEqual(sut.currentToast?.message, "Second toast")
    }

    // MARK: - Auto-Dismiss

    func test_show_autoDismissesAfterDelay() async {
        let sut = FeedbackToastManager.shared
        sut.show("Auto dismiss")

        XCTAssertNotNil(sut.currentToast)

        try? await Task.sleep(for: .milliseconds(3500))

        XCTAssertNil(sut.currentToast)
    }

    // MARK: - Notification

    func test_showToastNotification_nameIsCorrect() {
        XCTAssertEqual(
            FeedbackToastManager.showToastNotification,
            FeedbackToastCenter.notificationName
        )
    }

    // MARK: - Auto-dismiss delay (VoiceOver-aware, pure)

    func test_dismissDelay_standardToast_voiceOverOff_is3s() {
        XCTAssertEqual(
            FeedbackToastManager.dismissDelay(isTappable: false, voiceOverRunning: false),
            3_000_000_000
        )
    }

    func test_dismissDelay_tappableToast_voiceOverOff_is6s() {
        XCTAssertEqual(
            FeedbackToastManager.dismissDelay(isTappable: true, voiceOverRunning: false),
            6_000_000_000
        )
    }

    func test_dismissDelay_standardToast_voiceOverOn_extendsTo6s() {
        // VoiceOver users need time to hear the announcement + read the message.
        XCTAssertEqual(
            FeedbackToastManager.dismissDelay(isTappable: false, voiceOverRunning: true),
            6_000_000_000
        )
    }

    func test_dismissDelay_tappableToast_voiceOverOn_staysAtLeast6s() {
        XCTAssertEqual(
            FeedbackToastManager.dismissDelay(isTappable: true, voiceOverRunning: true),
            6_000_000_000
        )
    }

}
