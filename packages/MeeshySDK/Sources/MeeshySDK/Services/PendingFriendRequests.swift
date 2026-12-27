import Foundation

/// Des demandes lues dans les DEUX sens, rangées par leur expéditeur (#26653).
public struct FriendRequestsByDirection: Sendable {
    public let sent: [FriendRequest]
    public let received: [FriendRequest]

    public init(sent: [FriendRequest], received: [FriendRequest]) {
        self.sent = sent
        self.received = received
    }

    /// `nil` devant une ligne dont le lecteur n'est ni l'un ni l'autre bout : le sens ne se devine pas, il se redemande.
    public init?(_ requests: [FriendRequest], viewerId: String) {
        let sent = requests.filter { $0.senderId == viewerId }
        let received = requests.filter { $0.receiverId == viewerId && $0.senderId != viewerId }
        guard sent.count + received.count == requests.count else { return nil }
        self.init(sent: sent, received: received)
    }
}

public extension FriendServiceProviding {
    /// Mes demandes en attente dans les DEUX sens, en une lecture (#26653). La page est commune aux reçues et aux
    /// envoyées : le curseur se suit, pour qu'un compte très sollicité n'en perde pas. Un échec remonte entier — une
    /// moitié de liste se lirait comme des demandes retirées.
    func pendingRequests(pageSize: Int = 100, maximumPages: Int = 5) async throws -> [FriendRequest] {
        var gathered: [FriendRequest] = []
        var cursor: String?
        for _ in 0..<maximumPages {
            let page = try await friendRequests(direction: .any, status: "pending", q: nil, cursor: cursor, limit: pageSize)
            gathered.append(contentsOf: page.data)
            guard page.pagination?.hasMore == true, let next = page.pagination?.nextCursor else { break }
            cursor = next
        }
        return gathered
    }
}
