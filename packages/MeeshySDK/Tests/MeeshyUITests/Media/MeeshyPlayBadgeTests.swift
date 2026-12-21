import Testing
import SwiftUI
@testable import MeeshyUI

/// La pastille de lecture d'une vignette vidéo (#21859, feed-22) : UN dessin,
/// lu comme des valeurs, pour le fil et le détail.
@Suite("MeeshyPlayBadge")
struct MeeshyPlayBadgeTests {

    @Test("au diamètre par défaut, le disque fait 36 pt et le glyphe 12")
    func recipe_default_drawsA36Disc() {
        let recipe = MeeshyPlayBadgeRecipe.resolve()
        #expect(recipe.diameter == 36)
        #expect(recipe.glyphSize == 12)
    }

    @Test("le triangle se recentre optiquement d'un trente-sixième du diamètre", arguments: [32.0, 36.0, 44.0])
    func recipe_glyphOffset_followsTheDiameter(diameter: Double) {
        let recipe = MeeshyPlayBadgeRecipe.resolve(diameter: diameter)
        #expect(recipe.glyphOffset == diameter / 36)
        #expect(recipe.glyphSize == (diameter / 3).rounded())
    }

    @Test("un diamètre nul ou négatif retombe sur le diamètre par défaut")
    func recipe_invalidDiameter_fallsBackToTheDefault() {
        #expect(MeeshyPlayBadgeRecipe.resolve(diameter: 0) == MeeshyPlayBadgeRecipe.resolve())
        #expect(MeeshyPlayBadgeRecipe.resolve(diameter: -4) == MeeshyPlayBadgeRecipe.resolve())
    }
}
