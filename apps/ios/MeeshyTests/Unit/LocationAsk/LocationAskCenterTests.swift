import Combine
import XCTest
@preconcurrency import UserNotifications
import MeeshySDK
@testable import Meeshy

/// « Tu es où ? » sur iOS (#23175) : ma position part avec la demande seulement si la localisation est autorisée et que
/// je ne suis pas en fantôme ; « Oui » lit ma position une fois et l'envoie, refusée elle renvoie vers les Réglages et
/// rien ne part ; « Non » n'envoie rien ; la réponse reçue pose la dernière position connue de l'autre chez moi.
@MainActor
final class LocationAskCenterTests: XCTestCase {

    private let now = Date(timeIntervalSince1970: 1_800_000_000)
    private let askId = "0123456789abcdef0123456789abcdef"

    private final class KnownSpy {
        var posed: [LocationKnownPosition] = []
    }

    private final class NoticeSpy {
        var said: [String] = []
    }

    private struct Rig {
        let sut: LocationAskCenter
        let sender: MockLocationAskSender
        let rest: MockLocationAskService
        let reader: MockLocationAskPositionReader
        let log: MemoryLocationKnownSentLog
        let known: KnownSpy
        let feed: CloseOneAnnouncerSpy
        let notices: NoticeSpy
    }

    private func myPosition() -> LocationAskPosition {
        LocationAskPosition(latitude: 48.8566, longitude: 2.3522, accuracy: 5, measuredAt: now)!
    }

    private func makeSUT(permission: LocationAskPermission = .granted, position: LocationAskPosition? = nil,
                         ghost: Bool = false) -> Rig {
        let sender = MockLocationAskSender()
        let rest = MockLocationAskService()
        let reader = MockLocationAskPositionReader(permission: permission, position: position ?? myPosition())
        let log = MemoryLocationKnownSentLog()
        let known = KnownSpy()
        let feed = CloseOneAnnouncerSpy()
        let notices = NoticeSpy()
        let now = self.now
        let sut = LocationAskCenter(
            sender: sender, rest: rest, reader: reader, isGhost: { ghost },
            poseKnown: { known.posed.append($0) }, sentLog: log, announcer: feed,
            viewerId: { "me" }, displayName: { $0 == "mina" ? "Mina" : nil }, now: { now },
            notice: { notices.said.append($0) },
            asked: Empty().eraseToAnyPublisher(), answered: Empty().eraseToAnyPublisher()
        )
        return Rig(sut: sut, sender: sender, rest: rest, reader: reader, log: log, known: known, feed: feed,
                   notices: notices)
    }

    private func asked(from askerId: String = "mina", at: Date? = nil) -> LocationAsked {
        LocationAsked(askId: askId, askedAt: at ?? now,
                      asker: LocationAsker(id: askerId, username: "mina", displayName: "Mina"))
    }

    // MARK: - Demandeur

    func test_ask_locationGranted_joinsMyExactPosition_andRemembersItWasSent() async {
        let rig = makeSUT()

        let outcome = await rig.sut.ask(userId: "mina")

        XCTAssertEqual(outcome, .asked(askId: "a1", at: Date(timeIntervalSince1970: 0)))
        XCTAssertEqual(rig.sender.asks.first?.userId, "mina")
        XCTAssertEqual(rig.sender.asks.first?.own, myPosition())
        XCTAssertTrue(rig.sut.hasSentMine(to: "mina"))
    }

    func test_ask_inGlobalGhost_asksWithoutMyPosition_andNeverReadsIt() async {
        let rig = makeSUT(ghost: true)

        _ = await rig.sut.ask(userId: "mina")

        XCTAssertEqual(rig.sender.askCallCount, 1)
        XCTAssertNil(rig.sender.asks.first?.own, "en fantôme, ma position ne part jamais")
        XCTAssertEqual(rig.reader.readCallCount, 0)
        XCTAssertFalse(rig.sut.hasSentMine(to: "mina"))
    }

    func test_ask_locationDenied_asksWithoutMyPosition() async {
        let rig = makeSUT(permission: .denied)

        _ = await rig.sut.ask(userId: "mina")

        XCTAssertNil(rig.sender.asks.first?.own)
        XCTAssertEqual(rig.reader.readCallCount, 0)
    }

    func test_ask_locationNeverAsked_doesNotPromptForIt() async {
        let rig = makeSUT(permission: .undetermined)

        _ = await rig.sut.ask(userId: "mina")

        XCTAssertNil(rig.sender.asks.first?.own)
        XCTAssertEqual(rig.reader.readCallCount, 0, "demander ne fait jamais surgir l'invite de localisation")
    }

    func test_ask_refused_doesNotRememberMyPositionAsSent() async {
        let rig = makeSUT()
        rig.sender.askResult = .tooSoon

        let outcome = await rig.sut.ask(userId: "mina")

        XCTAssertEqual(outcome, .tooSoon)
        XCTAssertFalse(rig.sut.hasSentMine(to: "mina"))
    }

    func test_receiveAnswered_yes_posesHisLastKnownPosition_andSaysIt() async {
        let rig = makeSUT()
        let his = LocationAskPosition(latitude: 45.76, longitude: 4.83, accuracy: nil, measuredAt: now)!

        await rig.sut.receive(LocationAskAnswered(askId: askId, userId: "mina", answer: .yes, position: his, answeredAt: now))

        XCTAssertEqual(rig.known.posed, [LocationKnownPosition(userId: "mina", position: his)])
        XCTAssertEqual(rig.feed.toasts.map(\.label), [LocationAskWording.answered(.yes, name: "Mina")])
        XCTAssertEqual(rig.feed.toasts.first?.destination, .map)
    }

    func test_receiveAnswered_no_posesNothing_andSaysIt() async {
        let rig = makeSUT()

        await rig.sut.receive(LocationAskAnswered(askId: askId, userId: "mina", answer: .no, position: nil, answeredAt: now))

        XCTAssertTrue(rig.known.posed.isEmpty)
        XCTAssertEqual(rig.feed.toasts.map(\.label), [LocationAskWording.answered(.no, name: "Mina")])
    }

    func test_withdrawMine_forgetsItWasSent_onlyWhenWithdrawn() async {
        let rig = makeSUT()
        rig.log.insert("mina")
        rig.rest.withdrawResult = .failed

        _ = await rig.sut.withdrawMine(from: "mina")
        XCTAssertTrue(rig.sut.hasSentMine(to: "mina"), "un retrait raté ne fait pas croire que c'est fait")

        rig.rest.withdrawResult = .withdrawn
        _ = await rig.sut.withdrawMine(from: "mina")
        XCTAssertFalse(rig.sut.hasSentMine(to: "mina"))
        XCTAssertEqual(rig.rest.withdrawals, ["mina", "mina"])
    }

    // MARK: - Sollicité

    func test_receiveAsked_presentsTheSheet_butNeverAnExpiredOrMine() async {
        let rig = makeSUT()

        await rig.sut.receive(asked(at: now.addingTimeInterval(-LocationAskContract.askTtl - 1)))
        XCTAssertNil(rig.sut.pending)
        await rig.sut.receive(asked(from: "me"))
        XCTAssertNil(rig.sut.pending)
        await rig.sut.receive(asked())
        XCTAssertEqual(rig.sut.pending?.askId, askId)
    }

    func test_answerYes_readsMyPositionOnce_sendsIt_andCloses() async {
        let rig = makeSUT()
        await rig.sut.receive(asked())

        let reply = await rig.sut.answer(.yes)

        XCTAssertEqual(reply, .answered)
        XCTAssertEqual(rig.reader.readCallCount, 1)
        XCTAssertEqual(rig.sender.answers.first?.answer, .yes)
        XCTAssertEqual(rig.sender.answers.first?.position, myPosition())
        XCTAssertNil(rig.sut.pending)
        XCTAssertTrue(rig.sut.hasSentMine(to: "mina"))
    }

    func test_answerYes_locationDenied_sendsNothing_andPointsToSettings() async {
        let rig = makeSUT(permission: .denied)
        await rig.sut.receive(asked())

        let reply = await rig.sut.answer(.yes)

        XCTAssertEqual(reply, .needsLocation)
        XCTAssertEqual(rig.sender.answerCallCount, 0, "localisation refusée : rien ne part")
        XCTAssertTrue(rig.sut.needsLocation)
        XCTAssertNotNil(rig.sut.pending, "la feuille reste, avec le chemin des Réglages")
    }

    func test_answerYes_promptRefused_sendsNothing_andPointsToSettings() async {
        let rig = makeSUT(permission: .undetermined)
        let reader = MockLocationAskPositionReader(permission: .undetermined, position: nil)
        reader.permissionAfterRead = .denied
        let sut = LocationAskCenter(
            sender: rig.sender, rest: rig.rest, reader: reader, isGhost: { false }, poseKnown: { _ in },
            sentLog: rig.log, announcer: rig.feed, viewerId: { "me" }, displayName: { _ in nil }, now: { [now] in now },
            notice: { _ in }, asked: Empty().eraseToAnyPublisher(), answered: Empty().eraseToAnyPublisher())
        await sut.receive(asked())

        let reply = await sut.answer(.yes)

        XCTAssertEqual(reply, .needsLocation)
        XCTAssertEqual(rig.sender.answerCallCount, 0)
    }

    func test_answerNo_sendsNoPosition_andNeverReadsIt() async {
        let rig = makeSUT()
        await rig.sut.receive(asked())

        let reply = await rig.sut.answer(.no)

        XCTAssertEqual(reply, .answered)
        XCTAssertEqual(rig.reader.readCallCount, 0)
        XCTAssertEqual(rig.sender.answers.first?.answer, .no)
        XCTAssertNil(rig.sender.answers.first?.position)
        XCTAssertFalse(rig.sut.hasSentMine(to: "mina"))
        XCTAssertNil(rig.sut.pending)
    }

    func test_answer_networkFailure_keepsTheSheetToRetry_goneClosesIt() async {
        let rig = makeSUT()
        await rig.sut.receive(asked())
        rig.sender.answerResult = .failed

        let failed = await rig.sut.answer(.no)
        XCTAssertEqual(failed, .failed)
        XCTAssertNotNil(rig.sut.pending)

        rig.sender.answerResult = .gone
        let gone = await rig.sut.answer(.no)
        XCTAssertEqual(gone, .gone)
        XCTAssertNil(rig.sut.pending)
    }

    func test_dismiss_sendsNothing() async {
        let rig = makeSUT()
        await rig.sut.receive(asked())

        rig.sut.dismiss()

        XCTAssertNil(rig.sut.pending)
        XCTAssertEqual(rig.sender.answerCallCount, 0)
    }

    // MARK: - Notification

    private func push() -> [AnyHashable: Any] {
        ["type": "location_ask", "askId": askId, "userId": "mina", "senderDisplayName": "Mina"]
    }

    func test_notificationNo_answersByREST_withoutPosition_andWithoutReading() async {
        let rig = makeSUT()

        await rig.sut.handle(.no, userInfo: push())

        XCTAssertEqual(rig.rest.answers.first?.answer, .no)
        XCTAssertNil(rig.rest.answers.first?.position)
        XCTAssertEqual(rig.reader.readCallCount, 0)
        XCTAssertNil(rig.sut.pending)
    }

    func test_notificationYes_opensTheSheet_andAnswersWithMyPositionInTheForeground() async {
        let rig = makeSUT()

        await rig.sut.handle(.yes, userInfo: push())

        XCTAssertEqual(rig.sender.answers.first?.answer, .yes)
        XCTAssertEqual(rig.sender.answers.first?.position, myPosition())
    }

    func test_notificationTap_presentsTheSheet_withoutAnswering() async {
        let rig = makeSUT()

        await rig.sut.handle(.tap, userInfo: push())

        XCTAssertEqual(rig.sut.pending?.askId, askId)
        XCTAssertEqual(rig.sender.answerCallCount, 0)
    }

    func test_category_yesOpensTheApp_noStaysInTheBackground() {
        let category = LocationAskNotificationCategory.category(bundle: .main)

        XCTAssertEqual(category.identifier, LocationAskContract.notificationCategory)
        XCTAssertEqual(category.actions.map(\.identifier),
                       [MeeshyNotificationAction.locationAskYes.rawValue, MeeshyNotificationAction.locationAskNo.rawValue])
        XCTAssertTrue(category.actions[0].options.contains(.foreground), "« Oui » ouvre l'app pour lire la position")
        XCTAssertFalse(category.actions[1].options.contains(.foreground))
        XCTAssertEqual(LocationAskNotificationCategory.gesture(forAction: MeeshyNotificationAction.locationAskYes.rawValue), .yes)
        XCTAssertEqual(LocationAskNotificationCategory.gesture(forAction: MeeshyNotificationAction.locationAskNo.rawValue), .no)
        XCTAssertNil(LocationAskNotificationCategory.gesture(forAction: MeeshyNotificationAction.batteryAskYes.rawValue))
    }

    func test_category_isRegisteredWithTheApp() {
        var registered: Set<UNNotificationCategory> = []

        AppDelegate.registerNotificationCategories(bundle: .main) { registered = $0 }

        XCTAssertTrue(registered.contains { $0.identifier == MeeshyNotificationCategory.locationAsk.rawValue })
        XCTAssertEqual(MeeshyNotificationCategory.locationAsk.rawValue, LocationAskContract.notificationCategory)
    }
}
