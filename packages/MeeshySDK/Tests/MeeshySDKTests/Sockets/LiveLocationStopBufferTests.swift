import XCTest
@testable import MeeshySDK

/// #23950 — **un arrêt de partage en direct émis hors ligne part à la reconnexion.**
///
/// La moitié CLIENT de #23885. `socket?.emit("location:live-stop", …)` jetait
/// l'émission quand la socket n'était pas connectée : l'utilisateur appuie sur
/// « arrêter », l'app ne dit rien, et l'épingle vit jusqu'à son terme.
///
/// Les témoins portent sur la RÉTENTION, le DRAIN et le DÉCLENCHEUR, pas sur le
/// transport : le harnais n'a pas de socket (`manager.socket == nil`), exactement
/// comme `TranslationRequestBufferTests` pour la jumelle des traductions.
@MainActor
final class LiveLocationStopBufferTests: XCTestCase {

    /// Un émetteur par cas, qui n'écoute PAS la connexion : chaque témoin de file
    /// pilote son drain lui-même. Le branchement a son propre témoin plus bas, et
    /// c'est le seul qui touche le singleton du manager.
    private func makeSUT() -> LiveLocationStopEmitter {
        MessageSocketManager.shared.isConnected = false
        return LiveLocationStopEmitter(manager: .shared, observesConnection: false)
    }

    override func tearDown() async throws {
        MessageSocketManager.shared.isConnected = false
        try await super.tearDown()
    }

    func test_stop_whenDisconnected_retainsTheStop() {
        let sut = makeSUT()

        sut.stop(conversationId: "conv-1")

        XCTAssertEqual(sut.pendingConversationIds, ["conv-1"],
            "un arrêt émis hors ligne doit être RETENU, pas jeté")
    }

    /// L'inverse de sa jumelle des traductions, et c'est la décision du lot : une
    /// traduction se rebuffe TOUJOURS (son résultat arrive par une diffusion sans
    /// accusé, qu'une coupure perd), un arrêt parti sur une socket connectée a été
    /// APPLIQUÉ. Le rejouer plus tard risquerait d'éteindre un partage ultérieur.
    func test_stop_whenConnected_retainsNothing() {
        let sut = makeSUT()
        MessageSocketManager.shared.isConnected = true

        sut.stop(conversationId: "conv-1")

        XCTAssertTrue(sut.pendingConversationIds.isEmpty,
            "un arrêt parti sur une socket connectée n'a rien à rejouer")
    }

    func test_stop_twiceForTheSameConversation_retainsOne() {
        let sut = makeSUT()

        sut.stop(conversationId: "conv-1")
        sut.stop(conversationId: "conv-1")
        sut.stop(conversationId: "conv-2")

        XCTAssertEqual(sut.pendingConversationIds, ["conv-1", "conv-2"],
            "deux appuis sur la même conversation ne font qu'un arrêt à rejouer")
    }

    /// « part une fois, une seule » : le drain VIDE la file, donc une seconde
    /// reconnexion ne réémet rien.
    func test_flushPending_emitsOnceAndEmptiesTheQueue() {
        let sut = makeSUT()
        sut.stop(conversationId: "conv-1")
        sut.stop(conversationId: "conv-2")

        let firstFlush = sut.flushPending()
        let secondFlush = sut.flushPending()

        XCTAssertEqual(firstFlush, ["conv-1", "conv-2"])
        XCTAssertEqual(secondFlush, [], "une seconde reconnexion ne réémet pas un arrêt déjà parti")
        XCTAssertTrue(sut.pendingConversationIds.isEmpty)
    }

    /// Le terme d'un partage est plafonné à 480 minutes côté passerelle
    /// (`durationMinutes ≤ 480`) : un arrêt plus vieux que cela ne peut plus
    /// concerner aucune session vivante.
    func test_flushPending_dropsStopsOlderThanTheLongestSession() {
        let sut = makeSUT()
        sut.stop(conversationId: "conv-stale")

        let waaayLater = Date().addingTimeInterval(LiveLocationStopBuffer.timeToLive + 5)
        let drained = sut.flushPending(now: waaayLater)

        XCTAssertEqual(drained, [], "un arrêt périmé ne se rejoue pas")
        XCTAssertTrue(sut.pendingConversationIds.isEmpty)
    }

    /// Le plafond est DÉRIVÉ du seau de la passerelle (`LOCATION_LIVE_STOP`,
    /// 10 par minute) : au-delà, la rafale de reconnexion serait refusée en
    /// silence. Retenir plus que ce que le serveur accepte n'ajoute rien.
    func test_buffer_capsAtTheGatewayStopBudget_droppingOldest() {
        let sut = makeSUT()
        let overflow = LiveLocationStopBuffer.maxSize + 3

        for i in 0..<overflow { sut.stop(conversationId: "conv-\(i)") }

        let pending = sut.pendingConversationIds
        XCTAssertEqual(pending.count, LiveLocationStopBuffer.maxSize)
        XCTAssertEqual(pending.first, "conv-3")
        XCTAssertEqual(pending.last, "conv-\(overflow - 1)")
    }

    /// **Le branchement, et c'est la moitié que la file seule ne prouve pas.** Sans
    /// lui, un arrêt retenu ne part jamais : le drain est juste et personne ne
    /// l'appelle. Le déclencheur est le passage à VRAI d'`isConnected` — le même
    /// drapeau qui décide de retenir.
    func test_whenTheSocketReconnects_theRetainedStopIsReplayed() {
        MessageSocketManager.shared.isConnected = false
        let sut = LiveLocationStopEmitter(manager: .shared)
        sut.stop(conversationId: "conv-offline")
        XCTAssertEqual(sut.pendingConversationIds, ["conv-offline"])

        MessageSocketManager.shared.isConnected = true

        XCTAssertTrue(sut.pendingConversationIds.isEmpty,
            "la reconnexion doit vider la file : un arrêt retenu PART")
    }

    /// Et elle ne part qu'à la RECONNEXION : une transition vers `false` ne
    /// déclenche rien, sans quoi la rétention serait annulée par le geste même qui
    /// l'a causée.
    func test_whenTheSocketDisconnects_theRetainedStopIsKept() {
        MessageSocketManager.shared.isConnected = true
        let sut = LiveLocationStopEmitter(manager: .shared)
        MessageSocketManager.shared.isConnected = false
        sut.stop(conversationId: "conv-offline")

        XCTAssertEqual(sut.pendingConversationIds, ["conv-offline"])
    }
}
