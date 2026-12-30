import SwiftUI

/// Les mesures des pièces de K36 que l'hôte pose dans les emplacements de l'épingle. Le diamètre du point de présence
/// et son liseré ne sont plus ici : ils viennent de la loi des badges d'avatar (`AvatarBadgeLayout`).
public nonisolated enum MeeshyMapPinPartsRecipe {
    public static let presenceRimOpacity: Double = MeeshyOpacity.medium
}

/// **Le contenu de MON épingle (K36 `own`)** : le disque de la marque et la silhouette blanche. Un seul dessin pour
/// toutes les cartes qui posent « moi », pour qu'aucune copie ne diverge.
public struct MeeshyMapPinOwnContent: View {
    public init() {}

    public var body: some View {
        ZStack {
            MeeshyColors.brandPrimary
            Image(systemName: "person.fill")
                .font(MeeshyFont.relative(MeeshyIconSize.sm, weight: .bold))
                .foregroundStyle(Color.white)
        }
        .accessibilityHidden(true)
    }
}

/// **Le point de présence d'une épingle (K36 `badge`)** : la couleur que l'hôte a déjà résolue (la loi de présence
/// est la sienne), cerclée pour se détacher de l'avatar. Sa taille, son liseré et sa place sont ceux de tout avatar de
/// cette EMPREINTE (`footprint`, le diamètre du visage de l'épingle), hors de son contour (`outerRadius`) : à poser
/// dans un `.overlay { }` centré. Sans couleur, rien n'est dessiné : hors ligne, ou présence non servie, l'épingle ne porte aucun point.
public struct MeeshyMapPinPresenceDot: View {
    private let color: Color?
    private let layout: AvatarBadgeLayout

    public init(color: Color?, footprint: CGFloat, outerRadius: CGFloat? = nil) {
        self.color = color
        self.layout = AvatarBadgeLayout(footprint: footprint, outerRadius: outerRadius)
    }

    public var body: some View {
        if let color {
            Circle()
                .fill(color)
                .frame(width: layout.presenceDiameter(), height: layout.presenceDiameter())
                .avatarBadgeRim(Color.black.opacity(MeeshyMapPinPartsRecipe.presenceRimOpacity), width: layout.rim)
                .avatarBadge(centeredAt: layout.presenceCenter, footprint: layout.footprint)
                .accessibilityHidden(true)
        }
    }
}
