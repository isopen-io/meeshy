import SwiftUI
import MeeshySDK

// MARK: - La pastille de cercle d'un avatar (#20178)
//
// Une personne de mes cercles porte, en bas à gauche de son avatar, l'icône de son cercle — celle même que le sélecteur
// d'audience montre à la publication. La présence garde le bas à droite. Le SDK ne sait pas qui est dans quel cercle :
// l'app lui remet les niveaux servis par l'environnement, et l'avatar ne lit que celui de SA personne.

/// Les niveaux de cercle servis, par identifiant de personne. Hors de la table, ou au niveau Public : aucune pastille.
public struct AvatarCircleLevels: Equatable, Sendable {
    private let levels: [String: RelationLevel]

    public init(_ levels: [String: RelationLevel]) {
        self.levels = levels
    }

    public static let none = AvatarCircleLevels([:])

    public func level(for userId: String?) -> RelationLevel? {
        guard let userId, !userId.isEmpty else { return nil }
        return AvatarCircleBadge.shownLevel(levels[userId])
    }
}

/// La loi de la pastille : quel cercle se montre et avec quelle icône. Sa taille, sa place et le seuil sous lequel
/// elle ne se peint plus viennent de la loi des badges d'avatar (`AvatarBadgeLayout`).
public enum AvatarCircleBadge {
    /// Le cercle à montrer : aucun hors cercle (Public ou rien de servi).
    public static func shownLevel(_ level: RelationLevel?) -> RelationLevel? {
        guard let level, level > .public else { return nil }
        return level
    }

    /// L'icône du cercle, la même que celle de l'audience qui le vise (`PostVisibility.icon`).
    public static func glyph(_ level: RelationLevel) -> String {
        switch level {
        case .public: return PostVisibility.public.icon
        case .community: return PostVisibility.community.icon
        case .acquaintance: return PostVisibility.acquaintances.icon
        case .friend: return PostVisibility.friends.icon
        case .close: return PostVisibility.close.icon
        case .blood: return PostVisibility.blood.icon
        }
    }

    /// Ce que VoiceOver ajoute au nom : « cercle Proche ».
    public static func spoken(_ level: RelationLevel) -> String {
        let name = ProfileInCommonCopy.circle(level)
        return String(localized: "avatar.a11y.circle", defaultValue: "cercle \(name)", bundle: .module)
    }

}

/// La pastille elle-même : un rond de la couleur de marque, cerné du fond, l'icône du cercle en blanc. Son diamètre,
/// son icône et son liseré sont ceux de la loi pour l'empreinte de l'avatar. Décorative pour VoiceOver — l'avatar dit
/// le cercle dans son libellé.
struct AvatarCircleBadgeView: View, Equatable {
    let level: RelationLevel
    let layout: AvatarBadgeLayout
    let ringColor: Color

    var body: some View {
        Image(meeshySymbol: AvatarCircleBadge.glyph(level))
            .resizable()
            .scaledToFit()
            .fontWeight(.bold)
            .foregroundStyle(Color.white)
            .frame(width: layout.circleGlyph, height: layout.circleGlyph)
            .frame(width: layout.circleDiameter, height: layout.circleDiameter)
            .background(Circle().fill(MeeshyColors.brandPrimary))
            .avatarBadgeRim(ringColor, width: layout.rim)
            .accessibilityHidden(true)
    }
}

private struct AvatarCircleLevelsKey: EnvironmentKey {
    static let defaultValue = AvatarCircleLevels.none
}

public extension EnvironmentValues {
    /// Les cercles servis des personnes affichées ; vide par défaut : aucune pastille.
    var avatarCircleLevels: AvatarCircleLevels {
        get { self[AvatarCircleLevelsKey.self] }
        set { self[AvatarCircleLevelsKey.self] = newValue }
    }
}

// MARK: - Toucher la pastille
//
// Toucher la pastille de cercle ouvre le lien avec la personne — « Notre cercle » côté app : les deux accords, ce que
// le cercle commun ouvre, monter ou descendre d'un cran. Le SDK ne sait pas dessiner ce lien : l'app remet l'action
// par l'environnement, et sans elle la pastille reste décorative, comme avant.

/// Ce que fait le toucher de la pastille de cercle d'un avatar : l'app ouvre le lien avec cette personne.
public struct AvatarCircleTap {
    public let open: @MainActor (_ userId: String, _ level: RelationLevel) -> Void

    public init(open: @escaping @MainActor (_ userId: String, _ level: RelationLevel) -> Void) {
        self.open = open
    }
}

private struct AvatarCircleTapKey: EnvironmentKey {
    static let defaultValue: AvatarCircleTap? = nil
}

public extension EnvironmentValues {
    /// Le toucher de la pastille de cercle ; `nil` par défaut : la pastille ne reçoit pas le doigt.
    var avatarCircleTap: AvatarCircleTap? {
        get { self[AvatarCircleTapKey.self] }
        set { self[AvatarCircleTapKey.self] = newValue }
    }
}

public extension AvatarCircleBadge {
    /// L'action que VoiceOver offre sur l'avatar quand la pastille s'ouvre : la pastille elle-même lui est muette.
    static var openLabel: String {
        String(localized: "avatar.circle.open", defaultValue: "Voir notre cercle", bundle: .module)
    }

    /// La part de l'avatar que la zone touchable de la pastille peut couvrir, en côté.
    static let touchRatio: CGFloat = 0.4

    /// Le côté de la zone touchable de la pastille : jamais sous son dessin, jamais au-delà de 44 pt, et jamais plus
    /// de `touchRatio` de l'avatar — toucher l'avatar ouvre la fiche, la pastille n'en prend que son coin. Sur un
    /// petit avatar la cible reste donc sous 44 pt : l'action « Voir notre cercle » de VoiceOver et la fiche de la
    /// personne ouvrent le même lien.
    static func touchSide(layout: AvatarBadgeLayout) -> CGFloat {
        min(MeeshyControlSize.tapTarget, max(layout.circleDiameter, layout.footprint * touchRatio))
    }

    /// La pastille reçoit le doigt quand l'app sait ouvrir le lien ET que l'avatar dit de qui il s'agit.
    static func isTappable(hasAction: Bool, userId: String?) -> Bool {
        guard hasAction, let userId, !userId.isEmpty else { return false }
        return true
    }
}
