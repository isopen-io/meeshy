import Combine
import UIKit
import XCTest
@preconcurrency import UserNotifications
import MeeshySDK
@testable import Meeshy

/// « Tu as la charge ? » sur iOS : la demande part avec mon niveau, la réponse pose le niveau de l'autre sur son avatar
/// et se dit une fois, la modale ne s'ouvre que pour une demande vivante, Oui / Non envoient mon niveau et fermer
/// n'envoie rien ; la notification porte ses deux actions et elles répondent sans ouvrir l'app.
@MainActor
final class BatteryAskCenterTests: XCTestCase {

    private let now = Date(timeIntervalSince1970: 1_800_000_000)
    private let askId = "0123456789abcdef0123456789abcdef"

    private struct Rig {
        let sut: BatteryAskCenter
        let sender: MockBatteryAskSender
        let rest: MockBatteryService
        let store: BatteryStateStore
        let feed: CloseOneAnnouncerSpy
        let notices: NoticeSpy
    }

    private final class NoticeSpy {
        var said: [String] = []
    }

    private func makeSUT(report: BatteryReport? = BatteryReport(level: 64, charging: false, lowPower: true,
                                                                measuredAt: Date(timeIntervalSince1970: 1_800_000_000))) -> Rig {
        let sender = MockBatteryAskSender()
        let rest = MockBatteryService()
        let store = BatteryStateStore(persistence: MemoryBatteryStatePersistence())
        let feed = CloseOneAnnouncerSpy()
        let notices = NoticeSpy()
        let now = self.now
        let sut = BatteryAskCenter(
            sender: sender, rest: rest, ownReport: { report }, store: store, announcer: feed,
            viewerId: { "me" }, displayName: { $0 == "peer" ? "Awa" : nil }, now: { now },
            notice: { notices.said.append($0) },
            asked: Empty().eraseToAnyPublisher(), answered: Empty().eraseToAnyPublisher()
        )
        return Rig(sut: sut, sender: sender, rest: rest, store: store, feed: feed, notices: notices)
    }

    private func asked(from askerId: String = "peer", at: Date? = nil, battery: BatteryAskBattery? = nil) -> BatteryAsked {
        BatteryAsked(askId: askId, askedAt: at ?? now, asker: BatteryAsker(id: askerId, username: "awa", displayName: "Awa"),
                     askerBattery: battery)
    }

    // MARK: - Demandeur

    func test_ask_joinsMyOwnReading() async {
        let rig = makeSUT()

        let outcome = await rig.sut.ask(userId: "peer")

        XCTAssertEqual(outcome, .asked(askId: "a1", at: Date(timeIntervalSince1970: 0)))
        XCTAssertEqual(rig.sender.asks.first?.userId, "peer")
        XCTAssertEqual(rig.sender.asks.first?.own?.level, 64)
        XCTAssertEqual(rig.sender.asks.first?.own?.lowPower, true)
    }

    func test_ask_unreadableDevice_stillAsks_withoutOwn() async {
        let rig = makeSUT(report: nil)

        _ = await rig.sut.ask(userId: "peer")

        XCTAssertEqual(rig.sender.asks.count, 1)
        XCTAssertNil(rig.sender.asks.first?.own)
    }

    func test_receiveAnswered_putsTheLevelOnTheAvatar_andSaysTheAnswerOnce() async {
        let rig = makeSUT()
        let answered = BatteryAskAnswered(askId: askId, userId: "peer", answer: .no,
                                          battery: BatteryAskBattery(level: 12, charging: false, measuredAt: now),
                                          answeredAt: now)

        await rig.sut.receive(answered)

        XCTAssertEqual(rig.store.state(for: "peer")?.level, 12)
        XCTAssertEqual(rig.feed.toasts.count, 1)
        XCTAssertEqual(rig.feed.toasts.first?.label, BatteryAskWording.answered(.no, name: "Awa"))
        XCTAssertEqual(rig.feed.toasts.first?.destination, .profile)
    }

    // MARK: - Destinataire

    func test_receiveAsked_presentsTheSheet() async {
        let rig = makeSUT()

        await rig.sut.receive(asked(battery: BatteryAskBattery(level: 30, charging: true, measuredAt: now)))

        XCTAssertEqual(rig.sut.pending?.askId, askId)
        XCTAssertEqual(rig.sut.pending?.askerBattery?.level, 30)
    }

    /// La modale montre la charge qui partira, lue comme la réponse la lit.
    func test_ownBattery_isTheReadingTheAnswerSends_andNothingWhenUnreadable() {
        XCTAssertEqual(makeSUT().sut.ownBattery?.level, 64)
        XCTAssertNil(makeSUT(report: nil).sut.ownBattery)
    }

    func test_receiveAsked_expiredOrMine_presentsNothing() async {
        let rig = makeSUT()

        await rig.sut.receive(asked(at: now.addingTimeInterval(-BatteryContract.askTtl - 1)))
        await rig.sut.receive(asked(from: "me"))

        XCTAssertNil(rig.sut.pending)
    }

    func test_answer_sendsMyLevelOnce_andCloses() async {
        let rig = makeSUT()
        await rig.sut.receive(asked())

        let outcome = await rig.sut.answer(.yes)

        XCTAssertEqual(outcome, .answered(at: Date(timeIntervalSince1970: 0)))
        XCTAssertEqual(rig.sender.answers.count, 1)
        XCTAssertEqual(rig.sender.answers.first?.askId, askId)
        XCTAssertEqual(rig.sender.answers.first?.answer, .yes)
        XCTAssertEqual(rig.sender.answers.first?.report.level, 64)
        XCTAssertNil(rig.sut.pending)
    }

    func test_answer_networkFailure_keepsTheSheetToRetry() async {
        let rig = makeSUT()
        rig.sender.answerResult = .failed
        await rig.sut.receive(asked())

        _ = await rig.sut.answer(.no)

        XCTAssertNotNil(rig.sut.pending)
    }

    func test_answer_goneAsk_closesWithoutReplay() async {
        let rig = makeSUT()
        rig.sender.answerResult = .gone
        await rig.sut.receive(asked())

        _ = await rig.sut.answer(.no)

        XCTAssertNil(rig.sut.pending)
        XCTAssertEqual(rig.sender.answers.count, 1)
    }

    func test_dismiss_sendsNothing() async {
        let rig = makeSUT()
        await rig.sut.receive(asked())

        rig.sut.dismiss()

        XCTAssertNil(rig.sut.pending)
        XCTAssertTrue(rig.sender.answers.isEmpty)
        XCTAssertTrue(rig.rest.answerAskCalls.isEmpty)
    }

    func test_notificationAnswer_goesThroughREST() async {
        let rig = makeSUT()

        let outcome = await rig.sut.answer(askId: askId, with: .yes)

        XCTAssertEqual(outcome, .answered(at: Date(timeIntervalSince1970: 0)))
        XCTAssertEqual(rig.rest.answerAskCalls.first?.askId, askId)
        XCTAssertEqual(rig.rest.answerAskCalls.first?.report.level, 64)
        XCTAssertTrue(rig.sender.answers.isEmpty)
    }

    func test_presentPush_privateMode_namesSomeoneClose() async {
        let rig = makeSUT()

        await rig.sut.present(pushUserInfo: ["type": "device_battery_ask", "askId": askId, "userId": "peer",
                                             "askerLevel": "40", "askerCharging": "false",
                                             "senderDisplayName": "", "senderUsername": ""])

        XCTAssertEqual(rig.sut.pending?.asker.name, BatteryAnnouncementWording.someoneClose)
        XCTAssertEqual(rig.sut.pending?.askerBattery?.level, 40)
    }

    func test_receiveAnswered_survivesAnEpisodeResync() async {
        let rig = makeSUT()
        await rig.sut.receive(BatteryAskAnswered(askId: askId, userId: "peer", answer: .yes,
                                                 battery: BatteryAskBattery(level: 64, charging: true, measuredAt: Date()),
                                                 answeredAt: Date()))

        rig.store.reconcile(with: [])

        XCTAssertEqual(rig.store.state(for: "peer")?.level, 64)
    }

    // MARK: - La ligne de la liste des notifications

    func test_open_liveAskFromTheList_presentsTheSheet() async {
        let rig = makeSUT()

        await rig.sut.open(asked(at: now.addingTimeInterval(-60), battery: BatteryAskBattery(level: 30, charging: false,
                                                                                               measuredAt: now)))

        XCTAssertEqual(rig.sut.pending?.askId, askId)
        XCTAssertEqual(rig.sut.pending?.askerBattery?.level, 30)
        XCTAssertTrue(rig.notices.said.isEmpty)
    }

    func test_open_expiredAskFromTheList_saysItNoLongerExists_andPresentsNothing() async {
        let rig = makeSUT()

        await rig.sut.open(asked(at: now.addingTimeInterval(-BatteryContract.askTtl - 1)))

        XCTAssertNil(rig.sut.pending)
        XCTAssertEqual(rig.notices.said, [BatteryAskWording.gone])
    }

    func test_goneWording_saysTheAskNoLongerExists() {
        XCTAssertEqual(BatteryAskWording.notice(for: BatteryAskAnswerOutcome.gone), BatteryAskWording.gone)
        XCTAssertTrue(BatteryAskWording.closesTheAsk(.gone))
    }

    private func listRowJSON(askId: String?) -> String {
        let askField = askId.map { #","askId":"\#($0)""# } ?? ""
        return """
        {"id":"n1","userId":"me","type":"device_battery_ask","title":"Awa demande si tu as la charge","content":"…",
         "actor":{"id":"0000000000000000000000a1","username":"awa","displayName":"Awa","avatar":null},
         "metadata":{"action":"view_profile","userId":"0000000000000000000000a1","batteryKind":"ask","level":42,"charging":true\(askField)},
         "state":{"isRead":false,"readAt":null,"createdAt":"2026-12-06T10:00:00.000Z"}}
        """
    }

    func test_listTap_opensTheAskSheet_notTheAskersProfile() throws {
        let router = Router(surfaces: PresentedSurfaceRegistry(), surfaceHandoff: .zero)
        var opened: [BatteryAsked] = []
        let navigator = RootNotificationNavigator(
            router: router, conversationOpener: RootConversationOpener(router: router, knownConversations: { [] }),
            openBatteryAsk: { opened.append($0) }
        )
        let row = try JSONDecoder().decode(APINotification.self, from: Data(listRowJSON(askId: askId).utf8))

        navigator.navigateFromNotification(RootView.NotificationNavContext(from: row))

        XCTAssertEqual(opened.map(\.askId), [askId])
        XCTAssertEqual(opened.first?.asker.name, "Awa")
        XCTAssertEqual(opened.first?.askerBattery?.level, 42)
        XCTAssertNil(router.deepLinkProfileUser)
    }

    func test_listTap_rowWithoutAskId_fallsBackToTheProfile() throws {
        let router = Router(surfaces: PresentedSurfaceRegistry(), surfaceHandoff: .zero)
        var opened = 0
        let navigator = RootNotificationNavigator(
            router: router, conversationOpener: RootConversationOpener(router: router, knownConversations: { [] }),
            openBatteryAsk: { _ in opened += 1 }
        )
        let row = try JSONDecoder().decode(APINotification.self, from: Data(listRowJSON(askId: nil).utf8))

        navigator.navigateFromNotification(RootView.NotificationNavContext(from: row))

        XCTAssertEqual(opened, 0)
        XCTAssertEqual(router.deepLinkProfileUser?.userId, "0000000000000000000000a1")
    }

    func test_iPadNavigator_opensTheAskSheetToo() throws {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Meeshy/Features/Main/Views/iPadRootView+Navigation.swift")
        let source = AppSourceGuard.stripComments(try String(contentsOf: url, encoding: .utf8))
        let branch = try XCTUnwrap(source.components(separatedBy: ".deviceBatteryAsk,").dropFirst().first,
                                   "l'iPad ne route pas « Tu as la charge ? »")
        let body = AppSourceGuard.inliningLocalCalls(String(branch.prefix(240)), from: source)
        XCTAssertTrue(body.contains("if let ask = ctx.batteryAsk { RootNotificationNavigator.openLiveBatteryAsk(ask) }"))
    }

    // MARK: - La notification

    private final class InertBackgroundTasks: BackgroundTaskScheduling {
        func beginTask(name: String, expirationHandler: (@Sendable () -> Void)?) -> UIBackgroundTaskIdentifier {
            UIBackgroundTaskIdentifier(rawValue: 9)
        }

        func endTask(_ identifier: UIBackgroundTaskIdentifier) {}
    }

    func test_category_offersYesAndNo_withoutOpeningTheApp() throws {
        var registered: Set<UNNotificationCategory> = []
        AppDelegate.registerNotificationCategories(bundle: .main) { registered = $0 }

        let category = try XCTUnwrap(registered.first { $0.identifier == MeeshyNotificationCategory.batteryAsk.rawValue })
        XCTAssertEqual(category.actions.map(\.identifier),
                       [MeeshyNotificationAction.batteryAskYes.rawValue, MeeshyNotificationAction.batteryAskNo.rawValue])
        XCTAssertTrue(category.actions.allSatisfy { !$0.options.contains(.foreground) })
        XCTAssertFalse(category.options.contains(.customDismissAction), "balayer la notification n'envoie rien")
    }

    func test_yesAction_answersTheAsk_andDoesNotOpenTheApp() async {
        var answers: [(String, BatteryAskAnswer)] = []
        var opened = 0
        let sut = NotificationActionHandler(
            backgroundTasks: InertBackgroundTasks(),
            authTokenProvider: { "jwt" },
            applyAuthToken: { _ in },
            currentUserId: { nil },
            openNotification: { _ in opened += 1 },
            answerBatteryAsk: { answers.append(($0, $1)) },
            presentBatteryAsk: { _ in }
        )

        await sut.handle(actionIdentifier: MeeshyNotificationAction.batteryAskYes.rawValue,
                         userInfo: ["type": "device_battery_ask", "askId": askId, "userId": "peer"], replyText: nil)

        XCTAssertEqual(answers.map { $0.0 }, [askId])
        XCTAssertEqual(answers.map { $0.1 }, [.yes])
        XCTAssertEqual(opened, 0)
    }

    func test_dismissingTheNotification_sendsNothing() async {
        var answers = 0
        let sut = NotificationActionHandler(
            backgroundTasks: InertBackgroundTasks(),
            authTokenProvider: { "jwt" },
            applyAuthToken: { _ in },
            answerBatteryAsk: { _, _ in answers += 1 },
            presentBatteryAsk: { _ in }
        )

        await sut.handle(actionIdentifier: UNNotificationDismissActionIdentifier,
                         userInfo: ["type": "device_battery_ask", "askId": askId], replyText: nil)

        XCTAssertEqual(answers, 0)
    }

    func test_tappingTheAsk_presentsTheSheet_insteadOfAProfile() async {
        var presented = 0
        var opened = 0
        let sut = NotificationActionHandler(
            backgroundTasks: InertBackgroundTasks(),
            authTokenProvider: { "jwt" },
            applyAuthToken: { _ in },
            currentUserId: { nil },
            openNotification: { _ in opened += 1 },
            answerBatteryAsk: { _, _ in },
            presentBatteryAsk: { _ in presented += 1 }
        )

        await sut.handle(actionIdentifier: UNNotificationDefaultActionIdentifier,
                         userInfo: ["type": "device_battery_ask", "askId": askId, "userId": "peer"], replyText: nil)

        XCTAssertEqual(presented, 1)
        XCTAssertEqual(opened, 0)
    }

    func test_theExtension_putsTheBatteryAskCategory_onTheAsk() throws {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("MeeshyNotificationExtension/NotificationService.swift")
        let source = AppSourceGuard.stripComments(try String(contentsOf: url, encoding: .utf8))
        let branch = try XCTUnwrap(source.range(of: "\"device_battery_ask\", "), "la NSE ne range pas « Tu as la charge ? »")
        XCTAssertTrue(source[branch.upperBound...].prefix(200).contains("NotificationPayloadHelpers.askCategoryIdentifier(type: rawType)"))
        XCTAssertEqual(
            NotificationPayloadHelpers.askCategoryIdentifier(type: "device_battery_ask"),
            MeeshyNotificationCategory.batteryAsk.rawValue
        )
    }
}
