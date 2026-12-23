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

    /// D'où la cellule part, dans le repère de SA place : `drop` sous elle,
    /// `dx` vers son bord d'arrivée. `fades` : elle naît d'un fondu (l'envoi
    /// sort de la zone de saisie) ; sinon elle entre déjà pleine, depuis le bas
    /// du fil, où le bord de la fenêtre la cache.
    nonisolated struct Launch: Equatable {
        let dx: CGFloat
        let drop: CGFloat
        let scale: CGFloat
        var fades: Bool = true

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

    /// L'envoi sort de la ZONE DE SAISIE : il part du centre de la bande de
    /// saisie (demi-rangée + demi-bande sous sa place), réduit, et grandit en
    /// montant. Jamais plus loin que la fenêtre du fil.
    static func launch(rowSize: CGSize, site: Site, viewportHeight: CGFloat) -> Launch {
        guard isMeasurable(rowSize) else { return .rest }
        let travel = (rowSize.height + band(site)) / 2
        let slack = rowSize.width / 2 * (1 - startScale)
        return Launch(dx: site.edge == .right ? slack : -slack,
                      drop: capped(travel, viewportHeight: viewportHeight), scale: startScale)
    }

    /// #25455 — la réception vient du RÉSEAU, donc du BAS du fil : la rangée
    /// part entièrement sous le bord bas de la fenêtre (sa hauteur, plus la
    /// bande de saisie qui couvre ce bord), à sa taille et pleine, et monte
    /// droit jusqu'à SA place en décélérant. Jamais plus loin que la fenêtre.
    static func rise(rowSize: CGSize, site: Site, viewportHeight: CGFloat) -> Launch {
        guard isMeasurable(rowSize) else { return .rest }
        return Launch(dx: 0, drop: capped(rowSize.height + band(site), viewportHeight: viewportHeight),
                      scale: 1, fades: false)
    }

    private static func isMeasurable(_ size: CGSize) -> Bool {
        size.width.isFinite && size.height.isFinite && size.width > 0 && size.height > 0
    }

    private static func band(_ site: Site) -> CGFloat {
        site.composerHeight.isFinite ? max(site.composerHeight, 0) : 0
    }

    private static func capped(_ travel: CGFloat, viewportHeight: CGFloat) -> CGFloat {
        viewportHeight.isFinite && viewportHeight > 0 ? min(travel, viewportHeight) : travel
    }
}
