import SwiftUI

/// **La palette des fréquences du talkie, une seule fois** (#20531, #21694) : orange au grave, ambre, bleu clair,
/// puis bleu à l'aigu. C'est une palette SÉMANTIQUE — la couleur dit la hauteur du son —, pas l'accent d'une
/// conversation. La bulle et le ruban du talkie en direct, le spectre du lecteur et celui du plein écran la
/// projettent ; aucun ne redéclare ses arrêts.
public nonisolated enum TalkieSpectrumPalette {
    /// Les arrêts, du grave à l'aigu.
    public static let stops: [Color] = [
        MeeshyColors.orange500, MeeshyColors.amber500, MeeshyColors.info, MeeshyColors.blue500,
    ]

    /// Le dégradé d'un spectre à plat : le grave à gauche, l'aigu à droite.
    public static var linear: Gradient { Gradient(colors: stops) }

    /// Le dégradé d'un spectre en tour : l'aigu reboucle sur le grave, sans couture.
    public static var conic: Gradient { Gradient(colors: stops + [stops[0]]) }
}
