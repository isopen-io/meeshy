import XCTest
import UIKit
@preconcurrency import UserNotifications
import MeeshySDK
@testable import Meeshy

/// « Tu vas bien ? » et « Dispo pour un appel ? » (#25269) : les boutons de la bannière répondent sans ouvrir l'app,
/// « Appeler » compose l'appel vers le demandeur et lui répond « Oui, dispo », et l'extension pose les catégories.
@MainActor
final class RelationCheckNotificationTests: XCTestCase {

    private let askId = "0123456789abcdef0123456789abcdef"

    private final class InertBackgroundTasks: BackgroundTaskScheduling {
        func beginTask(name: String, expirationHandler: (@Sendable () -> Void)?) -> UIBackgroundTaskIdentifier {
            UIBackgroundTaskIdentifier(rawValue: 7)
        }

        func endTask(_ identifier: UIBackgroundTaskIdentifier) {}
    }

    private final class Spy {
        var answers: [(String, RelationCheckAnswer)] = []
        var dialed: [CallBackRequest] = []
        var opened = 0
    }

    private func makeHandler(_ spy: Spy) -> NotificationActionHandler {
        NotificationActionHandler(
            backgroundTasks: InertBackgroundTasks(),
            authTokenProvider: { "jwt" },
            applyAuthToken: { _ in },
            openNotification: { _ in spy.opened += 1 },
            dialCallBack: { spy.dialed.append($0) },
            answerRelationCheck: { spy.answers.append(($0, $1)) }
        )
    }

    private func info(_ type: String, askId: String? = nil) -> [AnyHashable: Any] {
        var info: [AnyHashable: Any] = ["type": type, "userId": "asker", "senderDisplayName": "Awa"]
        if let askId { info["askId"] = askId }
        return info
    }

    // MARK: - Catégories

    func test_categories_wellbeingOffersIAmFine_callOffersThreeAnswers() throws {
        var registered: Set<UNNotificationCategory> = []
        AppDelegate.registerNotificationCategories(bundle: .main) { registered = $0 }

        let wellbeing = try XCTUnwrap(registered.first { $0.identifier == MeeshyNotificationCategory.wellbeingAsk.rawValue })
        XCTAssertEqual(wellbeing.actions.map(\.identifier), [MeeshyNotificationAction.wellbeingFine.rawValue])
        XCTAssertFalse(wellbeing.actions[0].options.contains(.foreground))

        let call = try XCTUnwrap(registered.first { $0.identifier == MeeshyNotificationCategory.callAsk.rawValue })
        XCTAssertEqual(call.actions.map(\.identifier), [
            MeeshyNotificationAction.callAskAvailable.rawValue,
            MeeshyNotificationAction.callAskCallBack.rawValue,
            MeeshyNotificationAction.callAskNotNow.rawValue,
        ])
        XCTAssertEqual(call.actions.map { $0.options.contains(.foreground) }, [false, true, false],
                       "seul « Appeler » ouvre l'app")
    }

    func test_categories_matchTheGatewayLiterals() {
        XCTAssertEqual(MeeshyNotificationCategory.wellbeingAsk.rawValue, RelationCheckKind.wellbeing.notificationCategory)
        XCTAssertEqual(MeeshyNotificationCategory.callAsk.rawValue, RelationCheckKind.call.notificationCategory)
    }

    // MARK: - Répondre depuis la bannière

    func test_iAmFine_answersTheAsk_withoutOpeningTheApp() async {
        let spy = Spy()

        await makeHandler(spy).handle(actionIdentifier: MeeshyNotificationAction.wellbeingFine.rawValue,
                                      userInfo: info("wellbeing_ask", askId: askId), replyText: nil)

        XCTAssertEqual(spy.answers.map(\.0), [askId])
        XCTAssertEqual(spy.answers.map(\.1), [.fine])
        XCTAssertEqual(spy.opened, 0)
        XCTAssertTrue(spy.dialed.isEmpty)
    }

    func test_notNow_answersNotNow() async {
        let spy = Spy()

        await makeHandler(spy).handle(actionIdentifier: MeeshyNotificationAction.callAskNotNow.rawValue,
                                      userInfo: info("call_ask", askId: askId), replyText: nil)

        XCTAssertEqual(spy.answers.map(\.1), [.notNow])
        XCTAssertTrue(spy.dialed.isEmpty)
    }

    func test_callBack_dialsTheAsker_andAnswersAvailable() async {
        let spy = Spy()

        await makeHandler(spy).handle(actionIdentifier: MeeshyNotificationAction.callAskCallBack.rawValue,
                                      userInfo: info("call_ask", askId: askId), replyText: nil)

        XCTAssertEqual(spy.dialed, [CallBackRequest(userId: "asker", displayName: "Awa", isVideo: false, conversationId: nil)])
        XCTAssertEqual(spy.answers.map(\.1), [.available])
        XCTAssertEqual(spy.opened, 0)
    }

    func test_answerWithoutAskId_sendsNothing() async {
        let spy = Spy()

        await makeHandler(spy).handle(actionIdentifier: MeeshyNotificationAction.callAskAvailable.rawValue,
                                      userInfo: info("call_ask"), replyText: nil)

        XCTAssertTrue(spy.answers.isEmpty, "sans demande, rien à répondre")
    }

    // MARK: - Ce que l'écran dit d'une demande

    func test_note_tooSoonIsNotAFailure_refusalsAre() {
        XCTAssertTrue(RelationCheckNote(.asked(askId: askId, at: Date())).isSent)
        XCTAssertTrue(RelationCheckNote(.tooSoon).isSent, "une demande est déjà en cours")
        XCTAssertFalse(RelationCheckNote(.forbidden).isSent)
        XCTAssertFalse(RelationCheckNote(.offline).isSent)
        XCTAssertFalse(RelationCheckNote(.failed).isSent)
    }
}
