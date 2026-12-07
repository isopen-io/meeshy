// GÉNÉRÉ — ne pas éditer ; source : packages/shared/utils/entity-banner.ts
// Régénérer : `cd packages/shared && bun run entity-banner:generate`.
// Fraîcheur gardée par packages/shared/__tests__/entity-banner-mirrors.test.ts ;
// comportement gardé par packages/shared/design/appearance/entity-banner-fixtures.json (vitest, Swift ET Kotlin).

import Foundation

/// La classe de surface qui porte la bannière : elle ne fixe que les bornes de sa hauteur.
public enum EntityBannerSurface: String, CaseIterable, Sendable {
    case ribbon
    case strip
    case link
    case card
    case hero
}

/// LA BANNIÈRE D'UNE ENTITÉ A UNE HAUTEUR PAR SURFACE, ET C'EST ICI QU'ELLE SE DÉCIDE (#22624).
///
/// Une personne, une communauté, une conversation se présentent sous une bannière, et elle s'AFFICHE au rapport où
/// elle est RECADRÉE, 3:1 (`EntityImageFormat`) : sa hauteur est le tiers de sa LARGEUR, et la surface ne fixe que les
/// bornes entre lesquelles ce tiers reste lisible. `strip` : en-tête d'une petite carte d'entité ; `link` : carte de
/// profil, de groupe ou de lien dans une conversation ; `card` : bannière d'une fiche, posée en bloc. Aux deux bouts
/// la bannière est un FOND, à hauteur fixe : `ribbon`, le ruban en tête d'une ligne de liste, et `hero`, le héros
/// immersif du profil, à la hauteur du kit. L'avatar qui chevauche une bannière y mord de la moitié de son empreinte.
public struct EntityBanner: Equatable, Sendable {
    public let height: Double
    public let minHeight: Double
    public let maxHeight: Double
    /// Le rapport largeur / hauteur que la bannière vise entre ses bornes.
    public let aspect: Double
    /// De combien l'avatar mord sur le bas de la bannière.
    public let avatarOverlap: Double

    /// Les constantes de la loi, lues dans `ENTITY_BANNER_LAW`.
    public enum Law {
        public static let frameAspect: Double = 3.0
        public static let avatarBite: Double = 0.5
        public static let ribbonMin: Double = 44.0
        public static let ribbonMax: Double = 44.0
        public static let stripMin: Double = 44.0
        public static let stripMax: Double = 64.0
        public static let linkMin: Double = 64.0
        public static let linkMax: Double = 96.0
        public static let cardMin: Double = 96.0
        public static let cardMax: Double = 176.0
        public static let heroMin: Double = 318.0
        public static let heroMax: Double = 318.0
    }

    public static func resolve(surface: EntityBannerSurface, width: Double, avatar: Double? = nil) -> EntityBanner {
        let limits = bounds(of: surface)
        let ideal = usable(width) ? width / Law.frameAspect : limits.low
        let footprint = avatar ?? 0
        return EntityBanner(
            height: min(limits.high, max(limits.low, ideal)),
            minHeight: limits.low,
            maxHeight: limits.high,
            aspect: Law.frameAspect,
            avatarOverlap: usable(footprint) ? footprint * Law.avatarBite : 0
        )
    }

    private static func bounds(of surface: EntityBannerSurface) -> (low: Double, high: Double) {
        switch surface {
        case .ribbon: return (Law.ribbonMin, Law.ribbonMax)
        case .strip: return (Law.stripMin, Law.stripMax)
        case .link: return (Law.linkMin, Law.linkMax)
        case .card: return (Law.cardMin, Law.cardMax)
        case .hero: return (Law.heroMin, Law.heroMax)
        }
    }

    private static func usable(_ value: Double) -> Bool { value.isFinite && value > 0 }
}
