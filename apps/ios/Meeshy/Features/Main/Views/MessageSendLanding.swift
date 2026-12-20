import CoreGraphics
import Foundation
import MeeshySDK

nonisolated enum MessageSendLanding {

    nonisolated enum Motion: Equatable {
        case none
        case entrance
        case fade
        case flight
    }

    nonisolated enum Edge: Equatable {
        case left
        case right
    }

    nonisolated struct Site: Equatable {
        var senderId: String = ""
        var composerHeight: CGFloat = 0
        var edge: Edge = .right
    }

    nonisolated struct Launch: Equatable {
        let dx: CGFloat
        let drop: CGFloat
        let scale: CGFloat

        static let rest = Launch(dx: 0, drop: 0, scale: 1)
    }

    static let startScale: CGFloat = 0.9

    static let fadeShare: Double = 0.4

    static let inFlightStates: Set<MessageState> = [.draft, .queued, .sending]

    static let waitingStates: Set<MessageState> = [.draft, .queued]

    static func isLocalSend(senderId: String, viewerId: String, state: MessageState) -> Bool {
        !viewerId.isEmpty && senderId == viewerId && inFlightStates.contains(state)
    }

    static func dimsRow(state: MessageState) -> Bool {
        waitingStates.contains(state)
    }

    static func motion(isLocalSend: Bool, reduceMotion: Bool) -> Motion {
        switch (isLocalSend, reduceMotion) {
        case (true, false): .flight
        case (true, true): .fade
        case (false, false): .entrance
        case (false, true): .none
        }
    }

    static func edge(usesFlatRow: Bool, isRightToLeft: Bool) -> Edge {
        usesFlatRow != isRightToLeft ? .left : .right
    }

    static func followsThread(
        arrived: Bool,
        typingAppeared: Bool,
        isLocalSend: Bool,
        isNearBottom: Bool,
        isFingerDown: Bool,
        isCoasting: Bool
    ) -> Bool {
        guard !isFingerDown else { return false }
        guard !(arrived && isLocalSend) else { return true }
        return (arrived || typingAppeared) && isNearBottom && !isCoasting
    }

    static func launch(rowSize: CGSize, site: Site, viewportHeight: CGFloat) -> Launch {
        guard rowSize.width.isFinite, rowSize.height.isFinite, rowSize.width > 0, rowSize.height > 0 else { return .rest }
        let band = site.composerHeight.isFinite ? max(site.composerHeight, 0) : 0
        let travel = (rowSize.height + band) / 2
        let ceiling = viewportHeight.isFinite && viewportHeight > 0 ? viewportHeight / 2 : travel
        let slack = rowSize.width / 2 * (1 - startScale)
        return Launch(dx: site.edge == .right ? slack : -slack, drop: min(travel, ceiling), scale: startScale)
    }

    static func rise(rowSize: CGSize, site: Site, viewportHeight: CGFloat) -> Launch {
        let sent = launch(rowSize: rowSize, site: site, viewportHeight: viewportHeight)
        return sent == .rest ? .rest : Launch(dx: 0, drop: sent.drop, scale: sent.scale)
    }
}
