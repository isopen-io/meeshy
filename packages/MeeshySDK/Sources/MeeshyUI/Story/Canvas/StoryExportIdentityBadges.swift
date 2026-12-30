import Foundation
import CoreGraphics
import UIKit
import SwiftUI
import MeeshySDK

// MARK: - StoryExportPresence

/// **La présence de l'auteur, telle que le serveur l'a SERVIE, ramenée à ce que l'export peint**
/// (#13997). Un type opaque pour le SDK : l'app projette `UserPresence` / `PresenceState` ;
/// `nil` (donc « hors ligne » ou « non servie ») ne peint AUCUN point. Le client ne décide
/// jamais d'une présence : il projette celle qu'il a reçue.
public nonisolated enum StoryExportPresence: Equatable, Sendable {
    case online
    case away
    case idle

    /// `.offline` ne rend rien — comme sur tous les avatars de l'app.
    public init?(_ state: PresenceState) {
        switch state {
        case .online: self = .online
        case .away: self = .away
        case .idle: self = .idle
        case .offline: return nil
        }
    }

    /// Le mapping couleur CENTRAL (`PresenceState.dotColor`) : jamais redéclaré ici.
    var presenceState: PresenceState {
        switch self {
        case .online: return .online
        case .away: return .away
        case .idle: return .idle
        }
    }
}

// MARK: - StoryExportIdentityBadges

/// Les deux marques d'affinité de la carte d'identité d'un export : le POINT de présence
/// posé sur le bord bas-droit de l'avatar, et le LOGO du cercle à droite du nom.
enum StoryExportIdentityBadges {

    /// L'export reproduit, à l'échelle de son image, la carte d'identité de l'écran : le point et son liseré sont
    /// ceux que la loi des badges donne à l'avatar de cette carte (`AvatarContext.storyTray`), ramenés à la boîte.
    /// Un contour se peint jusqu'au bord de la boîte (`isDecorated`) : le point se pose alors hors d'elle (#20532).
    static func screenLayout(isDecorated: Bool = false) -> AvatarBadgeLayout {
        let footprint = AvatarContext.storyTray.size
        return AvatarBadgeLayout(footprint: footprint, outerRadius: isDecorated ? footprint / 2 : nil)
    }

    /// Le point est à 45° du disque d'avatar inscrit dans `avatarBox` : sur son bord, ou juste hors du contour.
    static func presenceDotRect(avatarBox: CGRect, isDecorated: Bool = false) -> CGRect {
        let layout = screenLayout(isDecorated: isDecorated)
        let unit = avatarBox.width / layout.footprint
        let diameter = layout.presenceDiameter() * unit
        return CGRect(x: avatarBox.minX + layout.presenceCenter.x * unit - diameter / 2,
                      y: avatarBox.minY + layout.presenceCenter.y * unit - diameter / 2,
                      width: diameter,
                      height: diameter)
    }

    /// L'épaisseur du liseré sombre, à l'échelle de la boîte.
    static func presenceRim(avatarBox: CGRect) -> CGFloat {
        let layout = screenLayout()
        return layout.rim * avatarBox.width / layout.footprint
    }

    /// Un liseré sombre, puis le point : lisible sur n'importe quel avatar.
    static func drawPresenceDot(_ presence: StoryExportPresence, avatarBox: CGRect, isDecorated: Bool = false,
                                in cg: CGContext) {
        let dot = presenceDotRect(avatarBox: avatarBox, isDecorated: isDecorated)
        let rim = presenceRim(avatarBox: avatarBox)
        cg.saveGState()
        cg.setFillColor(UIColor.black.withAlphaComponent(0.6).cgColor)
        cg.fillEllipse(in: dot.insetBy(dx: -rim, dy: -rim))
        cg.setFillColor(UIColor(presence.presenceState.dotColor).cgColor)
        cg.fillEllipse(in: dot)
        cg.restoreGState()
    }

    /// La ligne du nom : le nom, puis le logo du cercle à sa droite, même ligne et même police.
    /// Sans logo, la ligne est exactement le nom.
    static func nameLine(displayName: String, logo: String?) -> String {
        guard let logo, !logo.isEmpty else { return displayName }
        return "\(displayName) \(logo)"
    }
}
