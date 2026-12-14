import XCTest
@testable import MeeshySDK

/// #23950 — **un arrêt de partage en direct émis hors ligne part à la reconnexion.**
///
/// La moitié CLIENT de #23885. `socket?.emit("location:live-stop", …)` jetait
/// l'émission quand la socket n'était pas connectée : l'utilisateur appuie sur
/// « arrêter », l'app ne dit rien, et l'épingle vit jusqu'à son terme.
///
/// Les témoins portent sur la RÉTENTION et sur le DRAIN, pas sur le transport :
/// le harnais n'a pas de socket (`socket == nil`), et c'est exactement ce que
/// `TranslationRequestBufferTests` mesure déjà pour sa jumelle.
@MainActor
final class LiveLocationStopBufferTests: XCTestCase {

    /// Le manager est un singleton : vider la file entre deux cas.
    override func tearDown() async throws {
        MessageSocketManager.shared.flushPendingLiveLocationStops(now: Date.distantFuture)
        MessageSocketManager.shared.isConnected = false
        try await super.tearDown()
    }

    private func makeSUT() -> MessageSocketManager {
        let sut = MessageSocketManager.shared
        sut.flushPendingLiveLocationStops(now: Date.distantFuture)
        sut.isConnected = false
        return sut
    }

    func test_emitLiveLocationStop_whenDisconnected_retainsTheStop() {
        let sut = makeSUT()

        sut.emitLiveLocationStop(conversationId: "conv-1")

        XCTAssertEqual(sut.debug_pendingLiveLocationStops.map(\.conversationId), ["conv-1"],
            "un arrêt émis hors ligne doit être RETENU, pas jeté")
    }

    /// L'inverse de sa jumelle des traductions, et c'est la décision du lot : une
    /// traduction se rebuffe TOUJOURS (son résultat arrive par une diffusion sans
    /// accusé, qu'une coupure perd), un arrêt parti sur une socket connectée a été
    /// APPLIQUÉ. Le rejouer plus tard risquerait d'éteindre un partage ultérieur.
    func test_emitLiveLocationStop_whenConnected_retainsNothing() {
        let sut = makeSUT()
        sut.isConnected = true

        sut.emitLiveLocationStop(conversationId: "conv-1")

        XCTAssertTrue(sut.debug_pendingLiveLocationStops.isEmpty,
            "un arrêt parti sur une socket connectée n'a rien à rejouer")
    }

    func test_emitLiveLocationStop_twiceForTheSameConversation_retainsOne() {
        let sut = makeSUT()

        sut.emitLiveLocationStop(conversationId: "conv-1")
        sut.emitLiveLocationStop(conversationId: "conv-1")
        sut.emitLiveLocationStop(conversationId: "conv-2")

        XCTAssertEqual(Set(sut.debug_pendingLiveLocationStops.map(\.conversationId)), ["conv-1", "conv-2"],
            "deux appuis sur la même conversation ne font qu'un arrêt à rejouer")
        XCTAssertEqual(sut.debug_pendingLiveLocationStops.count, 2)
    }

    /// « part une fois, une seule » : le drain VIDE la file, donc une seconde
    /// reconnexion ne réémet rien.
    func test_flushPendingLiveLocationStops_emitsOnceAndEmptiesTheQueue() {
        let sut = makeSUT()
        sut.emitLiveLocationStop(conversationId: "conv-1")
        sut.emitLiveLocationStop(conversationId: "conv-2")

        let firstFlush = sut.flushPendingLiveLocationStops()
        let secondFlush = sut.flushPendingLiveLocationStops()

        XCTAssertEqual(firstFlush, ["conv-1", "conv-2"])
        XCTAssertEqual(secondFlush, [], "une seconde reconnexion ne réémet pas un arrêt déjà parti")
        XCTAssertTrue(sut.debug_pendingLiveLocationStops.isEmpty)
    }

    /// Le terme d'un partage est plafonné à 480 minutes côté passerelle
    /// (`durationMinutes ≤ 480`) : un arrêt plus vieux que cela ne peut plus
    /// concerner aucune session vivante.
    func test_flushPendingLiveLocationStops_dropsStopsOlderThanTheLongestSession() {
        let sut = makeSUT()
        sut.emitLiveLocationStop(conversationId: "conv-stale")

        let waaayLater = Date().addingTimeInterval(MessageSocketManager.liveLocationStopBufferTTL + 5)
        let drained = sut.flushPendingLiveLocationStops(now: waaayLater)

        XCTAssertEqual(drained, [], "un arrêt périmé ne se rejoue pas")
        XCTAssertTrue(sut.debug_pendingLiveLocationStops.isEmpty)
    }

    /// Le plafond est DÉRIVÉ du seau de la passerelle (`LOCATION_LIVE_STOP`,
    /// 10 par minute) : au-delà, la rafale de reconnexion serait refusée en
    /// silence. Retenir plus que ce que le serveur accepte n'ajoute rien.
    func test_buffer_capsAtTheGatewayStopBudget_droppingOldest() {
        let sut = makeSUT()
        let overflow = MessageSocketManager.liveLocationStopBufferMaxSize + 3

        for i in 0..<overflow {
            sut.emitLiveLocationStop(conversationId: "conv-\(i)")
        }

        let pending = sut.debug_pendingLiveLocationStops.map(\.conversationId)
        XCTAssertEqual(pending.count, MessageSocketManager.liveLocationStopBufferMaxSize)
        XCTAssertEqual(pending.first, "conv-3")
        XCTAssertEqual(pending.last, "conv-\(overflow - 1)")
    }
}
