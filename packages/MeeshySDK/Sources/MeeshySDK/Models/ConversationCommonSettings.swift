import Foundation

/// QUI RÈGLE CE QUI EST COMMUN à une conversation : la durée de vie des messages
/// (#26334) et le fond de tous (#26356). Miroir de
/// `packages/shared/utils/conversation-common-settings.ts` : la passerelle refuse,
/// l'application n'offre un réglage qu'à qui peut le changer.
///
/// En privé, les DEUX personnes, à égalité, sauf si l'une a bloqué l'autre ;
/// ailleurs, le créateur et les administrateurs ; jamais la conversation globale
/// ni un type inconnu.
public struct ConversationCommonSettings: Equatable, Sendable {
    /// `catalog` : les modèles et les couleurs. `all` : une image ou une vidéo aussi.
    public enum BackgroundScope: String, Sendable, Equatable {
        case none, catalog, all
    }

    private static let direct = "direct"
    private static let rankedTypes: Set<String> = ["group", "public", "broadcast"]

    public let conversationType: String
    public let viewer: ConversationViewerAuthority
    /// En privé : l'une des deux personnes a bloqué l'autre.
    public let isBlocked: Bool
    public let encryptionMode: String?
    /// En privé : le niveau EFFECTIF entre les deux personnes ; aucun lien vaut `public`.
    public let peerLevel: RelationLevel

    public init(conversationType: String, viewer: ConversationViewerAuthority, isBlocked: Bool,
                encryptionMode: String?, peerLevel: RelationLevel) {
        self.conversationType = conversationType
        self.viewer = viewer
        self.isBlocked = isBlocked
        self.encryptionMode = encryptionMode
        self.peerLevel = peerLevel
    }

    public var viewerMayChange: Bool {
        guard viewer.isActiveMember else { return false }
        if conversationType == Self.direct { return !isBlocked }
        return Self.rankedTypes.contains(conversationType) && viewer.effectiveRole?.hasMinimumRole(.admin) == true
    }

    /// Un fichier s'impose à l'écran des autres : en privé il demande d'être Amis,
    /// et le chiffré de bout en bout se limite à ce qu'aucun serveur n'a à lire.
    public var sharedBackgroundScope: BackgroundScope {
        guard viewerMayChange else { return .none }
        if encryptionMode?.lowercased() == "e2ee" { return .catalog }
        return conversationType == Self.direct && peerLevel < .friend ? .catalog : .all
    }
}
