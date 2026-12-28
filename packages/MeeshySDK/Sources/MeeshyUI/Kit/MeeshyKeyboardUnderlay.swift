import SwiftUI

/// La recette de `MeeshyKeyboardUnderlay`, en nombres.
public nonisolated enum MeeshyKeyboardUnderlayRecipe {
    /// Ce que le contraste du contenu gagne sous le clavier, dont la matière l'éteint ensuite.
    static let contrastGain: Double = 2
    static let saturation: Double = MeeshyOpacity.medium
    /// La bande attend que le clavier soit posé : pendant qu'il monte, elle dépasserait au-dessus de lui.
    static let settleDelay: TimeInterval = 0.4
    static let topRadius: CGFloat = 32
    static let bottomRadius: CGFloat = 62

    /// Le gris qui multiplie l'écart au fond par `contrastGain` : au blanc en clair (`colorBurn`), au noir en sombre
    /// (`colorDodge`). Le fond pur, lui, ne bouge pas.
    static func gainWhite(isDark: Bool) -> Double {
        isDark ? 1 - 1 / contrastGain : 1 / contrastGain
    }

    static func isShown(cover: CGFloat, reduceTransparency: Bool) -> Bool {
        cover > 0 && !reduceTransparency
    }

    /// Un fondu une fois le clavier posé ; `nil` quand il part, la bande s'en va avant lui. Rien ne bouge : le fondu
    /// vaut aussi sous « Réduire les animations ».
    static func fade(isShown: Bool) -> Animation? {
        isShown ? .easeOut(duration: 0.2).delay(settleDelay) : nil
    }
}

/// **Le contenu passe derrière le clavier : on en devine les couleurs, on n'en lit aucun mot.**
///
/// Le clavier du système est dessiné hors de l'app et ne laisse passer qu'une part fixe de ce qu'il couvre, bords de
/// lettres compris. Cette bande se pose sur le contenu, sous le clavier : elle le floute, puis ravive ses couleurs
/// pour que le clavier en garde plus.
///
/// À poser en `overlay` d'une vue qui RESPECTE la zone du clavier : la bande pend sous son bord bas. Elle ne paraît
/// qu'une fois le clavier posé et part avant lui, donc jamais à découvert.
public struct MeeshyKeyboardUnderlay: View {
    private typealias Recipe = MeeshyKeyboardUnderlayRecipe

    private let cover: CGFloat

    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency

    /// - Parameter cover: ce que le clavier couvre du bas de l'écran ; 0, il n'est pas là.
    public init(cover: CGFloat) {
        self.cover = cover
    }

    public var body: some View {
        let isShown = Recipe.isShown(cover: cover, reduceTransparency: reduceTransparency)
        Color.clear
            .overlay(alignment: .bottom) {
                surface
                    .frame(height: cover)
                    .offset(y: cover)
                    .animation(nil, value: cover)
                    .opacity(isShown ? 1 : 0)
                    .animation(Recipe.fade(isShown: isShown), value: isShown)
            }
            .allowsHitTesting(false)
            .accessibilityHidden(true)
    }

    private var surface: some View {
        let isDark = colorScheme == .dark
        return ZStack {
            Rectangle().fill(.ultraThinMaterial)
            Rectangle().fill(Color(white: Recipe.gainWhite(isDark: isDark)))
                .blendMode(isDark ? .colorDodge : .colorBurn)
            Rectangle().fill(Color.red)
                .blendMode(.saturation)
                .opacity(Recipe.saturation)
        }
        .clipShape(shape)
    }

    /// Un peu plus ronde que le clavier : la bande ne dépasse jamais de ses coins.
    private var shape: UnevenRoundedRectangle {
        UnevenRoundedRectangle(topLeadingRadius: Recipe.topRadius, bottomLeadingRadius: Recipe.bottomRadius,
                               bottomTrailingRadius: Recipe.bottomRadius, topTrailingRadius: Recipe.topRadius,
                               style: .continuous)
    }
}
