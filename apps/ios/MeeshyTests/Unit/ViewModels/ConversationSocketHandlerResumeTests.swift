import Combine
import MeeshySDK
import UIKit
import XCTest
@testable import Meeshy

/// #26647 — un retour dans l'app rattrape le fil ouvert UNE fois, et APRÈS la reconnexion du socket. Une lecture partie
/// avant elle retenait celle de la reconnexion : ce qui arrivait entre les deux n'était relu par personne.
@MainActor
final class ConversationSocketHandlerResumeTests: XCTestCase {

    private let conversationId = "000000000000000000000099"

    @MainActor
    private final class Journal {
        nonisolated deinit {}
        var flushes = 0
    }

    private struct Harness {
        let sut: ConversationSocketHandler
        let delegate: MockConversationSocketDelegate
        let socket: MockMessageSocket
        let resume: ResumeCatchUp
        let journal: Journal

        @MainActor var reads: Int { delegate.syncMissedCalls }
    }

    /// `expires` : la reconnexion n'est pas venue dans le délai. Sinon, le délai ne finit qu'à l'annulation.
    private func makeHarness(expires: Bool = false) -> Harness {
        let socket = MockMessageSocket()
        let journal = Journal()
        let resume = ResumeCatchUp(
            reconnections: socket.didReconnect.eraseToAnyPublisher(),
            sleep: { _ in
                guard !expires else { return true }
                return await cancellableSleep(for: .seconds(3_600))
            },
            catchUp: {}
        )
        let sut = ConversationSocketHandler(
            conversationId: conversationId,
            currentUserId: "000000000000000000000001",
            messageSocket: socket,
            uncoveredReturns: resume.uncovered.eraseToAnyPublisher(),
            flushPending: { journal.flushes += 1 }
        )
        let delegate = MockConversationSocketDelegate()
        sut.delegate = delegate
        sut.armSocketSubscriptions()
        return Harness(sut: sut, delegate: delegate, socket: socket, resume: resume, journal: journal)
    }

    /// L'app revient d'un vrai arrière-plan : le système l'annonce, puis la reprise rebâtit les sockets.
    private func comeBack(_ harness: Harness) {
        NotificationCenter.default.post(name: UIApplication.willEnterForegroundNotification, object: nil)
        harness.resume.followReconnection()
    }

    private func waitUntil(_ condition: () -> Bool) async {
        let deadline = Date().addingTimeInterval(5)
        while !condition(), Date() < deadline { _ = await cancellableSleep(for: .milliseconds(5)) }
    }

    private func settle() async {
        _ = await cancellableSleep(for: .milliseconds(100))
    }

    func test_return_thenReconnection_readsTheThreadOnceAfterIt() async {
        let harness = makeHarness()

        comeBack(harness)
        await settle()
        XCTAssertEqual(harness.reads, 0, "la socket n'a pas retrouvé ses salles : une lecture ici laisserait un trou")
        XCTAssertEqual(harness.journal.flushes, 0)

        harness.socket.simulateReconnect()
        await waitUntil { harness.journal.flushes == 1 }
        await settle()

        XCTAssertEqual(harness.reads, 1)
        XCTAssertEqual(harness.journal.flushes, 1, "accusés et envois en attente partent au même moment, une fois")
    }

    func test_lateReconnection_readsForTheFallbackThenForTheReconnection() async {
        let harness = makeHarness(expires: true)

        comeBack(harness)
        await waitUntil { harness.reads == 1 }
        XCTAssertEqual(harness.reads, 1, "la reconnexion tarde : le filet relit sans elle")

        harness.socket.simulateReconnect()
        await waitUntil { harness.reads == 2 }
        await settle()

        XCTAssertEqual(harness.reads, 2, "le filet a lu avant le retour des salles : la reconnexion relit quand même")
    }

    func test_reconnectionDuringTheFallbackRead_waitsForItThenReadsAgain() async {
        let harness = makeHarness(expires: true)
        let gate = SocketOrderGate()
        harness.delegate.syncMissedGate = { await gate.wait() }

        comeBack(harness)
        await waitUntil { harness.reads == 1 }
        harness.socket.simulateReconnect()
        await settle()
        XCTAssertEqual(harness.reads, 1, "lancée à côté, elle rejoindrait la lecture d'avant la reconnexion")

        await gate.open()
        await waitUntil { harness.reads == 2 }

        XCTAssertEqual(harness.reads, 2)
    }

    /// Réseau instable : le socket se coupe et revient trois fois pendant une lecture lente. Une seule relecture la suit,
    /// partie après la dernière reconnexion ; une par reconnexion les empilerait derrière elle.
    func test_severalReconnectionsDuringOneRead_readOnlyOnceMore() async {
        let harness = makeHarness()
        let gate = SocketOrderGate()
        harness.delegate.syncMissedGate = { await gate.wait() }

        harness.socket.simulateReconnect()
        await waitUntil { harness.reads == 1 }
        for _ in 0..<3 { harness.socket.simulateReconnect() }
        await settle()
        XCTAssertEqual(harness.reads, 1)

        await gate.open()
        await waitUntil { harness.journal.flushes == 2 }
        await settle()

        XCTAssertEqual(harness.reads, 2)
        XCTAssertEqual(harness.journal.flushes, 2)
    }

    /// Le câblage de l'app, sans l'injecter : un retour que la reprise déclare non couvert atteint le fil ouvert.
    func test_uncoveredReturnOfTheApp_reachesTheOpenThread() async {
        let delegate = MockConversationSocketDelegate()
        let sut = ConversationSocketHandler(
            conversationId: conversationId,
            currentUserId: "000000000000000000000001",
            messageSocket: MockMessageSocket(),
            flushPending: {}
        )
        sut.delegate = delegate
        sut.armSocketSubscriptions()

        ResumeCatchUp.shared.uncovered.send(())
        await waitUntil { delegate.syncMissedCalls == 1 }

        XCTAssertEqual(delegate.syncMissedCalls, 1)
        withExtendedLifetime(sut) {}
    }

    func test_socketsKeptOpenByACall_readTheThreadAtOnce() async {
        let harness = makeHarness()

        harness.resume.playNow()
        await waitUntil { harness.journal.flushes == 1 }
        await settle()

        XCTAssertEqual(harness.reads, 1, "aucune reconnexion ne viendra : le rattrapage n'attend rien")
        XCTAssertEqual(harness.journal.flushes, 1)
    }

    /// La passerelle annonce la file rejouée juste après l'authentification : la lecture de la reconnexion la contient.
    func test_pendingMessagesDelivered_rightAfterTheReconnection_readsNothingMore() async {
        let harness = makeHarness()

        harness.socket.simulateReconnect()
        await waitUntil { harness.reads == 1 }
        harness.socket.pendingMessagesDelivered.send(
            PendingMessagesDeliveredEvent(count: 1, conversationIds: [conversationId])
        )
        await settle()

        XCTAssertEqual(harness.reads, 1)
    }
}
