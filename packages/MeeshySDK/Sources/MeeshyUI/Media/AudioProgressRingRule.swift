import SwiftUI
import MeeshySDK

// MARK: - La règle de l'anneau d'avancement

/// **L'avancement d'un son se lit en anneau autour de lecture / arrêt**
/// (#21526). L'anneau part de midi et tourne
/// dans le sens horaire ; son pourcentage se pose à midi et ouvre le plein
/// écran. La loi de la puce reste l'unique loi : elle reçoit ici l'angle et le
/// pourcentage, que tout lecteur du dépôt consomme au lieu de les reformater.
public nonisolated extension AudioWaveformChipLaw {
    /// Midi, en degrés du repère de dessin (0° pointe vers la fin de ligne).
    static let ringStartDegrees: Double = -90

    /// L'angle atteint par l'arc : midi à 0, un tour complet à 1.
    static func ringAngleDegrees(fraction: Double) -> Double {
        ringStartDegrees + Double(percentageFraction(fraction)) * 360
    }

    /// Le pourcentage écrit à midi : 0 avant la lecture, 100 à la fin seulement
    /// (troncature), `nil` quand la durée est inconnue.
    static func ringPercent(fraction: Double, total: TimeInterval) -> Int? {
        guard total.isFinite, total > 0 else { return nil }
        return percentage(fraction)
    }

    /// Un pourcentage entier dans les chiffres et la ponctuation du lecteur.
    static func percentText(_ percent: Int, locale: Locale = .current) -> String {
        (Double(percent) / 100).formatted(.percent.precision(.fractionLength(0)).locale(locale))
    }

    /// Le pourcentage DIT par un lecteur d'écran : le même que celui qui est écrit.
    static func spokenPercent(fraction: Double, locale: Locale = .current) -> String {
        percentText(percentage(fraction), locale: locale)
    }

    private static func percentageFraction(_ fraction: Double) -> Double {
        guard !fraction.isNaN else { return 0 }
        return max(0, min(1, fraction))
    }
}

// MARK: - La recette de l'anneau

/// Qui parle dans l'anneau : un seul anneau à la fois autour de la commande.
public nonisolated enum AudioProgressRingVoice: Sendable, Equatable {
    /// L'avancement de la lecture.
    case playback
    /// Le transfert en cours (chargement, téléchargement) : la lecture se tait.
    case transfer
}

/// **La géométrie de l'anneau d'avancement, en VALEURS.** L'anneau entoure le
/// disque sans le couvrir ni déplacer la mise en page : il déborde du cadre du
/// disque, qui reste l'ancre de l'aperçu d'appui long (#11339). Le pourcentage
/// repose sur le bord haut du disque, à midi : il couvre le trait de l'anneau et
/// n'entre jamais dans le cadre du disque.
public nonisolated struct AudioProgressRingRecipe: Sendable, Equatable {
    /// L'accent atténué au repos, comme l'onde.
    public static let restingTintOpacity: Double = 0.4
    /// Ce dont la cible du pourcentage déborde ses glyphes, en largeur seulement.
    public static let percentTouchInset: CGFloat = 6
    /// Le trait du contour des glyphes du pourcentage.
    static let minimumOverhang = 2
    static let maximumOverhang = 6

    public let discDiameter: Double
    public let ringDiameter: Double
    public let stroke: Double
    public let innerDiameter: Double
    /// Ce dont l'anneau déborde le disque, de chaque côté.
    public let overhang: Double

    /// Le plus petit anneau de K09 dont le cercle intérieur dégage le disque :
    /// l'anneau l'entoure sans jamais mordre sur son glyphe.
    public static func resolve(discDiameter: Double) -> AudioProgressRingRecipe {
        let disc = discDiameter.isFinite ? max(0, discDiameter) : 0
        let overhang = (minimumOverhang...maximumOverhang).first { candidate in
            let ring = disc + 2 * Double(candidate)
            return ring - 2 * MeeshyProgressRingRecipe.strokeWidth(diameter: ring) >= disc
        } ?? maximumOverhang
        let ring = disc + 2 * Double(overhang)
        let stroke = MeeshyProgressRingRecipe.strokeWidth(diameter: ring)
        return AudioProgressRingRecipe(
            discDiameter: disc,
            ringDiameter: ring,
            stroke: stroke,
            innerDiameter: ring - 2 * stroke,
            overhang: Double(overhang)
        )
    }

    /// Le point où repose le pourcentage, depuis le centre du disque : midi, sur
    /// le bord du disque.
    public var percentAnchor: CGPoint {
        let radians = AudioWaveformChipLaw.ringAngleDegrees(fraction: 0) * .pi / 180
        return CGPoint(x: discDiameter / 2 * cos(radians), y: discDiameter / 2 * sin(radians))
    }

    public static func voice(isTransferring: Bool, isLoading: Bool) -> AudioProgressRingVoice {
        isTransferring || isLoading ? .transfer : .playback
    }

    /// Le pourcentage n'est un bouton que si l'hôte ouvre un plein écran ; sinon
    /// c'est un texte que les touchers traversent.
    public static func percentIsTappable(hasFullscreen: Bool) -> Bool {
        hasFullscreen
    }

    public static func tintOpacity(isLive: Bool) -> Double {
        isLive ? 1 : restingTintOpacity
    }
}

// MARK: - La règle du contour

/// **Un texte contouré** se lit sur des barres claires comme sombres : les
/// glyphes sont redessinés autour d'eux-mêmes dans la couleur du contour, puis
/// une fois par-dessus dans l'encre. Ni ombre ni flou.
public nonisolated enum AudioOutlineRule {
    public static let width: CGFloat = 1

    /// Les huit décalages du contour, pour un trait de `width` points.
    public static func offsets(width: CGFloat) -> [CGPoint] {
        let steps: [CGFloat] = [-1, 0, 1]
        return steps.flatMap { x in steps.map { y in CGPoint(x: x * width, y: y * width) } }
            .filter { $0.x != 0 || $0.y != 0 }
    }

    public static func ink(isDark: Bool) -> Color {
        isDark ? Color.white : Color.black
    }

    public static func outline(isDark: Bool) -> Color {
        isDark ? Color.black : Color.white
    }
}
