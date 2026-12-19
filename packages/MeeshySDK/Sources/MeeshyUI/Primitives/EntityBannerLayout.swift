import SwiftUI
import MeeshySDK

// MARK: - La bannière d'une entité, en points (#22624)
//
// La loi `EntityBanner` (cible MeeshySDK, générée depuis `packages/shared/utils/entity-banner.ts`) dit la hauteur de la
// bannière d'une personne, d'une communauté ou d'une conversation à partir de DEUX grandeurs : la SURFACE qui la porte
// et la LARGEUR qu'on lui donne. Ce fichier en est la projection SwiftUI, et le seul endroit où une bannière apprend
// sa hauteur et où un avatar apprend de combien il y mord : aucun écran ne garde de cote à lui (garde :
// `EntityBannerSourceGuardTests`).

/// LA HAUTEUR D'UNE BANNIÈRE D'ENTITÉ ET LA MORSURE DE L'AVATAR QUI LA CHEVAUCHE : la projection, en points, de
/// `EntityBanner.resolve`. La hauteur est le tiers de la largeur, entre les bornes de la surface : `ribbon`, le ruban
/// en tête d'une ligne de liste ; `strip`, l'en-tête d'une petite carte d'entité ; `link`, une carte de profil, de
/// groupe ou de lien dans une conversation ; `card`, la bannière d'une fiche, posée en bloc ; `hero`, le héros du kit.
///
/// Trois façons de la lire, selon ce que l'hôte sait :
/// - la bannière prend la largeur de son conteneur ⇒ `entityBanner(_:)`, qui lit la largeur proposée ;
/// - la carte a une largeur connue d'avance ⇒ `height(_:width:)` ;
/// - une vignette de l'ART d'une bannière (un choix de décor, un élément de pack) n'a pas de surface ⇒ `aspect`.
public nonisolated enum EntityBannerLayout {
    /// Le rapport largeur / hauteur auquel une bannière est recadrée, et auquel elle s'affiche entre ses bornes.
    public static let aspect: CGFloat = CGFloat(EntityBanner.Law.frameAspect)

    /// La hauteur d'une bannière de `surface` à qui l'on donne `width`. Une largeur inconnue (nulle, négative, non
    /// finie) rend le plancher de la surface.
    public static func height(_ surface: EntityBannerSurface, width: CGFloat) -> CGFloat {
        CGFloat(EntityBanner.resolve(surface: surface, width: Double(width)).height)
    }

    /// La plus petite hauteur d'une bannière de `surface`.
    public static func minHeight(_ surface: EntityBannerSurface) -> CGFloat {
        CGFloat(EntityBanner.resolve(surface: surface, width: 0).minHeight)
    }

    /// La plus grande hauteur d'une bannière de `surface` : ce que vise le décodage de son image.
    public static func maxHeight(_ surface: EntityBannerSurface) -> CGFloat {
        CGFloat(EntityBanner.resolve(surface: surface, width: 0).maxHeight)
    }

    /// De combien un avatar d'empreinte `footprint` mord sur le bas de la bannière qu'il chevauche : la moitié de son
    /// empreinte, quelle que soit la surface. Une empreinte inconnue ne mord pas.
    public static func avatarOverlap(footprint: CGFloat) -> CGFloat {
        CGFloat(EntityBanner.resolve(surface: .card, width: 0, avatar: Double(footprint)).avatarOverlap)
    }
}

// MARK: - La boîte d'une bannière

public extension View {
    /// Donne à une bannière d'entité la hauteur de la loi pour sa `surface`, à la largeur qu'on lui propose : l'hôte
    /// déclare sa surface, jamais une cote. Ce que la bannière peint reçoit cette boîte et s'y centre ; l'hôte découpe
    /// ce qui en dépasse (`clipped()`, `clipShape`).
    func entityBanner(_ surface: EntityBannerSurface) -> some View {
        EntityBannerBox(surface: surface) { self }
    }
}

/// La boîte d'une bannière d'entité : toute la largeur proposée, et la hauteur que la loi en tire. Sans largeur
/// proposée, elle prend la largeur idéale de ce qu'elle contient.
///
/// iOS 26 mesure une bulle sur `com.apple.SwiftUI.AsyncRenderer` : la mesure ne lit que la loi, `nonisolated`, et ne
/// passe aucune fermeture — rien ici ne suppose le fil principal (cf. `AsyncRenderSafeContent`).
struct EntityBannerBox: Layout {
    let surface: EntityBannerSurface

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = givenWidth(proposal, subviews: subviews)
        return CGSize(width: width, height: EntityBannerLayout.height(surface, width: width))
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        for subview in subviews {
            subview.place(at: CGPoint(x: bounds.midX, y: bounds.midY), anchor: .center,
                          proposal: ProposedViewSize(width: bounds.width, height: bounds.height))
        }
    }

    private func givenWidth(_ proposal: ProposedViewSize, subviews: Subviews) -> CGFloat {
        if let width = proposal.width { return width }
        var widest: CGFloat = 0
        for subview in subviews {
            widest = max(widest, subview.sizeThatFits(.unspecified).width)
        }
        return widest
    }
}
