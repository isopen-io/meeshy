import Testing
import Foundation
@testable import MeeshyUI

/// K51 — l'appui long de la marque, lu comme des VALEURS (#26431) : le seuil que l'hôte remet, celui du système sans
/// lui, et le doigt qui ne fait jamais deux choses. Relâché avant le seuil, il bascule la version ; tenu jusqu'au
/// seuil, il ouvre la feuille et son relâcher ne bascule plus.
@Suite("MeeshyTranslationMark : l'appui long")
struct MeeshyTranslationMarkHoldTests {

    @Test("sans seuil donné par l'hôte, l'appui long est celui du système, le même que le bouton de verre")
    func threshold_defaultsToTheSystemLongPress() {
        #expect(MeeshyTranslationMarkRecipe.defaultExploreHoldDuration == MeeshyGlassButtonRecipe.longPressDuration)
        #expect(MeeshyTranslationMarkRecipe.exploreHoldSlop == MeeshyGlassButtonRecipe.longPressMaxMovement)
        #expect(Self.recipe().exploreHoldDuration == MeeshyTranslationMarkRecipe.defaultExploreHoldDuration,
                "un hôte qui ne dit rien garde le geste qu'il avait")
    }

    @Test("le seuil que l'hôte remet est celui du geste, quelle que soit la densité")
    func threshold_comesFromTheHost() {
        for density in MeeshyTranslationMarkDensity.allCases {
            #expect(Self.recipe(density: density, exploreHold: 0.3).exploreHoldDuration == 0.3, "\(density)")
        }
        #expect(Self.recipe(exploreHold: 0.3).exploreHoldDuration < MeeshyTranslationMarkRecipe.defaultExploreHoldDuration)
    }

    @Test("relâché avant le seuil, le doigt bascule la version")
    func hold_releasedBeforeTheThreshold_toggles() {
        var law = MeeshyTranslationMarkHoldLaw()
        law.press()
        #expect(!law.hasExplored)
        let toggles = law.release()
        #expect(toggles)
    }

    @Test("tenu jusqu'au seuil, il ouvre la feuille, et son relâcher ne bascule pas")
    func hold_heldToTheThreshold_exploresAndItsReleaseDoesNotToggle() {
        var law = MeeshyTranslationMarkHoldLaw()
        law.press()
        law.hold()
        #expect(law.hasExplored)
        let toggles = law.release()
        #expect(!toggles, "un appui long n'est jamais aussi un toucher")
    }

    @Test("le toucher qui suit un appui long bascule de nouveau")
    func hold_theNextTapTogglesAgain() {
        var law = MeeshyTranslationMarkHoldLaw()
        law.press()
        law.hold()
        let swallowed = law.release()
        #expect(!swallowed)
        law.press()
        let toggles = law.release()
        #expect(toggles)
    }

    @Test("un appui long dont le relâcher n'arrive jamais n'avale pas le toucher suivant")
    func hold_aLostRelease_doesNotSwallowTheNextTap() {
        var law = MeeshyTranslationMarkHoldLaw()
        law.press()
        law.hold()
        law.press()
        #expect(!law.hasExplored, "un nouvel appui réarme la bascule")
        let toggles = law.release()
        #expect(toggles)
    }

    @Test("sans appui long offert, chaque relâcher bascule")
    func hold_withoutExplore_everyReleaseToggles() {
        var law = MeeshyTranslationMarkHoldLaw()
        let first = law.release()
        let second = law.release()
        #expect(first && second)
    }

    @Test("garde de source : la marque est un bouton, et un appui long ordinaire posé sur un bouton ne gagne jamais")
    func source_holdNeverRidesAnOrdinaryLongPress() throws {
        let source = try KitAtomVectors.code("MeeshyTranslationMark.swift")
        #expect(!source.contains(".onLongPressGesture("),
                "le bouton garde le geste et joue son action au relâcher (mesuré, #25984) : la feuille ne s'ouvrirait pas")
    }

    @Test("garde de source : l'appui long reste doublé d'une action nommée pour le lecteur d'écran")
    func source_exploreKeepsItsNamedAction() throws {
        let source = try KitAtomVectors.code("MeeshyTranslationMark.swift")
        #expect(source.contains(".accessibilityAction(named:"))
        #expect(source.contains("kit.translation_mark.explore"))
    }

    private static func recipe(density: MeeshyTranslationMarkDensity = .action,
                               exploreHold: Double? = nil) -> MeeshyTranslationMarkRecipe {
        guard let exploreHold else {
            return MeeshyTranslationMarkRecipe.resolve(density: density, mode: .original, hasToggle: true, isPressed: false,
                                                       isPending: false, width: 390, reduceMotion: false)
        }
        return MeeshyTranslationMarkRecipe.resolve(density: density, mode: .original, hasToggle: true, isPressed: false,
                                                   isPending: false, width: 390, reduceMotion: false,
                                                   exploreHold: exploreHold)
    }
}
