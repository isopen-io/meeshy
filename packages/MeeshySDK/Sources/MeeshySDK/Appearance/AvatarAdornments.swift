// GÉNÉRÉ — ne pas éditer ; source : packages/shared/utils/avatar-adornments.ts
// Régénérer : `cd packages/shared && bun run avatar-adornments:generate`.
// Fraîcheur gardée par packages/shared/__tests__/avatar-adornments-mirrors.test.ts ;
// comportement gardé par packages/shared/design/appearance/avatar-adornments-fixtures.json (vitest, Swift ET Kotlin).

import Foundation

/// Un point dans l'empreinte de l'avatar : origine en haut, côté DÉBUT de ligne.
public struct AvatarAdornmentPoint: Equatable, Sendable {
    public let x: Double
    public let y: Double
}

/// CE QUE PORTE UN AVATAR SE DIMENSIONNE ICI, ET NULLE PART AILLEURS (#22621) : point de présence, humeur, pastille de
/// cercle, batterie (et le téléphone injoignable qui prend son coin), 👀 d'épiage (#26255), orbite d'écoute.
///
/// UNE grandeur décide de tout : `nominal`, la taille que l'hôte DEMANDE (44 dans une liste), l'EMPREINTE de l'avatar.
/// Tailles ET ancres en découlent, jamais du visage tel qu'il est peint : un anneau de story, un contour, un cadre
/// illustré fixe ou animé changent ce qui se dessine DANS l'empreinte, pas ce que l'avatar porte. Les badges se posent
/// AU-DESSUS de la décoration, sur le cercle de l'empreinte, jamais sous un film ni réduits avec le visage.
///
/// Les coordonnées partent du coin haut, côté DÉBUT de ligne, de l'empreinte. `outerRadius` est le rayon de ce qu'une
/// décoration peint au-delà de l'empreinte : seule l'orbite d'écoute s'en écarte.
public struct AvatarAdornments: Equatable, Sendable {
    public struct Presence: Equatable, Sendable {
        public let diameter: Double
        public let center: AvatarAdornmentPoint
    }

    public struct Mood: Equatable, Sendable {
        public let drawn: Bool
        public let side: Double
        public let glyph: Double
        public let overhang: Double
    }

    public struct CircleBadge: Equatable, Sendable {
        public let drawn: Bool
        public let diameter: Double
        public let glyph: Double
        public let center: AvatarAdornmentPoint
    }

    /// 👀 « quelqu'un épie cette conversation » : coin haut, côté FIN ; `center` en est le milieu.
    public struct Peek: Equatable, Sendable {
        public let drawn: Bool
        public let diameter: Double
        public let glyph: Double
        public let center: AvatarAdornmentPoint
    }

    public struct Battery: Equatable, Sendable {
        public let drawn: Bool
        public let iconWidth: Double
        public let iconHeight: Double
        public let showsLevel: Bool
        public let offset: AvatarAdornmentPoint
    }

    public struct Phone: Equatable, Sendable {
        public let drawn: Bool
        public let glyph: Double
        public let offset: AvatarAdornmentPoint
    }

    public struct Orbit: Equatable, Sendable {
        public let drawn: Bool
        public let fontSize: Double
        public let radius: Double
        public let side: Double
        public let reach: Double
    }

    /// Le liseré qui détache un badge du visage, commun à tous.
    public let rim: Double
    public let presence: Presence
    public let mood: Mood
    public let circle: CircleBadge
    public let peek: Peek
    public let battery: Battery
    public let phone: Phone
    public let orbit: Orbit

    /// Les constantes de la loi, lues dans `AVATAR_ADORNMENT_LAW`.
    public enum Law {
        public static let scaleKnee: Double = 56.0
        public static let scaleSlopeBeyond: Double = 0.45
        public static let rimRatio: Double = 0.045
        public static let rimMin: Double = 1.5
        public static let rimMax: Double = 3.0
        public static let presenceRatio: Double = 0.26
        public static let presenceHereRatio: Double = 0.3
        public static let presenceMinDiameter: Double = 6.0
        public static let moodRatio: Double = 0.42
        public static let moodMinSide: Double = 9.0
        public static let moodGlyphRatio: Double = 0.65
        public static let moodOverhangRatio: Double = 0.06
        public static let circleRatio: Double = 0.36
        public static let circleMinDiameter: Double = 10.0
        public static let circleMaxDiameter: Double = 30.0
        public static let circleMinAvatar: Double = 28.0
        public static let circleGlyphRatio: Double = 0.6
        public static let peekRatio: Double = 0.4
        public static let peekMinDiameter: Double = 12.0
        public static let peekMaxDiameter: Double = 32.0
        public static let peekMinAvatar: Double = 28.0
        public static let peekGlyphRatio: Double = 0.68
        public static let batteryWidthRatio: Double = 0.46
        public static let batteryMinWidth: Double = 18.0
        public static let batteryMaxWidth: Double = 34.0
        public static let batteryBodyAspect: Double = 2.1
        public static let batteryMinAvatar: Double = 36.0
        public static let batteryMinLevelWidth: Double = 22.0
        public static let batteryOffsetXRatio: Double = -0.08
        public static let batteryOffsetYRatio: Double = -0.04
        public static let phoneRatio: Double = 0.3
        public static let phoneMinGlyph: Double = 12.0
        public static let phoneMaxGlyph: Double = 22.0
        public static let orbitMinAvatar: Double = 40.0
        public static let orbitFontRatio: Double = 0.17
        public static let orbitMinFont: Double = 8.0
        public static let orbitMaxFont: Double = 14.0
        public static let orbitStoryRingOutset: Double = 5.5
        public static let orbitGap: Double = 1.5
    }

    /// La taille PERÇUE d'un avatar, sur laquelle ses badges se règlent : lui-même jusqu'au genou, puis une fraction de ce qu'il gagne.
    public static func badgeScale(_ nominal: Double) -> Double {
        nominal <= Law.scaleKnee ? nominal : Law.scaleKnee + (nominal - Law.scaleKnee) * Law.scaleSlopeBeyond
    }

    public static func resolve(nominal: Double, outerRadius: Double? = nil, here: Bool = false) -> AvatarAdornments {
        let size = usable(nominal) ? nominal : 0
        let painted = outerRadius.map { usable($0) ? $0 : 0 } ?? 0
        let shown = size > 0
        let scale = badgeScale(size)
        func sized(_ value: Double) -> Double { shown ? value : 0 }

        let circleDrawn = size >= Law.circleMinAvatar
        let circleDiameter = sized(clamp(scale * Law.circleRatio, Law.circleMinDiameter, Law.circleMaxDiameter))
        let moodSide = sized(max(Law.moodMinSide, scale * Law.moodRatio, circleDrawn ? circleDiameter : 0))
        let peekDiameter = sized(clamp(scale * Law.peekRatio, Law.peekMinDiameter, Law.peekMaxDiameter))
        let iconWidth = sized(clamp(scale * Law.batteryWidthRatio, Law.batteryMinWidth, Law.batteryMaxWidth))
        let corner = shown
            ? AvatarAdornmentPoint(x: scale * Law.batteryOffsetXRatio, y: scale * Law.batteryOffsetYRatio)
            : AvatarAdornmentPoint(x: 0, y: 0)
        let cornerDrawn = size >= Law.batteryMinAvatar

        let fontSize = sized(clamp(roundHalfUp(scale * Law.orbitFontRatio), Law.orbitMinFont, Law.orbitMaxFont))
        let radius = max(size / 2 + Law.orbitStoryRingOutset, painted) + Law.orbitGap + fontSize / 2
        let presenceRatio = here ? Law.presenceHereRatio : Law.presenceRatio

        return AvatarAdornments(
            rim: sized(clamp(roundHalfUp(scale * Law.rimRatio * 2) / 2, Law.rimMin, Law.rimMax)),
            presence: Presence(
                diameter: sized(max(Law.presenceMinDiameter, scale * presenceRatio)),
                center: AvatarAdornmentPoint(x: size * farAnchor, y: size * farAnchor)
            ),
            mood: Mood(drawn: shown, side: moodSide, glyph: moodSide * Law.moodGlyphRatio, overhang: scale * Law.moodOverhangRatio),
            circle: CircleBadge(
                drawn: circleDrawn,
                diameter: circleDiameter,
                glyph: circleDiameter * Law.circleGlyphRatio,
                center: AvatarAdornmentPoint(x: size * nearAnchor, y: size * farAnchor)
            ),
            peek: Peek(
                drawn: size >= Law.peekMinAvatar,
                diameter: peekDiameter,
                glyph: peekDiameter * Law.peekGlyphRatio,
                center: AvatarAdornmentPoint(x: size * farAnchor, y: size * nearAnchor)
            ),
            battery: Battery(
                drawn: cornerDrawn,
                iconWidth: iconWidth,
                iconHeight: iconWidth / Law.batteryBodyAspect,
                showsLevel: cornerDrawn && iconWidth >= Law.batteryMinLevelWidth,
                offset: corner
            ),
            phone: Phone(
                drawn: cornerDrawn,
                glyph: sized(clamp(scale * Law.phoneRatio, Law.phoneMinGlyph, Law.phoneMaxGlyph)),
                offset: corner
            ),
            orbit: Orbit(
                drawn: size >= Law.orbitMinAvatar,
                fontSize: fontSize,
                radius: sized(radius),
                side: sized(2 * (radius + fontSize)),
                reach: sized(radius + fontSize / 2 - size / 2)
            )
        )
    }

    /// Le point à 45° sur le cercle de l'empreinte, en fraction de son diamètre : (1 + cos 45°) / 2.
    private static let farAnchor: Double = (1 + (0.5).squareRoot()) / 2
    private static let nearAnchor: Double = 1 - farAnchor

    private static func usable(_ value: Double) -> Bool { value.isFinite && value > 0 }
    private static func clamp(_ value: Double, _ low: Double, _ high: Double) -> Double { min(high, max(low, value)) }
    private static func roundHalfUp(_ value: Double) -> Double { (value + 0.5).rounded(.down) }
}
