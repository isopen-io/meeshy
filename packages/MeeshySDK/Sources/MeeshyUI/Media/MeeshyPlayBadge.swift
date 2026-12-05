import SwiftUI

/// Les mesures de la pastille de lecture : le disque, le glyphe et son
/// recentrage optique (un triangle paraît décalé à gauche dans un cercle).
public nonisolated struct MeeshyPlayBadgeRecipe: Equatable, Sendable {
    public static let defaultDiameter = Double(MeeshyControlSize.regular)

    public let diameter: Double
    public let glyphSize: Double
    public let glyphOffset: Double

    public static func resolve(diameter: Double = defaultDiameter) -> MeeshyPlayBadgeRecipe {
        let side = diameter > 0 ? diameter : defaultDiameter
        return MeeshyPlayBadgeRecipe(diameter: side, glyphSize: (side / 3).rounded(), glyphOffset: side / 36)
    }

    public var glyphFont: Font {
        Font.system(size: CGFloat(glyphSize), weight: .bold)
    }
}

/// **La pastille de lecture d'une vignette vidéo**, sur le verre du kit
/// (#21859). Atome opaque : l'appelant passe l'encre du glyphe et, s'il le
/// veut, une teinte de verre (l'accent d'une conversation ou d'un auteur). Elle
/// est décorative : la cellule qui la porte dit ce qu'est le média.
public struct MeeshyPlayBadge: View {
    private let recipe: MeeshyPlayBadgeRecipe
    private let glyphTint: Color
    private let glassTint: Color?
    private let tone: MeeshyGlassTone?

    public init(
        diameter: Double = MeeshyPlayBadgeRecipe.defaultDiameter,
        glyphTint: Color = .white,
        glassTint: Color? = nil,
        tone: MeeshyGlassTone? = .deep
    ) {
        self.recipe = MeeshyPlayBadgeRecipe.resolve(diameter: diameter)
        self.glyphTint = glyphTint
        self.glassTint = glassTint
        self.tone = tone
    }

    public var body: some View {
        Image(systemName: "play.fill")
            .font(recipe.glyphFont)
            .foregroundStyle(glyphTint)
            .offset(x: recipe.glyphOffset)
            .frame(width: recipe.diameter, height: recipe.diameter)
            .meeshyGlass(in: Circle(), tone: tone, tint: glassTint)
            .accessibilityHidden(true)
    }
}
