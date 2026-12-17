import XCTest
import UserNotifications
@testable import Meeshy

/// #24226 (partie 2) — app en arrière-plan pendant l'appel : la demande d'enregistrement arrive en notification,
/// avec Accepter et Refuser. Fail-closed : une action ne répond qu'à la demande EN COURS, jamais à une autre.
@MainActor
final class CallRecordingConsentNotifierTests: XCTestCase {

    private final class SpyPoster: CallRecordingConsentNotificationPosting {
        var posted: [(id: String, body: String, recordingId: String)] = []
        var removed: [String] = []
        func post(id: String, title: String, body: String, recordingId: String) { posted.append((id, body, recordingId)) }
        func remove(id: String) { removed.append(id) }
    }

    private func pending(_ rid: String = "r1", mustAnswer: Bool = true) -> CallRecordingPhase {
        .pending(callId: "c", recordingId: rid, requesterId: "u-karim", mine: false, mustAnswer: mustAnswer)
    }

    private func notifier(active: Bool, poster: SpyPoster) -> CallRecordingConsentNotifier {
        CallRecordingConsentNotifier(poster: poster, isAppActive: { active })
    }

    func test_inBackground_theQuestionIsPostedOnce_withTheAskSentence() {
        let poster = SpyPoster()
        let sut = notifier(active: false, poster: poster)
        sut.update(phase: pending(), kind: .video, requesterName: "Karim")
        sut.update(phase: pending(), kind: .video, requesterName: "Karim")
        XCTAssertEqual(poster.posted.count, 1)
        XCTAssertEqual(poster.posted.first?.body, CallRecordingCopy.ask(name: "Karim", kind: .video))
        XCTAssertEqual(poster.posted.first?.recordingId, "r1")
        XCTAssertEqual(poster.posted.first?.id, CallRecordingConsentNotification.requestId(recordingId: "r1"))
    }

    func test_inForeground_nothingIsPosted_theSheetOrThePlaqueAsks() {
        let poster = SpyPoster()
        notifier(active: true, poster: poster).update(phase: pending(), kind: .audio, requesterName: "Karim")
        XCTAssertTrue(poster.posted.isEmpty)
    }

    func test_onceTheQuestionIsOver_theNotificationIsWithdrawn() {
        let poster = SpyPoster()
        let sut = notifier(active: false, poster: poster)
        sut.update(phase: pending(), kind: .audio, requesterName: "Karim")
        sut.update(phase: pending(mustAnswer: false), kind: .audio, requesterName: "Karim")
        XCTAssertEqual(poster.removed, [CallRecordingConsentNotification.requestId(recordingId: "r1")])
        sut.update(phase: .idle, kind: .audio, requesterName: "")
        XCTAssertEqual(poster.removed.count, 1, "retirée une seule fois")
    }

    func test_category_offersAcceptAndRefuse() {
        let category = CallRecordingConsentNotification.category(bundle: .main)
        XCTAssertEqual(category.identifier, MeeshyNotificationCategory.callRecordingConsent.rawValue)
        XCTAssertEqual(category.actions.map(\.identifier), [MeeshyNotificationAction.callRecordingRefuse.rawValue, MeeshyNotificationAction.callRecordingAccept.rawValue])
        XCTAssertEqual(category.actions.map(\.title), [CallRecordingCopy.refuse, CallRecordingCopy.accept])
        XCTAssertTrue(category.actions[1].options.contains(.authenticationRequired), "accepter d'être enregistré exige un appareil déverrouillé")
        XCTAssertFalse(category.actions[0].options.contains(.authenticationRequired), "refuser reste possible verrouillé : c'est l'issue sûre")
    }

    func test_anAction_answersOnlyTheQuestionInProgress() {
        let info: [AnyHashable: Any] = ["type": CallRecordingConsentNotification.type, "recordingId": "r1"]
        XCTAssertEqual(CallRecordingConsentNotification.answer(action: MeeshyNotificationAction.callRecordingAccept.rawValue, userInfo: info, phase: pending()), true)
        XCTAssertEqual(CallRecordingConsentNotification.answer(action: MeeshyNotificationAction.callRecordingRefuse.rawValue, userInfo: info, phase: pending()), false)
        XCTAssertNil(CallRecordingConsentNotification.answer(action: MeeshyNotificationAction.callRecordingAccept.rawValue, userInfo: info, phase: pending("r2")), "une autre demande")
        XCTAssertNil(CallRecordingConsentNotification.answer(action: MeeshyNotificationAction.callRecordingAccept.rawValue, userInfo: info, phase: pending(mustAnswer: false)), "déjà répondu")
        XCTAssertNil(CallRecordingConsentNotification.answer(action: MeeshyNotificationAction.callRecordingAccept.rawValue, userInfo: [:], phase: pending()), "sans identifiant, rien")
    }

    func test_theWiring_registersTheCategory_routesTheActions_andAttachesTheNotifier() throws {
        let categories = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/AppDelegate+NotificationCategories.swift"))
        XCTAssertTrue(categories.contains("CallRecordingConsentNotification.category(bundle: bundle)"))
        let handler = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Services/NotificationActionHandler.swift"))
        XCTAssertTrue(handler.contains("MeeshyNotificationAction.callRecordingAccept.rawValue, MeeshyNotificationAction.callRecordingRefuse.rawValue:"))
        XCTAssertTrue(handler.contains("await answerCallRecording(actionIdentifier, userInfo)"))
        let recording = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Services/CallManager+Recording.swift"))
        XCTAssertTrue(recording.contains("CallRecordingConsentNotifier.live.attach(to: controller"))
    }
}
