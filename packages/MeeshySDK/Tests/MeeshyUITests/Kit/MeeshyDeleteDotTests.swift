import Testing
import Foundation
@testable import MeeshyUI

/// K57 — la pastille de suppression lue comme des VALEURS (#25840) : le rond de
/// 14, la croix de 8, le fond à 55 %, la cible de 44, puis les gardes de source
/// (la vue lit la recette, le nom dit vient de l'hôte).
@Suite("MeeshyDeleteDot")
struct MeeshyDeleteDotTests {

    private static let file = "K57-MeeshyDeleteDot"

    @Test("la recette suit les vecteurs partagés : rond, croix, fond, cible, glyphe")
    func recipe_followsTheVectors() throws {
        let vectors = try KitAtomVectors.load(Self.file)
        let recipe = MeeshyDeleteDotRecipe.resolve()
        #expect(recipe.diameter == vectors["diametre"] as? Double)
        #expect(recipe.glyphSize == vectors["croix"] as? Double)
        #expect(recipe.fillOpacity == vectors["fondOpacite"] as? Double)
        #expect(recipe.tapTarget == vectors["cible"] as? Double)
        #expect(MeeshyDeleteDotRecipe.glyph == vectors["glyphe"] as? String)
        #expect(recipe.hitOutset == vectors["debord"] as? Double)
    }

    @Test("le rond garde 14, la croix 8, le fond 55 %, la cible 44 : la taille d'iOS est gardée")
    func recipe_keepsTheSlideRailMeasures() {
        let recipe = MeeshyDeleteDotRecipe.resolve()
        #expect(recipe.diameter == 14)
        #expect(recipe.glyphSize == 8)
        #expect(recipe.fillOpacity == 0.55)
        #expect(recipe.tapTarget == 44)
        #expect(recipe.glyphPadding == 2)
    }

    @Test("la cible déborde le rond de 15 de chaque côté, jamais d'un débord négatif")
    func recipe_hitOutset_neverNegative() {
        #expect(MeeshyDeleteDotRecipe.resolve().hitOutset == 15)
        let wide = MeeshyDeleteDotRecipe(diameter: 50, glyphSize: 8, glyphPadding: 2, fillOpacity: 0.55, tapTarget: 44)
        #expect(wide.hitOutset == 0)
    }

    @Test("la vue lit la recette, nomme le bouton par le mot de l'hôte et élargit le toucher sans grandir")
    func view_readsTheRecipe() throws {
        let source = try KitAtomVectors.code("MeeshyDeleteDot.swift")
        #expect(source.contains("MeeshyDeleteDotRecipe.resolve()"))
        #expect(source.contains(".accessibilityLabel(Text(verbatim: label))"))
        #expect(source.contains(".contentShape(Rectangle().inset(by: CGFloat(-recipe.hitOutset)))"))
        #expect(source.contains("MeeshyColors.plateauNoir.opacity(recipe.fillOpacity)"))
        #expect(!source.contains("Color.black"), "le noir vient de la palette")
        #expect(!source.contains("0.55"), "l'opacité vient de la recette")
    }
}
