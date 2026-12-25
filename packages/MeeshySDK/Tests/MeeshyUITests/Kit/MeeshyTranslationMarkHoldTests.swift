import Testing
import Foundation
@testable import MeeshyUI

/// K51 — l'appui long de la marque, lu comme des VALEURS (#26431) : le seuil que l'hôte remet, celui du système sans
/// lui, et le doigt qui ne fait jamais deux choses. Relâché avant le seuil, il bascule la version ; tenu jusqu'au
/// seuil, il ouvre la feuille et son relâcher ne bascule plus.
@Suite("MeeshyTranslationMark : l'appui long")
struct MeeshyTranslationMarkHoldTests {

    private static let pressedAt = Date(timeIntervalSince1970: 26_431)
    private static let hostHold = 0.3

    // MARK: - Le seuil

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
            #expect(Self.recipe(density: density, exploreHold: Self.hostHold).exploreHoldDuration == Self.hostHold,
                    "\(density)")
        }
        let handed = Self.recipe(exploreHold: Self.hostHold).exploreHoldDuration
        #expect(handed < MeeshyTranslationMarkRecipe.defaultExploreHoldDuration, "un seuil plus court que celui du système passe tel quel")
    }

    // MARK: - Le doigt

    @Test("relâché avant le seuil, le doigt bascule la version")
    func finger_releasedBeforeTheThreshold_toggles() {
        var latch = MeeshyHoldLatch()
        latch.pressBegan(now: Self.pressedAt)
        let swallowed = latch.consumesTap()
        #expect(!swallowed)
    }

    @Test("tenu jusqu'au seuil, il ouvre la feuille, et son relâcher ne bascule pas, aussi tard qu'il vienne")
    func finger_heldToTheThreshold_itsReleaseDoesNotToggle() {
        var latch = MeeshyHoldLatch()
        latch.pressBegan(now: Self.pressedAt)
        latch.fire(now: Self.pressedAt.addingTimeInterval(Self.hostHold))
        let swallowed = latch.consumesTap()
        #expect(swallowed, "un appui long n'est jamais aussi un toucher")
        let next = latch.consumesTap()
        #expect(!next, "une seule fois : le toucher suivant bascule")
    }

    @Test("le signal de début qui accompagne la fin de l'appui long ne réarme pas la bascule")
    func finger_theEchoOfTheHold_keepsItsReleaseSwallowed() {
        var latch = MeeshyHoldLatch()
        latch.fire(now: Self.pressedAt)
        latch.pressBegan(now: Self.pressedAt.addingTimeInterval(MeeshyHoldLatch.echoInterval / 2))
        let swallowed = latch.consumesTap()
        #expect(swallowed)
    }

    @Test("la feuille ouverte a pris le relâcher : le toucher suivant bascule quand même")
    func finger_aLostRelease_doesNotSwallowTheNextTap() {
        var latch = MeeshyHoldLatch()
        latch.fire(now: Self.pressedAt)
        latch.pressBegan(now: Self.pressedAt.addingTimeInterval(2))
        let swallowed = latch.consumesTap()
        #expect(!swallowed)
    }

    // MARK: - Le montage

    @Test("garde de source : la marque est un bouton, et un appui long ordinaire posé sur un bouton ne gagne jamais")
    func source_holdNeverRidesAnOrdinaryLongPress() throws {
        let source = try KitAtomVectors.code("MeeshyTranslationMark.swift")
        #expect(!source.contains(".onLongPressGesture("),
                "le bouton garde le geste et joue son action au relâcher (mesuré, #25984) : la feuille ne s'ouvrirait pas")
    }

    @Test("garde de source : chaque bouton de la marque consulte le loquet, que l'appui long arme et qu'un nouvel appui réarme")
    func source_everyToggleReadsTheLatch() throws {
        let source = try KitAtomVectors.code("MeeshyTranslationMark.swift")
        let buttons = Self.count("Button {", in: source)
        #expect(buttons > 0, "la marque n'a plus de bouton : cette garde ne lit plus rien")
        #expect(Self.count("guard !hold.consumesTap()", in: source) == buttons,
                "la loi ne protège que si le toucher la consulte")
        let holds = Self.count("LongPressGesture(", in: source)
        #expect(holds > 0, "la marque n'a plus d'appui long : cette garde ne lit plus rien")
        #expect(Self.count("hold.fire()", in: source) == holds)
        #expect(Self.count("hold.pressBegan()", in: source) == holds)
    }

    @Test("garde de source : le début d'un appui se lit aussi à l'état pressé du bouton, là où l'appui long ne le dit pas")
    func source_aNewPressRearmsTheLatchFromThePressedState() throws {
        let source = try KitAtomVectors.code("MeeshyTranslationMark.swift")
        let buttons = Self.count("Button {", in: source)
        #expect(buttons > 0, "la marque n'a plus de bouton : cette garde ne lit plus rien")
        #expect(Self.count(".buttonStyle(MeeshyTranslationMarkToggleStyle(", in: source) == buttons)
        #expect(Self.count("hold: $hold", in: source) == 2 * buttons,
                "le style et le geste de chaque bouton lisent le même loquet")
        #expect(Self.count("adaptiveOnChange(of: configuration.isPressed)", in: source) == 1)
        #expect(Self.count("hold.wrappedValue.pressBegan()", in: source) == 1,
                "sous iOS 18, LongPressGesture ne dit pas son début : un relâcher pris par la feuille avalerait le toucher suivant")
    }

    @Test("garde de source : le geste attend le seuil que l'hôte a remis, jamais une durée recopiée")
    func source_holdWaitsForTheThresholdOfTheHost() throws {
        let source = try KitAtomVectors.code("MeeshyTranslationMark.swift")
        let buttons = Self.count("Button {", in: source)
        #expect(source.contains("exploreHold: exploreHoldDuration"), "la recette reçoit le seuil de l'hôte")
        #expect(Self.count("holdDuration: recipe.exploreHoldDuration", in: source) == buttons,
                "chaque bouton remet au geste le seuil de la recette")
        #expect(Self.count("LongPressGesture(minimumDuration: holdDuration", in: source) == Self.count("LongPressGesture(", in: source),
                "une durée recopiée dans le geste se sépare du seuil de l'hôte au premier réglage")
    }

    @Test("garde de source : l'appui long reste doublé d'une action nommée pour le lecteur d'écran")
    func source_exploreKeepsItsNamedAction() throws {
        let source = try KitAtomVectors.code("MeeshyTranslationMark.swift")
        #expect(source.contains(".accessibilityAction(named:"))
        #expect(source.contains("kit.translation_mark.explore"))
    }

    private static func count(_ needle: String, in source: String) -> Int {
        source.components(separatedBy: needle).count - 1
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
