import Combine
import XCTest
@testable import MeeshySDK

/// #26645 — ouvrir une conversation ou un post ne dit « lu » à la passerelle que s'il reste quelque chose à lire. Ce qu'on
/// compte ici : les POST qui partent, sur une cloche remplie par une vraie page de `GET /notifications`.
///
/// La décision lit le cache AVANT qu'il soit patché : le patch remis devant elle, la ligne non lue serait déjà lue quand on
/// la cherche, et sa requête ne partirait plus. Le compteur servi est donc laissé un temps en retard (`unread: 0`) : seule
/// la ligne dit alors qu'il reste à lire.
@MainActor
final class NotificationContextReadRequestsTests: XCTestCase {

    private struct Refused: Error {}

    private actor Gateway {
        private(set) var conversations: [String] = []
        private(set) var posts: [String] = []
        /// Les `GET /notifications/unread-count` : le compteur a sa requête, que l'ouverture parle ou se taise.
        private(set) var countReads = 0
        private var refusals: Int

        init(refusals: Int) { self.refusals = refusals }

        func markConversation(_ id: String) throws {
            conversations.append(id)
            try answer()
        }

        func markPost(_ id: String) throws {
            posts.append(id)
            try answer()
        }

        func countWasRead() {
            countReads += 1
        }

        private func answer() throws {
            guard refusals > 0 else { return }
            refusals -= 1
            throw Refused()
        }
    }

    /// Retient une requête en route jusqu'à ce que le test la laisse arriver.
    private actor Door {
        private var waiting: [CheckedContinuation<Void, Never>] = []
        private var isOpen = false

        var isAwaited: Bool { !waiting.isEmpty }

        func pass() async {
            guard !isOpen else { return }
            await withCheckedContinuation { waiting.append($0) }
        }

        func open() {
            isOpen = true
            waiting.forEach { $0.resume() }
            waiting = []
        }
    }

    private let manager = NotificationToastManager.shared
    private let coordinator = NotificationCoordinator.shared

    override func setUp() async throws {
        try await super.setUp()
        try await startAfresh()
    }

    override func tearDown() async throws {
        try await startAfresh()
        manager.readUnreadCount = { try await NotificationService.shared.unreadCount() }
        manager.sendConversationRead = { _ = try await NotificationService.shared.markConversationRead(conversationId: $0) }
        manager.sendPostRead = { _ = try await NotificationService.shared.markPostRead(postId: $0) }
        try await super.tearDown()
    }

    private func startAfresh() async throws {
        manager.reset()
        manager.forgetOpenConversations()
        manager.lastUnreadRefreshAt = nil
        coordinator.counter = NotificationCounterFreshness()
        coordinator.setInAppNotificationUnread(0)
        try await CacheCoordinator.shared.notifications.save([], for: "all")
        await CacheCoordinator.shared.notifications.flushDirtyKeys()
    }

    /// Une passerelle joignable, socket connecté.
    private func serving(refusals: Int = 0) -> Gateway {
        let gateway = Gateway(refusals: refusals)
        coordinator.counter.connectionOpened()
        manager.readUnreadCount = {
            await gateway.countWasRead()
            return await NotificationCoordinator.shared.inAppNotificationUnread
        }
        manager.sendConversationRead = { try await gateway.markConversation($0) }
        manager.sendPostRead = { try await gateway.markPost($0) }
        return gateway
    }

    // MARK: - La cloche

    private func row(_ id: String, conversation: String, read: Bool, expiresAt: Date? = nil) -> String {
        row(id, type: "message_reaction", context: #""conversationId": "\#(conversation)", "messageId": "m-1""#, read: read, expiresAt: expiresAt)
    }

    private func row(_ id: String, post: String, read: Bool) -> String {
        row(id, type: "post_comment", context: #""postId": "\#(post)", "commentId": "co-1""#, read: read)
    }

    /// `expiresAt` : la passerelle l'omet quand la notification ne périme pas.
    private func row(_ id: String, type: String, context: String, read: Bool, expiresAt: Date? = nil) -> String {
        let readAt = read ? #""2026-12-27T10:00:00.000Z""# : "null"
        let expiry = expiresAt.map { #", "expiresAt": "\#(WireDate.string(from: $0))""# } ?? ""
        return """
        {
          "id": "\(id)", "userId": "u1", "type": "\(type)", "priority": "normal",
          "title": "Alice", "subtitle": null, "content": "Bravo",
          "actor": { "id": "a1", "username": "alice", "displayName": "Alice", "avatar": null },
          "context": { \(context) },
          "metadata": {},
          "state": { "isRead": \(read), "readAt": \(readAt), "createdAt": "2026-12-27T09:00:00.000Z"\(expiry) },
          "delivery": { "emailSent": false, "pushSent": true }
        }
        """
    }

    /// Ce que laisse la relecture d'une reprise : la page servie au cache, son compteur à la cloche. `asked` : le repère pris
    /// au départ de la requête, quand le socket a bougé pendant l'aller-retour.
    private func bell(_ rows: [String], unread: Int, asked: NotificationCounterReading? = nil) async throws {
        let page = """
        {
          "success": true,
          "data": [\(rows.joined(separator: ","))],
          "pagination": { "total": 40, "offset": 0, "limit": 30, "hasMore": false, "nextCursor": null, "form": "offset" },
          "unreadCount": \(unread)
        }
        """
        let reading = asked ?? coordinator.counterReading
        let served = try JSONDecoder().decode(NotificationListResponse.self, from: Data(page.utf8))
        try await CacheCoordinator.shared.notifications.save(served.data, for: "all")
        manager.adoptUnreadCount(try XCTUnwrap(served.unreadCount), read: reading)
    }

    private func arrive(_ row: String) async throws {
        let arrived = try JSONDecoder().decode(APINotification.self, from: Data(row.utf8))
        await CacheCoordinator.shared.notifications.prependToExisting(arrived, for: "all")
    }

    private func unreadRows() async -> [String] {
        let cached = await CacheCoordinator.shared.notifications.loadIgnoringExpiry(for: "all")
        return (cached?.items ?? []).filter { !$0.isRead }.map(\.id)
    }

    /// Le socket tombe puis revient : la liste gardée date alors d'avant la coupure.
    private func reconnect() async {
        await CacheCoordinator.shared.notifications.debugRewindFetchTimestamp(by: 60, for: "all")
        coordinator.counter.connectionLost()
        coordinator.counter.connectionOpened()
    }

    /// L'app rouverte le lendemain : la cloche du disque date d'hier, le socket vient de s'ouvrir.
    private func reopenTheAppTheDayAfter() async {
        await CacheCoordinator.shared.notifications.debugRewindFetchTimestamp(by: 86_400, for: "all")
        coordinator.counter = NotificationCounterFreshness()
        coordinator.counter.connectionOpened()
    }

    /// Une liste lue une demi-minute avant que le socket s'ouvre.
    private func readTheListThenOpenTheConnection(_ rows: [String], unread: Int) async throws {
        coordinator.counter.connectionLost(at: Date().addingTimeInterval(-60))
        try await bell(rows, unread: unread)
        await CacheCoordinator.shared.notifications.debugRewindFetchTimestamp(by: 30, for: "all")
        coordinator.counter.connectionOpened()
    }

    private func waitUntil(timeout: TimeInterval = 2, _ predicate: () async -> Bool) async -> Bool {
        let deadline = Date().addingTimeInterval(timeout)
        repeat {
            if await predicate() { return true }
            _ = await cancellableSleep(for: .milliseconds(10))
        } while Date() < deadline
        return await predicate()
    }

    // MARK: - Les gestes

    private func openConversation(_ id: String) async {
        manager.onConversationOpened(id)
        await manager.readTasks[.conversation(id: id)]?.value
        manager.onConversationClosed(id)
    }

    private func openPost(_ id: String) async {
        manager.onPostOpened(id)
        await manager.readTasks[.post(id: id)]?.value
        manager.onPostClosed(id)
    }

    /// Cinq secondes plus tard : plus rien ne retient l'ouverture suivante.
    private func letTheIntervalPass() {
        manager.readsSentAt = [:]
        manager.readsRefusedAt = [:]
    }

    /// Ce que la cloche montée apprend : les lignes à repeindre non lues.
    private func givenBack(during gestures: () async -> Void) async -> [[String]] {
        var ids: [[String]] = []
        let listening = manager.notificationReadsGivenBack.sink { ids.append($0) }
        await gestures()
        listening.cancel()
        return ids
    }

    // MARK: - Une conversation

    func test_openingAConversation_theBellHoldsNothingUnreadForIt_sendsNothing() async throws {
        let gateway = serving()
        try await bell([row("n1", conversation: "c-lue", read: true), row("n2", conversation: "c-autre", read: false)], unread: 0)
        manager.lastUnreadRefreshAt = nil

        await openConversation("c-lue")
        let sent = await gateway.conversations
        XCTAssertEqual(sent, [])
        let unread = await unreadRows()
        XCTAssertEqual(unread, ["n2"], "les lignes des autres conversations restent non lues")
        let countReads = await gateway.countReads
        XCTAssertEqual(countReads, 1, "sans compteur poussé sur cette connexion, il se demande encore")

        await openConversation("c-autre")
        let sentNext = await gateway.conversations
        XCTAssertEqual(sentNext, ["c-autre"])
    }

    /// Le compteur poussé sur cette connexion : l'ouverture ne coûte plus rien, ni lecture ni compteur.
    func test_openingAConversation_theBellHoldsNothingUnread_andTheSocketDeliveredTheCount_asksForNothing() async throws {
        let gateway = serving()
        try await bell([row("n1", conversation: "c1", read: true)], unread: 0)
        coordinator.applyInAppNotificationCounts(total: 40, unread: 0)

        await openConversation("c1")

        let sent = await gateway.conversations
        XCTAssertEqual(sent, [])
        let countReads = await gateway.countReads
        XCTAssertEqual(countReads, 0)
    }

    func test_openingAConversation_withAnUnreadRow_sendsOneRequest_andReadsTheRow() async throws {
        let gateway = serving()
        try await bell([row("n1", conversation: "c1", read: false)], unread: 0)

        await openConversation("c1")

        let sent = await gateway.conversations
        XCTAssertEqual(sent, ["c1"])
        let unread = await unreadRows()
        XCTAssertEqual(unread, [])
    }

    /// Une cloche vide ne sait rien, la requête part ; sa première page servie, c'est la ligne qui décide.
    func test_openingAConversation_onAnEmptyBell_sendsOneRequest() async throws {
        let gateway = serving()
        try await bell([], unread: 0)

        await openConversation("c1")
        let sent = await gateway.conversations
        XCTAssertEqual(sent, ["c1"])

        try await bell([row("n1", conversation: "c2", read: false)], unread: 0)
        await openConversation("c2")
        let sentNext = await gateway.conversations
        XCTAssertEqual(sentNext, ["c1", "c2"])
    }

    func test_reopeningAConversation_withinFiveSeconds_sendsNothingMore() async throws {
        let gateway = serving()
        try await bell([row("n1", conversation: "c1", read: false)], unread: 0)

        await openConversation("c1")
        await openConversation("c1")

        let sent = await gateway.conversations
        XCTAssertEqual(sent, ["c1"])
    }

    /// Une ligne arrivée depuis n'est pas dans la lecture déjà dite : la lire ici sans la dire la laisserait non lue
    /// là-bas, pour toujours.
    func test_reopeningAConversation_withinFiveSeconds_tellsTheRowThatCameSince() async throws {
        let gateway = serving()
        try await bell([row("n1", conversation: "c1", read: false)], unread: 0)

        await openConversation("c1")
        try await arrive(row("n2", conversation: "c1", read: false))
        await openConversation("c1")

        let sent = await gateway.conversations
        XCTAssertEqual(sent, ["c1", "c1"])
        let unread = await unreadRows()
        XCTAssertEqual(unread, [])
    }

    /// Le push touché puis l'écran qui s'ouvre : deux gestes dans le même tour, une seule requête.
    func test_consumingAndOpeningAConversationAtOnce_sendsOneRequest() async throws {
        let gateway = serving()
        try await bell([row("n1", conversation: "c1", read: false)], unread: 0)

        manager.onConversationMarkedRead("c1")
        await openConversation("c1")

        let sent = await gateway.conversations
        XCTAssertEqual(sent, ["c1"])
    }

    /// Requête encore en route sur un réseau lent : ce qui est arrivé depuis se lit quand même à la réouverture.
    func test_reopeningAConversation_whileItsRequestIsStillOut_readsTheRowThatCameSince() async throws {
        let gateway = serving()
        let door = Door()
        manager.sendConversationRead = { id in
            await door.pass()
            try await gateway.markConversation(id)
        }
        try await bell([row("n1", conversation: "c1", read: false)], unread: 0)

        manager.onConversationOpened("c1")
        let requestIsOut = await waitUntil { await door.isAwaited }
        XCTAssertTrue(requestIsOut)
        manager.onConversationClosed("c1")
        try await arrive(row("n2", conversation: "c1", read: false))
        manager.onConversationOpened("c1")
        await door.open()

        let bothAreTold = await waitUntil { await gateway.conversations == ["c1", "c1"] }
        XCTAssertTrue(bothAreTold, "la première requête est partie avant n2 : elle ne le couvre pas")
        let everythingIsRead = await waitUntil { await self.unreadRows().isEmpty }
        XCTAssertTrue(everythingIsRead)
    }

    /// Un aller-retour pendant l'envoi, sans rien de neuf : la requête en route suffit.
    func test_reopeningAConversation_whileItsRequestIsStillOut_withNothingNew_sendsNothingMore() async throws {
        let gateway = serving()
        let door = Door()
        manager.sendConversationRead = { id in
            await door.pass()
            try await gateway.markConversation(id)
        }
        try await bell([row("n1", conversation: "c1", read: false)], unread: 0)

        manager.onConversationOpened("c1")
        let requestIsOut = await waitUntil { await door.isAwaited }
        XCTAssertTrue(requestIsOut)
        manager.onConversationClosed("c1")
        manager.onConversationOpened("c1")
        let telling = manager.readTasks[.conversation(id: "c1")]
        await door.open()
        await telling?.value

        let sent = await gateway.conversations
        XCTAssertEqual(sent, ["c1"])
    }

    // MARK: - Une conversation, quand la cloche ne sait pas tout

    /// Un fil déjà lu n'envoie plus d'accusé (#26650) : une réaction au-delà des trente lignes gardées resterait non lue.
    func test_openingAConversation_theGatewayCountsMoreUnreadThanTheBellHolds_sendsOneRequest() async throws {
        let gateway = serving()
        try await bell([row("n1", conversation: "c1", read: true), row("n2", conversation: "c2", read: false)], unread: 4)

        await openConversation("c1")

        let sent = await gateway.conversations
        XCTAssertEqual(sent, ["c1"])
    }

    /// Un push muet écrit le badge des conversations dans la pastille : ce n'est pas le compte de la cloche.
    func test_openingAConversation_theBellBadgeWasOverwrittenByASilentPush_stillFollowsTheGatewayCount() async throws {
        let gateway = serving()
        try await bell([row("n1", conversation: "c1", read: true), row("n2", conversation: "c2", read: false)], unread: 4)
        coordinator.setInAppNotificationUnread(1)

        await openConversation("c1")

        let sent = await gateway.conversations
        XCTAssertEqual(sent, ["c1"])
    }

    /// La passerelle de production ne pousse rien à la connexion : jusqu'à la relecture, rien ne dit que la cloche est complète.
    func test_openingAConversation_noCountSinceTheConnectionWasLost_sendsOneRequest() async throws {
        let gateway = serving()
        try await bell([row("n1", conversation: "c1", read: true)], unread: 0)
        await reconnect()

        await openConversation("c1")

        let sent = await gateway.conversations
        XCTAssertEqual(sent, ["c1"])
    }

    /// Au retour, le compteur est poussé AVANT que la liste soit relue. `n2` a pu être lue ailleurs, et le non-lu compté
    /// être une réaction de `c1` que la liste ignore : l'égalité des deux nombres ne prouve rien. Relue, elle prouve.
    func test_openingAConversation_theListDatesFromBeforeTheCut_sendsOneRequest_thenNoneOnceReadAgain() async throws {
        let rows = [row("n1", conversation: "c1", read: true), row("n2", conversation: "c2", read: false)]
        let gateway = serving()
        try await bell(rows, unread: 1)
        await reconnect()
        coordinator.applyInAppNotificationCounts(total: 40, unread: 1)

        await openConversation("c1")
        let sent = await gateway.conversations
        XCTAssertEqual(sent, ["c1"])

        try await bell(rows, unread: 1)
        letTheIntervalPass()
        await openConversation("c1")
        let sentNext = await gateway.conversations
        XCTAssertEqual(sentNext, ["c1"])
    }

    /// Liste relue, PUIS socket ouvert : ce qui est arrivé entre les deux n'est ni dans la liste ni dans son compte. Une
    /// passerelle qui pousse le compteur à la connexion le redit aussitôt ; celle de production se tait, et la requête part.
    func test_openingAConversation_theListWasReadBeforeTheConnectionOpened_sendsOneRequest() async throws {
        let gateway = serving()
        coordinator.counter.connectionLost()
        try await bell([row("n1", conversation: "c1", read: true)], unread: 0)
        coordinator.counter.connectionOpened()
        manager.lastUnreadRefreshAt = nil

        await openConversation("c1")
        let sent = await gateway.conversations
        XCTAssertEqual(sent, ["c1"])

        await openConversation("c2")
        let sentNext = await gateway.conversations
        XCTAssertEqual(sentNext, ["c1"], "l'ouverture de c1 a relu le compte : la cloche prouve de nouveau")
    }

    func test_openingAConversation_theCountPushedAtTheConnection_provesTheListReadBefore() async throws {
        let gateway = serving()
        coordinator.counter.connectionLost()
        try await bell([row("n1", conversation: "c1", read: true)], unread: 0)
        coordinator.applyInAppNotificationCounts(total: 40, unread: 0)
        coordinator.counter.connectionOpened()

        await openConversation("c1")

        let sent = await gateway.conversations
        XCTAssertEqual(sent, [])
    }

    /// Demandés avant l'ouverture et arrivés après, la liste et son compte ignorent ce qui s'est passé entre les deux.
    func test_openingAConversation_theListWasAskedBeforeTheConnectionOpened_sendsOneRequest() async throws {
        let gateway = serving()
        coordinator.counter.connectionLost()
        let asked = coordinator.counterReading
        coordinator.counter.connectionOpened()
        try await bell([row("n1", conversation: "c1", read: true)], unread: 0, asked: asked)

        await openConversation("c1")

        let sent = await gateway.conversations
        XCTAssertEqual(sent, ["c1"])
    }

    /// La passerelle ne compte plus une notification périmée : gardée non lue, elle tiendrait lieu de la réaction de `c1`
    /// que la cloche ignore.
    func test_openingAConversation_anExpiredRowOfAnotherOne_doesNotStandForTheOneTheBellIgnores() async throws {
        let gateway = serving()
        let expired = row("n2", conversation: "c2", read: false, expiresAt: Date().addingTimeInterval(-60))
        try await bell([row("n1", conversation: "c1", read: true), expired], unread: 1)

        await openConversation("c1")

        let sent = await gateway.conversations
        XCTAssertEqual(sent, ["c1"])
    }

    func test_openingAConversation_aRowThatHasNotExpiredYet_stillCounts() async throws {
        let gateway = serving()
        let ephemeral = row("n2", conversation: "c2", read: false, expiresAt: Date().addingTimeInterval(3_600))
        try await bell([row("n1", conversation: "c1", read: true), ephemeral], unread: 1)

        await openConversation("c1")

        let sent = await gateway.conversations
        XCTAssertEqual(sent, [])
    }

    /// Socket coupé, liste relue par une requête : ce qui arrive ensuite ne s'annonce pas.
    func test_openingAConversation_whileTheConnectionIsDown_sendsOneRequest() async throws {
        let gateway = serving()
        coordinator.counter.connectionLost()
        try await bell([row("n1", conversation: "c1", read: true)], unread: 0)

        await openConversation("c1")

        let sent = await gateway.conversations
        XCTAssertEqual(sent, ["c1"])
    }

    /// Lire ici ce que la passerelle a refusé cacherait un non-lu qu'elle compte encore.
    func test_openingAConversation_refused_givesBackTheRowsItRead_andOnlyThem() async throws {
        let gateway = serving(refusals: 1)
        try await bell([row("n1", conversation: "c1", read: false), row("n2", conversation: "c1", read: true)], unread: 1)

        let repainted = await givenBack { await openConversation("c1") }

        let sent = await gateway.conversations
        XCTAssertEqual(sent, ["c1"])
        let unread = await unreadRows()
        XCTAssertEqual(unread, ["n1"])
        XCTAssertEqual(repainted, [["n1"]])
    }

    /// Refusée là-bas, la ligne est rendue : la réouverture suivante la redit.
    func test_openingAConversation_afterARefusal_tellsTheGatewayAgain() async throws {
        let gateway = serving(refusals: 1)
        try await bell([row("n1", conversation: "c1", read: false)], unread: 1)

        await openConversation("c1")
        letTheIntervalPass()
        await openConversation("c1")

        let sent = await gateway.conversations
        XCTAssertEqual(sent, ["c1", "c1"])
    }

    // MARK: - Un post

    func test_openingAPost_theBellHoldsNothingUnreadForIt_sendsNothing() async throws {
        let gateway = serving()
        try await bell([row("n1", post: "p-lu", read: true), row("n2", post: "p-autre", read: false)], unread: 1)

        await openPost("p-lu")
        let sent = await gateway.posts
        XCTAssertEqual(sent, [])
        let unread = await unreadRows()
        XCTAssertEqual(unread, ["n2"])

        await openPost("p-autre")
        let sentNext = await gateway.posts
        XCTAssertEqual(sentNext, ["p-autre"])
    }

    func test_openingAPost_withAnUnreadRow_sendsOneRequest_andReadsTheRow() async throws {
        let gateway = serving()
        try await bell([row("n1", post: "p1", read: false)], unread: 1)

        await openPost("p1")

        let sent = await gateway.posts
        XCTAssertEqual(sent, ["p1"])
        let unread = await unreadRows()
        XCTAssertEqual(unread, [])
    }

    func test_openingAPost_onAnEmptyBell_sendsOneRequest() async throws {
        let gateway = serving()
        try await bell([], unread: 0)

        await openPost("p1")
        let sent = await gateway.posts
        XCTAssertEqual(sent, ["p1"])

        try await bell([row("n1", post: "p2", read: false)], unread: 1)
        await openPost("p2")
        let sentNext = await gateway.posts
        XCTAssertEqual(sentNext, ["p1", "p2"])
    }

    func test_reopeningAPost_withinFiveSeconds_sendsNothingMore() async throws {
        let gateway = serving()
        try await bell([row("n1", post: "p1", read: false)], unread: 1)

        await openPost("p1")
        await openPost("p1")

        let sent = await gateway.posts
        XCTAssertEqual(sent, ["p1"])
    }

    func test_reopeningAPost_withinFiveSeconds_tellsTheCommentThatCameSince() async throws {
        let gateway = serving()
        try await bell([row("n1", post: "p1", read: false)], unread: 1)

        await openPost("p1")
        try await arrive(row("n2", post: "p1", read: false))
        await openPost("p1")

        let sent = await gateway.posts
        XCTAssertEqual(sent, ["p1", "p1"])
        let unread = await unreadRows()
        XCTAssertEqual(unread, [])
    }

    func test_openingAPost_refused_givesBackTheRowsItRead_andOnlyThem() async throws {
        let gateway = serving(refusals: 1)
        try await bell([row("n1", post: "p1", read: false), row("n2", post: "p1", read: true)], unread: 1)

        let repainted = await givenBack { await openPost("p1") }

        let sent = await gateway.posts
        XCTAssertEqual(sent, ["p1"])
        let unread = await unreadRows()
        XCTAssertEqual(unread, ["n1"])
        XCTAssertEqual(repainted, [["n1"]])
    }

    /// Un refus ferme la fenêtre lui aussi, sans quoi chaque réouverture d'une passerelle débordée la rappellerait. La
    /// ligne reste non lue, dans le cache comme sur la cloche montée ; la fenêtre passée, l'ouverture la redit.
    func test_reopeningAPost_afterARefusal_waitsForTheInterval_thenTellsAgain() async throws {
        let gateway = serving(refusals: 1)
        try await bell([row("n1", post: "p1", read: false)], unread: 1)
        await openPost("p1")

        let repainted = await givenBack { await openPost("p1") }
        let sent = await gateway.posts
        XCTAssertEqual(sent, ["p1"])
        let unread = await unreadRows()
        XCTAssertEqual(unread, ["n1"])
        XCTAssertEqual(repainted, [["n1"]])

        letTheIntervalPass()
        await openPost("p1")
        let sentNext = await gateway.posts
        XCTAssertEqual(sentNext, ["p1", "p1"])
        let unreadNext = await unreadRows()
        XCTAssertEqual(unreadNext, [])
    }

    func test_reopeningAPost_whileItsRequestIsStillOut_readsTheCommentThatCameSince() async throws {
        let gateway = serving()
        let door = Door()
        manager.sendPostRead = { id in
            await door.pass()
            try await gateway.markPost(id)
        }
        try await bell([row("n1", post: "p1", read: false)], unread: 0)

        manager.onPostOpened("p1")
        let requestIsOut = await waitUntil { await door.isAwaited }
        XCTAssertTrue(requestIsOut)
        manager.onPostClosed("p1")
        try await arrive(row("n2", post: "p1", read: false))
        manager.onPostOpened("p1")
        await door.open()

        let bothAreTold = await waitUntil { await gateway.posts == ["p1", "p1"] }
        XCTAssertTrue(bothAreTold, "la première requête est partie avant n2 : elle ne le couvre pas")
        let everythingIsRead = await waitUntil { await self.unreadRows().isEmpty }
        XCTAssertTrue(everythingIsRead)
    }

    /// Les cinq secondes protègent une requête partie : une ouverture muette ne fait pas taire la suivante.
    func test_reopeningAPost_afterASilentOpening_tellsTheCommentThatCameSince() async throws {
        let gateway = serving()
        try await bell([row("n1", post: "p1", read: true)], unread: 0)

        await openPost("p1")
        try await arrive(row("n2", post: "p1", read: false))
        await openPost("p1")

        let sent = await gateway.posts
        XCTAssertEqual(sent, ["p1"])
    }

    /// Deux commentaires reçus app fermée : la cloche d'hier les ignore, et la passerelle ne marque un post qu'à sa
    /// première vue. Relue, la cloche prouve de nouveau.
    func test_openingAPost_withYesterdaysBell_sendsOneRequest_thenNoneOnceReadAgain() async throws {
        let gateway = serving()
        try await bell([row("n1", post: "p-autre", read: true)], unread: 0)
        await reopenTheAppTheDayAfter()

        await openPost("p1")
        let sent = await gateway.posts
        XCTAssertEqual(sent, ["p1"])

        try await bell([row("n1", post: "p-autre", read: true)], unread: 2)
        await openPost("p2")
        let sentNext = await gateway.posts
        XCTAssertEqual(sentNext, ["p1"])
    }

    /// Le lancement : la liste se lit PUIS le socket s'ouvre. Un commentaire arrivé entre les deux n'est ni dans la liste ni
    /// annoncé, et la passerelle ne marque un post qu'à sa première vue. Le compte relu par cette ouverture prouve ensuite.
    func test_openingAPost_theListWasReadBeforeTheConnectionOpened_sendsOneRequest() async throws {
        let gateway = serving()
        try await readTheListThenOpenTheConnection([row("n1", post: "p1", read: true)], unread: 0)
        manager.lastUnreadRefreshAt = nil

        await openPost("p1")
        let sent = await gateway.posts
        XCTAssertEqual(sent, ["p1"])

        await openPost("p2")
        let sentNext = await gateway.posts
        XCTAssertEqual(sentNext, ["p1"], "l'ouverture de p1 a relu le compte : la cloche prouve de nouveau")
    }

    /// Une passerelle qui pousse le compte à la connexion le redit : égal à ce que la liste porte, rien n'est arrivé.
    func test_openingAPost_theCountPushedAtTheConnection_provesTheListReadBefore() async throws {
        let gateway = serving()
        try await readTheListThenOpenTheConnection([row("n1", post: "p1", read: true)], unread: 0)
        coordinator.applyInAppNotificationCounts(total: 40, unread: 0)

        await openPost("p1")

        let sent = await gateway.posts
        XCTAssertEqual(sent, [])
    }

    /// La liste demandée avant l'ouverture et arrivée après date de sa demande, que le compte ait été poussé entre-temps
    /// (la passerelle de `dev`) ou non (celle de production).
    func test_openingAPost_theListWasAskedBeforeTheConnectionOpened_sendsOneRequest() async throws {
        for isCountPushed in [true, false] {
            try await startAfresh()
            let gateway = serving()
            coordinator.counter.connectionLost(at: Date().addingTimeInterval(-60))
            let asked = coordinator.counterReading
            coordinator.counter.connectionOpened(at: Date().addingTimeInterval(-30))
            if isCountPushed { coordinator.applyInAppNotificationCounts(total: 40, unread: 1) }
            try await bell([row("n1", post: "p1", read: true)], unread: 0, asked: asked)
            await CacheCoordinator.shared.notifications.debugRewindFetchTimestamp(by: 1, for: "all")

            await openPost("p1")

            let sent = await gateway.posts
            XCTAssertEqual(sent, ["p1"], "compte poussé à la connexion : \(isCountPushed)")
        }
    }

    /// Socket coupé : un commentaire qui arrive ne s'annonce pas, l'absence de ligne ne dit rien.
    func test_openingAPost_whileTheConnectionIsDown_sendsOneRequest() async throws {
        let gateway = serving()
        coordinator.counter.connectionLost()
        try await bell([row("n1", post: "p1", read: true)], unread: 0)

        await openPost("p1")

        let sent = await gateway.posts
        XCTAssertEqual(sent, ["p1"])
    }

    /// Dans un lecteur où les contenus d'autrui défilent, la première vue de chacun suffit : c'est elle qui marque.
    func test_sweepingThroughTenSlidesOfSomeoneElse_withYesterdaysBell_sendsNothing() async throws {
        let gateway = serving()
        try await bell([row("n1", post: "p-autre", read: false)], unread: 1)
        await reopenTheAppTheDayAfter()

        for slide in 0..<10 {
            manager.onPostOpened("slide-\(slide)", trustsFirstView: true)
            await manager.readTasks[.post(id: "slide-\(slide)")]?.value
            manager.onPostClosed("slide-\(slide)")
        }

        let sent = await gateway.posts
        XCTAssertEqual(sent, [])
    }

    func test_openingAPost_thatTrustsTheFirstView_stillTellsAnUnreadRow() async throws {
        let gateway = serving()
        try await bell([row("n1", post: "slide", read: false)], unread: 1)

        manager.onPostOpened("slide", trustsFirstView: true)
        await manager.readTasks[.post(id: "slide")]?.value

        let sent = await gateway.posts
        XCTAssertEqual(sent, ["slide"])
    }

    /// Une cloche à jour prouve l'absence, même quand elle ne porte pas les quarante non-lus du compte : douter coûterait
    /// une requête par slide.
    func test_openingAStoryOfTenSlides_whoseRowsAreNotInTheBell_sendsNothing() async throws {
        let gateway = serving()
        try await bell([row("n1", post: "p-autre", read: false)], unread: 40)

        for slide in 0..<10 {
            await openPost("slide-\(slide)")
        }

        let sent = await gateway.posts
        XCTAssertEqual(sent, [])
    }
}
