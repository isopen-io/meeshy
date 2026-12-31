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
/// UNE grandeur décide des TAILLES : `nominal`, la taille que l'hôte DEMANDE (44 dans une liste), l'EMPREINTE de
/// l'avatar, jamais le visage tel qu'il est peint.
///
/// LES BADGES SE POSENT HORS DE LA DÉCORATION, JAMAIS SUR ELLE (#20532). `outerRadius` est le rayon de ce qu'un contour ou
/// un cadre illustré peint autour du visage : chaque badge glisse le long de la diagonale de son coin jusqu'à être entier
/// hors de ce cercle, au liseré près ; l'orbite d'écoute aussi. Sans décoration, les badges sont sur le cercle de
/// l'empreinte, à 45°. L'anneau de story ne déplace rien.
///
/// Les coordonnées partent du coin haut, côté DÉBUT de ligne, de l'empreinte.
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
        public static let plateBatteryXRims: Double = 1.5
        public static let plateBatteryYRims: Double = 1.0
        public static let plateDiscRims: Double = 1.0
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

    /// De combien un badge s'écarte, sur chaque axe, le long de la diagonale de son coin, pour que son centre rond tienne
    /// `reach` : `x` et `y` sont ses distances au centre de l'avatar, comptées vers son coin.
    private static func outward(_ x: Double, _ y: Double, reach: Double) -> Double {
        max(0, (max(0, 2 * reach * reach - (x - y) * (x - y)).squareRoot() - x - y) / 2)
    }

    public static func resolve(nominal: Double, outerRadius: Double? = nil, here: Bool = false) -> AvatarAdornments {
        let size = usable(nominal) ? nominal : 0
        let painted = outerRadius.map { usable($0) ? $0 : 0 } ?? 0
        let shown = size > 0
        let scale = badgeScale(size)
        func sized(_ value: Double) -> Double { shown ? value : 0 }

        let rim = sized(clamp(roundHalfUp(scale * Law.rimRatio * 2) / 2, Law.rimMin, Law.rimMax))
        let half = size / 2
        func push(_ x: Double, _ y: Double, _ radius: Double) -> Double {
            painted > 0 && shown ? outward(x, y, reach: painted + rim + radius) : 0
        }
        let onCircle = half * (0.5).squareRoot()

        let presenceDiameter = sized(max(Law.presenceMinDiameter, scale * (here ? Law.presenceHereRatio : Law.presenceRatio)))
        let presencePush = push(onCircle, onCircle, presenceDiameter / 2)
        let circleDrawn = size >= Law.circleMinAvatar
        let circleDiameter = sized(clamp(scale * Law.circleRatio, Law.circleMinDiameter, Law.circleMaxDiameter))
        let circlePush = push(onCircle, onCircle, circleDiameter / 2)
        let moodSide = sized(max(Law.moodMinSide, scale * Law.moodRatio, circleDrawn ? circleDiameter : 0))
        let moodOverhang = scale * Law.moodOverhangRatio
        let moodReach = half + moodOverhang - moodSide / 2
        let peekDiameter = sized(clamp(scale * Law.peekRatio, Law.peekMinDiameter, Law.peekMaxDiameter))
        let peekPush = push(onCircle, onCircle, peekDiameter / 2)

        let iconWidth = sized(clamp(scale * Law.batteryWidthRatio, Law.batteryMinWidth, Law.batteryMaxWidth))
        let iconHeight = iconWidth / Law.batteryBodyAspect
        let phoneGlyph = sized(clamp(scale * Law.phoneRatio, Law.phoneMinGlyph, Law.phoneMaxGlyph))
        let cornerX = sized(scale * Law.batteryOffsetXRatio)
        let cornerY = sized(scale * Law.batteryOffsetYRatio)
        let cornerDrawn = size >= Law.batteryMinAvatar
        let capsuleEnd = iconHeight / 2 + rim * Law.plateBatteryYRims
        let capsuleWidth = iconWidth + 2 * rim * Law.plateBatteryXRims
        let batteryPush = push(half - (cornerX + capsuleWidth - capsuleEnd), half - (cornerY + capsuleEnd), capsuleEnd)
        let discRadius = phoneGlyph / 2 + rim * Law.plateDiscRims
        let phonePush = push(half - (cornerX + discRadius), half - (cornerY + discRadius), discRadius)

        let fontSize = sized(clamp(roundHalfUp(scale * Law.orbitFontRatio), Law.orbitMinFont, Law.orbitMaxFont))
        let radius = max(half + Law.orbitStoryRingOutset, painted) + Law.orbitGap + fontSize / 2

        return AvatarAdornments(
            rim: rim,
            presence: Presence(
                diameter: presenceDiameter,
                center: AvatarAdornmentPoint(x: size * farAnchor + presencePush, y: size * farAnchor + presencePush)
            ),
            mood: Mood(
                drawn: shown,
                side: moodSide,
                glyph: moodSide * Law.moodGlyphRatio,
                overhang: moodOverhang + push(moodReach, moodReach, moodSide / 2)
            ),
            circle: CircleBadge(
                drawn: circleDrawn,
                diameter: circleDiameter,
                glyph: circleDiameter * Law.circleGlyphRatio,
                center: AvatarAdornmentPoint(x: size * nearAnchor - circlePush, y: size * farAnchor + circlePush)
            ),
            peek: Peek(
                drawn: size >= Law.peekMinAvatar,
                diameter: peekDiameter,
                glyph: peekDiameter * Law.peekGlyphRatio,
                center: AvatarAdornmentPoint(x: size * farAnchor + peekPush, y: size * nearAnchor - peekPush)
            ),
            battery: Battery(
                drawn: cornerDrawn,
                iconWidth: iconWidth,
                iconHeight: iconHeight,
                showsLevel: cornerDrawn && iconWidth >= Law.batteryMinLevelWidth,
                offset: AvatarAdornmentPoint(x: cornerX - batteryPush, y: cornerY - batteryPush)
            ),
            phone: Phone(
                drawn: cornerDrawn,
                glyph: phoneGlyph,
                offset: AvatarAdornmentPoint(x: cornerX - phonePush, y: cornerY - phonePush)
            ),
            orbit: Orbit(
                drawn: size >= Law.orbitMinAvatar,
                fontSize: fontSize,
                radius: sized(radius),
                side: sized(2 * (radius + fontSize)),
                reach: sized(radius + fontSize / 2 - half)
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
