import Combine

extension MessageSocketRoutes {

    static func polls(_ m: MessageSocketManager) -> [SocketInboundRoute] {
        [
            m.route(.pollVoted, PollResults.self) { _, results in PollChannel.shared.voted.send(results) },
            m.route(.pollClosed, PollResults.self) { _, results in PollChannel.shared.closed.send(results) },
        ]
    }
}
