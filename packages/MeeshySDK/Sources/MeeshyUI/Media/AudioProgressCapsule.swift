import SwiftUI

// MARK: - La géométrie de la capsule

/// **La capsule d'avancement d'un fichier son, en VALEURS** (#21694). Une capsule allongée, pas un trait : sa
/// hauteur tient entre 16 et 20 pt, son rayon est la moitié de sa hauteur, et son remplissage mesure exactement la
/// part lue — nul à zéro, entier à la fin. Le remplissage n'a pas de largeur minimale (un `max(hauteur, …)`
/// afficherait 10 % pour 1 % lu) : c'est la capsule conteneur qui le DÉCOUPE, donc il reste arrondi au bord.
///
/// Le miroir de droite à gauche se décide UNE fois, ici, pour le remplissage ET pour le frottement : l'appui
/// cherche toujours du côté où la capsule se remplit.
public nonisolated enum AudioProgressCapsuleGeometry {
    public static let height: CGFloat = 18
    public static var cornerRadius: CGFloat { height / 2 }

    /// Le pas auquel une feuille compare son avancement : de l'ordre du pixel sur une capsule de bulle. Le pas de
    /// l'anneau (1/50) ferait sauter le remplissage de 4 pt sur 200 pt.
    public static let comparisonSteps: Double = 400

    /// La part lue, bornée à 0…1 ; NaN vaut zéro.
    public static func clampedFraction(_ fraction: Double) -> Double {
        guard !fraction.isNaN else { return 0 }
        return max(0, min(1, fraction))
    }

    /// La largeur du remplissage dans une capsule de `width` points.
    public static func fillWidth(fraction: Double, width: CGFloat) -> CGFloat {
        guard width.isFinite, width > 0 else { return 0 }
        return CGFloat(clampedFraction(fraction)) * width
    }

    /// Le bord gauche du remplissage : collé à gauche, ou à droite en écriture de droite à gauche.
    public static func fillOriginX(fraction: Double, width: CGFloat, isRightToLeft: Bool) -> CGFloat {
        guard isRightToLeft else { return 0 }
        return max(0, width - fillWidth(fraction: fraction, width: width))
    }

    /// La position cherchée par un appui à `locationX` (repère physique, de gauche à droite).
    public static func scrubFraction(locationX: CGFloat, width: CGFloat, isRightToLeft: Bool) -> Double {
        MeeshyWaveBarsLaw.scrubFraction(locationX: Double(locationX), width: Double(width), isRightToLeft: isRightToLeft)
    }

    /// L'avancement qu'une feuille compare : borné et arrondi au pas de comparaison.
    public static func quantized(_ fraction: Double) -> Double {
        (clampedFraction(fraction) * comparisonSteps).rounded() / comparisonSteps
    }
}

// MARK: - La capsule

/// La capsule d'avancement d'un fichier son (#21694) : un fond atténué, et la part lue à l'accent, découpée par la
/// capsule. Le repère est physique (gauche à droite) : l'hôte passe `isRightToLeft`, le même que celui de son
/// frottement. Décorative : la piste qui la porte parle pour elle. Publique : la citation, le mini-lecteur et le
/// plein écran (app) la dessinent aussi, à leur hauteur.
public struct AudioProgressCapsule: View {
    let width: CGFloat
    let fraction: Double
    let playedColor: Color
    let isDark: Bool
    let isRightToLeft: Bool
    var height: CGFloat = AudioProgressCapsuleGeometry.height
    /// La part déjà écoutée un jour, à l'accent atténué sous la part lue (#25948).
    var heardFraction: Double = 0

    public init(width: CGFloat, fraction: Double, playedColor: Color, isDark: Bool, isRightToLeft: Bool,
                height: CGFloat = AudioProgressCapsuleGeometry.height, heardFraction: Double = 0) {
        self.width = width
        self.fraction = fraction
        self.playedColor = playedColor
        self.isDark = isDark
        self.isRightToLeft = isRightToLeft
        self.height = height
        self.heardFraction = heardFraction
    }

    public var body: some View {
        let shape = Capsule(style: .continuous)
        ZStack(alignment: .topLeading) {
            shape.fill(MeeshyColors.textSecondary(isDark: isDark).opacity(0.22))
            fill(heardFraction).foregroundStyle(playedColor.opacity(AudioProgressRingRecipe.restingTintOpacity))
            fill(fraction).foregroundStyle(playedColor)
        }
        .frame(width: width, height: height, alignment: .topLeading)
        .clipShape(shape)
        .environment(\.layoutDirection, .leftToRight)
        .accessibilityHidden(true)
    }

    private func fill(_ fraction: Double) -> some View {
        Rectangle()
            .frame(width: AudioProgressCapsuleGeometry.fillWidth(fraction: fraction, width: width), height: height)
            .offset(x: AudioProgressCapsuleGeometry.fillOriginX(fraction: fraction, width: width,
                                                                 isRightToLeft: isRightToLeft))
    }
}
