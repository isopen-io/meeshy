import Foundation
import MeeshySDK

nonisolated struct FriendsCircleSignalFacts: Equatable, Sendable {
    var receivedRequestLevels: [RelationLevel] = []
    var eligibleRaiseLevels: [RelationLevel] = []
    var unreadAcquaintancePromotions: Int = 0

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
        let turn = ((tick % levels.count) + levels.count) % levels.count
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
    func freshFacts() async -> FriendsCircleSignalFacts?
}

nonisolated struct LiveFriendsCircleSignalSources: FriendsCircleSignalSourcesProviding {
    private static let pageSize = 50

    let friends: FriendServiceProviding
    let relations: RelationsProviding
    let notifications: NotificationServiceProviding
    let cachedReceived: @concurrent @Sendable () async -> [FriendRequest]

    init(
        friends: FriendServiceProviding = FriendService.shared,
        relations: RelationsProviding = RelationsService.shared,
        notifications: NotificationServiceProviding = NotificationService.shared,
        cachedReceived: @escaping @concurrent @Sendable () async -> [FriendRequest] = ReceivedCircleRequests.live
    ) {
        self.friends = friends
        self.relations = relations
        self.notifications = notifications
        self.cachedReceived = cachedReceived
    }

    func cached() async -> FriendsCircleSignalFacts {
        FriendsCircleSignalFacts.make(received: await cachedReceived(), sent: [], links: [], unreadPromotions: 0, now: Date())
    }

    func freshFacts() async -> FriendsCircleSignalFacts? {
        do {
            async let received = friends.receivedRequests(offset: 0, limit: Self.pageSize)
            async let sent = friends.sentRequests(offset: 0, limit: Self.pageSize)
            async let links = relations.links()
            async let promotions = notifications.list(
                offset: nil, cursor: nil, limit: 1, unreadOnly: true,
                types: [MeeshyNotificationType.relationAcquaintance.rawValue], hideReadTypes: []
            )
            return try await FriendsCircleSignalFacts.make(
                received: received.data, sent: sent.data, links: links,
                unreadPromotions: promotions.data.count, now: Date()
            )
        } catch {
            return nil
        }
    }
}

@MainActor
final class FriendsCircleSignalsStore: ObservableObject {
    @Published private(set) var levels: [RelationLevel] = []

    private let sources: FriendsCircleSignalSourcesProviding
    private var hasFreshRead = false

    init(sources: FriendsCircleSignalSourcesProviding = LiveFriendsCircleSignalSources()) {
        self.sources = sources
    }

    nonisolated deinit {}

    func refresh() async {
        if !hasFreshRead {
            publish(FriendsCircleSignals.levels(await sources.cached()))
        }
        guard let fresh = await sources.freshFacts() else { return }
        hasFreshRead = true
        publish(FriendsCircleSignals.levels(fresh))
    }

    private func publish(_ next: [RelationLevel]) {
        guard next != levels else { return }
        levels = next
    }
}
