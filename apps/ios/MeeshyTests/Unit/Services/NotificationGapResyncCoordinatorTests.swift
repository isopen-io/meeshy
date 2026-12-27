import XCTest
import Combine
@testable import Meeshy
@testable import MeeshySDK

/// Compteur thread-safe pour la closure `@Sendable` de resync.
private actor ResyncCounter {
    private(set) var count = 0
    func increment() { count += 1 }
}

/// SyncEngine A5.3 — le coordinateur app-side abonne `SyncSeqTracker.gapDetected`
/// et déclenche une resync (idempotente) des notifications sur trou détecté.
@MainActor
final class NotificationGapResyncCoordinatorTests: XCTestCase {

    /// Attend (borné) que le compteur atteigne `target`, robuste au débounce +
    /// aux hops de queue (vs un `Task.sleep` fixe fragile).
    private func waitForCount(_ counter: ResyncCounter, toReach target: Int, timeout: TimeInterval = 2.0) async -> Int {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            if await counter.count >= target { break }
            try? await Task.sleep(nanoseconds: 20_000_000)
        }
        return await counter.count
    }

    func test_gapEmission_triggersResync_once() async {
        let tracker = SyncSeqTracker()
        let counter = ResyncCounter()
        let sut = NotificationGapResyncCoordinator(
            gapPublisher: tracker.gapDetected.publisher,
            debounce: 0.05,
            resync: { await counter.increment(); return true }
        )
        sut.start()

        // Premier event (pas de gap) puis un trou → une seule resync.
        _ = await tracker.observe(5)
        _ = await tracker.observe(9)

        let count = await waitForCount(counter, toReach: 1)
        XCTAssertEqual(count, 1, "un gap détecté doit déclencher exactement une resync")
    }

    func test_contiguousSeq_doesNotResync() async {
        let tracker = SyncSeqTracker()
        let counter = ResyncCounter()
        let sut = NotificationGapResyncCoordinator(
            gapPublisher: tracker.gapDetected.publisher,
            debounce: 0.05,
            resync: { await counter.increment(); return true }
        )
        sut.start()

        _ = await tracker.observe(5)
        _ = await tracker.observe(6)
        _ = await tracker.observe(7)

        try? await Task.sleep(nanoseconds: 250_000_000)
        let count = await counter.count
        XCTAssertEqual(count, 0, "des seq contigus ne déclenchent aucune resync")
    }

    func test_burstOfGaps_coalescesToOneResync() async {
        let tracker = SyncSeqTracker()
        let counter = ResyncCounter()
        let sut = NotificationGapResyncCoordinator(
            gapPublisher: tracker.gapDetected.publisher,
            debounce: 0.15,
            resync: { await counter.increment(); return true }
        )
        sut.start()

        _ = await tracker.observe(5)
        _ = await tracker.observe(9)   // gap
        _ = await tracker.observe(20)  // gap
        _ = await tracker.observe(40)  // gap

        let count = await waitForCount(counter, toReach: 1)
        // Laisse une fenêtre APRÈS la 1re resync pour prouver qu'aucune 2e ne suit.
        try? await Task.sleep(nanoseconds: 300_000_000)
        let final = await counter.count
        XCTAssertEqual(count, 1)
        XCTAssertEqual(final, 1, "une rafale de gaps doit être coalescée en une seule resync")
    }

    // MARK: - A5.4 — refresh au reconnect

    /// A5.4 — après une coupure socket, le client a raté des events dans la
    /// fenêtre aveugle (le gap detection ne couvre que les events REÇUS) →
    /// `didReconnect` doit déclencher une resync inconditionnelle.
    func test_reconnect_triggersResync() async {
        let reconnect = PassthroughSubject<Void, Never>()
        let counter = ResyncCounter()
        let sut = NotificationGapResyncCoordinator(
            gapPublisher: Empty().eraseToAnyPublisher(),
            reconnectPublisher: reconnect.eraseToAnyPublisher(),
            debounce: 0.05,
            resync: { await counter.increment(); return true }
        )
        sut.start()

        reconnect.send(())

        let count = await waitForCount(counter, toReach: 1)
        XCTAssertEqual(count, 1, "un reconnect doit déclencher une resync des notifications")
    }

    // MARK: - #7000 — le retour au PREMIER PLAN

    /// La suspension est une fenêtre aveugle, exactement comme une coupure
    /// socket : au retour, la boîte se RELIT. `MeeshyApp` y effaçait au
    /// contraire toutes les bannières livrées, sans rien rafraîchir.
    func test_foreground_whenAuthenticated_triggersResync() async {
        let counter = ResyncCounter()
        let sut = NotificationGapResyncCoordinator(
            gapPublisher: Empty().eraseToAnyPublisher(),
            reconnectPublisher: Empty().eraseToAnyPublisher(),
            debounce: 0.05,
            isAuthenticated: { true },
            resync: { await counter.increment(); return true }
        )

        sut.refreshOnForeground()

        let count = await waitForCount(counter, toReach: 1)
        XCTAssertEqual(count, 1, "revenir au premier plan doit relire la liste et le compteur")
    }

    /// `scenePhase == .active` arrive AUSSI sur l'écran de connexion et au
    /// démarrage à froid d'une session expirée : une resync y serait un 401 et
    /// un cache qu'on n'a pas le droit de peupler.
    func test_foreground_whenSignedOut_doesNothing() async {
        let counter = ResyncCounter()
        let sut = NotificationGapResyncCoordinator(
            gapPublisher: Empty().eraseToAnyPublisher(),
            reconnectPublisher: Empty().eraseToAnyPublisher(),
            debounce: 0.05,
            isAuthenticated: { false },
            resync: { await counter.increment(); return true }
        )

        sut.refreshOnForeground()

        try? await Task.sleep(nanoseconds: 250_000_000)
        let count = await counter.count
        XCTAssertEqual(count, 0, "sans session, le premier plan ne déclenche aucune lecture")
    }

    // MARK: - #26645 — un retour d'arrière-plan ne relit qu'une fois

    private func makeResumeSUT(
        reconnect: PassthroughSubject<Void, Never>, counter: ResyncCounter, grace: TimeInterval, isAuthenticated: Bool = true
    ) -> NotificationGapResyncCoordinator {
        let sut = NotificationGapResyncCoordinator(
            gapPublisher: Empty().eraseToAnyPublisher(),
            reconnectPublisher: reconnect.eraseToAnyPublisher(),
            debounce: 0.05,
            reconnectionGrace: grace,
            isAuthenticated: { isAuthenticated },
            resync: { await counter.increment(); return true }
        )
        sut.start()
        return sut
    }

    func test_resume_whenTheSocketReconnects_readsTheListOnce() async {
        let reconnect = PassthroughSubject<Void, Never>()
        let counter = ResyncCounter()
        let sut = makeResumeSUT(reconnect: reconnect, counter: counter, grace: 0.4)

        sut.refreshAfterReconnection()
        reconnect.send(())

        let first = await waitForCount(counter, toReach: 1)
        _ = await cancellableSleep(for: .milliseconds(600))
        let final = await counter.count
        XCTAssertEqual(first, 1)
        XCTAssertEqual(final, 1, "la relecture du retour se retire devant celle de la reconnexion")
    }

    func test_resume_whenNoReconnectionComes_stillReadsTheList() async {
        let counter = ResyncCounter()
        let sut = makeResumeSUT(reconnect: PassthroughSubject(), counter: counter, grace: 0.1)

        sut.refreshAfterReconnection()

        let count = await waitForCount(counter, toReach: 1)
        XCTAssertEqual(count, 1)
    }

    func test_resume_whenSignedOut_doesNothing() async {
        let counter = ResyncCounter()
        let sut = makeResumeSUT(reconnect: PassthroughSubject(), counter: counter, grace: 0.05, isAuthenticated: false)

        sut.refreshAfterReconnection()

        _ = await cancellableSleep(for: .milliseconds(250))
        let count = await counter.count
        XCTAssertEqual(count, 0)
    }

    // MARK: - #18916 — la cloche ouverte apprend que la liste a été relue

    /// Le cache et le compteur sont remplacés par la resync, mais une cloche
    /// OUVERTE n'en sait rien : `notification:new` n'est pas rejoué. La resync
    /// réussie l'annonce, et c'est tout ce que la cloche écoute.
    func test_resync_whenItReadTheServedList_announcesResynced() async {
        let reconnect = PassthroughSubject<Void, Never>()
        let sut = NotificationGapResyncCoordinator(
            gapPublisher: Empty().eraseToAnyPublisher(),
            reconnectPublisher: reconnect.eraseToAnyPublisher(),
            debounce: 0.05,
            resync: { true }
        )
        var announcements = 0
        let watch = sut.resynced.sink { announcements += 1 }
        sut.start()

        reconnect.send(())
        for _ in 0..<200 where announcements == 0 {
            try? await Task.sleep(nanoseconds: 10_000_000)
        }
        watch.cancel()

        XCTAssertEqual(announcements, 1, "une resync qui a relu la liste servie l'annonce")
    }

    /// Hors ligne, la resync échoue : rien n'a été relu, et l'annoncer ferait
    /// repartir la cloche au réseau pour poser un état d'erreur sur ses lignes.
    func test_resync_whenItFailed_announcesNothing() async {
        let counter = ResyncCounter()
        let reconnect = PassthroughSubject<Void, Never>()
        let sut = NotificationGapResyncCoordinator(
            gapPublisher: Empty().eraseToAnyPublisher(),
            reconnectPublisher: reconnect.eraseToAnyPublisher(),
            debounce: 0.05,
            resync: { await counter.increment(); return false }
        )
        var announcements = 0
        let watch = sut.resynced.sink { announcements += 1 }
        sut.start()

        reconnect.send(())
        let count = await waitForCount(counter, toReach: 1)
        try? await Task.sleep(nanoseconds: 100_000_000)
        watch.cancel()

        XCTAssertEqual(count, 1)
        XCTAssertEqual(announcements, 0, "une resync qui n'a rien relu n'annonce rien")
    }

    // MARK: - #7000 — garde de source sur MeeshyApp

    /// **Le geste effacé, mesuré là où il vivait.**
    ///
    /// `removeAllDeliveredNotifications()` est un effet SYSTÈME sur
    /// `UNUserNotificationCenter` : aucun témoin de comportement ne peut
    /// l'observer depuis la racine SwiftUI, et son retrait ne fait rougir
    /// aucun test. La seule mesure possible est la SOURCE. Le retrait de
    /// bannières est désormais borné à ce qu'on vient de consommer
    /// (`NotificationActionHandler.removeDeliveredNotifications(matching:)`),
    /// jamais global.
    func test_meeshyApp_neverClearsEveryDeliveredBanner() throws {
        // Les COMMENTAIRES sont dépouillés avant la mesure : celui qui explique
        // le retrait NOMME la fonction retirée, et une garde par sous-chaîne
        // lue sur la source brute rougit sur sa propre explication.
        let source = AppSourceGuard.stripComments(
            try meeshyAppSource()
        )

        XCTAssertFalse(
            source.contains("removeAllDeliveredNotifications"),
            """
            `MeeshyApp` efface toutes les bannières livrées. Ce geste retire celles d'AUTRES \
            conversations, s'exécute même sans session, et ne rafraîchit ni la cloche ni le badge : \
            on vide le seul endroit où l'utilisateur peut encore lire ce qu'il a manqué. \
            Le retrait doit être borné aux threads consommés (#6999).
            """
        )
    }

    func test_meeshyApp_refreshesNotificationsOnForeground() throws {
        // Même dépouillement que sa jumelle ci-dessus, pour la raison
        // SYMÉTRIQUE : une garde de PRÉSENCE lue sur la source brute verdirait
        // sur un appel mis en commentaire — c'est-à-dire sur une intention,
        // jamais sur un effet.
        let source = AppSourceGuard.stripComments(
            try meeshyAppSource()
        )

        XCTAssertTrue(
            source.contains("NotificationGapResyncCoordinator.shared.refreshOnForeground()"),
            "le retour au premier plan doit RELIRE la boîte — sinon cloche et badge restent périmés"
        )
    }

    /// #26645 — au retour d'un vrai arrière-plan, c'est la reconnexion qui relit ; sauf pendant un appel, où les
    /// sockets n'ont pas été coupés et où aucune reconnexion ne viendra.
    func test_meeshyApp_leavesTheResumeReadToTheReconnection() throws {
        let source = AppSourceGuard.stripComments(try meeshyAppSource())

        XCTAssertTrue(source.contains("if returnsFromBackground, !CallManagerHost.shared.isCallActiveForAudioGuard {"))
        XCTAssertTrue(source.contains("NotificationGapResyncCoordinator.shared.refreshAfterReconnection()"))
    }

    /// `MeeshyApp.swift` et `MeeshyApp+Lifecycle.swift`, où vivent les crochets
    /// d'arrière-plan et de retour depuis qu'ils ont quitté la fenêtre principale.
    private func meeshyAppSource() throws -> String {
        let root = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()  // …/MeeshyTests/Unit/Services
            .deletingLastPathComponent()  // …/MeeshyTests/Unit
            .deletingLastPathComponent()  // …/MeeshyTests
            .deletingLastPathComponent()  // …/apps/ios
        return try ["Meeshy/MeeshyApp.swift", "Meeshy/MeeshyApp+Lifecycle.swift"]
            .map { try String(contentsOf: root.appendingPathComponent($0), encoding: .utf8) }
            .joined(separator: "\n")
    }
}
