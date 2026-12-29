import Foundation
import MeeshySDK

nonisolated struct FriendsCircleSignalFacts: Equatable, Sendable {
    var receivedRequestLevels: [RelationLevel] = []
    var eligibleRaiseLevels: [RelationLevel] = []
    var unreadAcquaintancePromotions: Int = 0

    /// Les demandes et les liens d'une lecture ; les promotions ont la leur.
    func withCircles(of read: FriendsCircleSignalFacts) -> FriendsCircleSignalFacts {
        FriendsCircleSignalFacts(receivedRequestLevels: read.receivedRequestLevels,
                                 eligibleRaiseLevels: read.eligibleRaiseLevels,
                                 unreadAcquaintancePromotions: unreadAcquaintancePromotions)
    }

    func withPromotions(_ count: Int) -> FriendsCircleSignalFacts {
        FriendsCircleSignalFacts(receivedRequestLevels: receivedRequestLevels,
                                 eligibleRaiseLevels: eligibleRaiseLevels,
                                 unreadAcquaintancePromotions: max(0, count))
    }

    static func make(
        received: [FriendRequest],
        sent: [FriendRequest],
        links: [RelationLink],
        unreadPromotions: Int,
        now: Date
    ) -> FriendsCircleSignalFacts {
        let asked = Set(sent.filter(isPending).map(\.receiverId))
        return FriendsCircleSignalFacts(
            receivedRequestLevels: received.filter(isPending).compactMap(\.requestedLevel),
            eligibleRaiseLevels: links.filter { !asked.contains($0.userId) }.compactMap { opened(by: $0, now: now) },
            unreadAcquaintancePromotions: max(0, unreadPromotions)
        )
    }

    private static func isPending(_ request: FriendRequest) -> Bool {
        request.status == "pending"
    }

    private static func opened(by link: RelationLink, now: Date) -> RelationLevel? {
        guard case .available(let level) = link.raiseOffer(now: now) else { return nil }
        return level
    }
}

nonisolated enum FriendsCircleSignals {
    static let order: [RelationLevel] = [.blood, .close, .friend, .acquaintance]
    static let rotationSeconds: Double = 3

    static func levels(_ facts: FriendsCircleSignalFacts) -> [RelationLevel] {
        order.filter { signals($0, facts) }
    }

    static func shown(_ levels: [RelationLevel], tick: Int) -> RelationLevel? {
        guard !levels.isEmpty else { return nil }
        let turn = max(tick, 0) % levels.count
        return levels[turn]
    }

    private static func signals(_ level: RelationLevel, _ facts: FriendsCircleSignalFacts) -> Bool {
        switch level {
        case .blood, .close:
            return facts.receivedRequestLevels.contains(level) || facts.eligibleRaiseLevels.contains(level)
        case .friend:
            return facts.receivedRequestLevels.contains(.friend)
        case .acquaintance:
            return facts.unreadAcquaintancePromotions > 0
        case .community, .public:
            return false
        }
    }
}

nonisolated protocol FriendsCircleSignalSourcesProviding: Sendable {
    func cached() async -> FriendsCircleSignalFacts
    /// Les demandes en attente et les liens, sans les promotions ; `nil` si une lecture a échoué.
    func freshCircles() async -> FriendsCircleSignalFacts?
    /// Les promotions en Connaissance non lues ; `nil` si la lecture a échoué.
    func freshPromotions() async -> Int?
}

nonisolated struct LiveFriendsCircleSignalSources: FriendsCircleSignalSourcesProviding {
    private static let pageSize = 50

    let friends: FriendServiceProviding
    let relations: RelationsProviding
    let notifications: NotificationServiceProviding
    let cachedReceived: @concurrent @Sendable () async -> [FriendRequest]
    let viewerId: @concurrent @Sendable () async -> String?

    init(
        friends: FriendServiceProviding = FriendService.shared,
        relations: RelationsProviding = RelationsService.shared,
        notifications: NotificationServiceProviding = NotificationService.shared,
        cachedReceived: @escaping @concurrent @Sendable () async -> [FriendRequest] = ReceivedCircleRequests.live,
        viewerId: @escaping @concurrent @Sendable () async -> String? = { await AuthManager.shared.activeAccountId }
    ) {
        self.friends = friends
        self.relations = relations
        self.notifications = notifications
        self.cachedReceived = cachedReceived
        self.viewerId = viewerId
    }

    func cached() async -> FriendsCircleSignalFacts {
        FriendsCircleSignalFacts.make(received: await cachedReceived(), sent: [], links: [], unreadPromotions: 0, now: Date())
    }

    func freshCircles() async -> FriendsCircleSignalFacts? {
        do {
            async let requests = pendingRequests()
            async let links = relations.links()
            return try await FriendsCircleSignalFacts.make(
                received: requests.received, sent: requests.sent, links: links, unreadPromotions: 0, now: Date()
            )
        } catch {
            return nil
        }
    }

    func freshPromotions() async -> Int? {
        try? await notifications.list(
            offset: nil, cursor: nil, limit: 1, unreadOnly: true,
            types: [MeeshyNotificationType.relationAcquaintance.rawValue], hideReadTypes: []
        ).data.count
    }

    /// Une lecture pour les deux sens (#26653) ; deux quand le sens d'une ligne ne se lit pas.
    private func pendingRequests() async throws -> FriendRequestsByDirection {
        if let viewer = await viewerId(),
           let sorted = FriendRequestsByDirection(try await friends.pendingRequests(), viewerId: viewer) {
            return sorted
        }
        async let received = friends.receivedRequests(offset: 0, limit: Self.pageSize)
        async let sent = friends.sentRequests(offset: 0, limit: Self.pageSize)
        return try await FriendRequestsByDirection(sent: sent.data, received: received.data)
    }
}

/// Ce qui vient de bouger, donc ce qui se relit.
nonisolated enum FriendsCircleSignalReason: Sendable {
    /// Mes demandes, mes amis ou un lien : les demandes et les liens. Une promotion en Connaissance bouge aussi le
    /// compte des notifications, qui relit la sienne.
    case circles
    /// Le compte des notifications : les promotions seules.
    case notifications
}

@MainActor
final class FriendsCircleSignalsStore: ObservableObject {
    @Published private(set) var levels: [RelationLevel] = []

    private let sources: FriendsCircleSignalSourcesProviding
    private let settle: Duration
    private let clock: @MainActor () -> Date
    private var facts = FriendsCircleSignalFacts()
    private var hasFreshRead = false
    private var reading: Task<Void, Never>?
    private var circlesAreDue = true
    private var promotionsAreDue = true
    private var circlesReadAt: Date?
    /// Un lien devient éligible sans qu'aucun événement ne le dise : au-delà, une notification relit aussi les liens.
    static let circlesLifetime: TimeInterval = 600

    /// `settle` : une même nouvelle bouge le cache d'amitié, monte un lien et change le compte des notifications ; elle
    /// coûte une seule relecture (#26653).
    init(
        sources: FriendsCircleSignalSourcesProviding = LiveFriendsCircleSignalSources(),
        settle: Duration = .milliseconds(300),
        clock: @escaping @MainActor () -> Date = { Date() }
    ) {
        self.sources = sources
        self.settle = settle
        self.clock = clock
    }

    nonisolated deinit {}

    func refresh(_ reason: FriendsCircleSignalReason = .circles) async {
        if reason == .circles || circlesAreOld { circlesAreDue = true }
        if reason == .notifications { promotionsAreDue = true }
        if !hasFreshRead {
            let cached = await sources.cached()
            if !hasFreshRead { publish(facts.withCircles(of: cached)) }
        }
        reading?.cancel()
        let read = Task { [weak self] in
            guard let self else { return }
            await self.readFresh()
        }
        reading = read
        await read.value
    }

    private func readFresh() async {
        do { try await Task.sleep(for: settle) } catch { return }
        let sources = self.sources
        let (readsCircles, readsPromotions) = (circlesAreDue, promotionsAreDue)
        async let promotions = readsPromotions ? sources.freshPromotions() : nil
        async let served = readsCircles ? sources.freshCircles() : nil
        let (count, circles) = await (promotions, served)
        guard !Task.isCancelled else { return }
        if count != nil { promotionsAreDue = false }
        if let circles {
            circlesAreDue = false
            circlesReadAt = clock()
            hasFreshRead = true
        }
        let read = circles.map(facts.withCircles) ?? facts
        publish(count.map(read.withPromotions) ?? read)
    }

    private var circlesAreOld: Bool {
        guard let circlesReadAt else { return true }
        return clock().timeIntervalSince(circlesReadAt) > Self.circlesLifetime
    }

    private func publish(_ read: FriendsCircleSignalFacts) {
        facts = read
        let next = FriendsCircleSignals.levels(read)
        guard next != levels else { return }
        levels = next
    }
}
