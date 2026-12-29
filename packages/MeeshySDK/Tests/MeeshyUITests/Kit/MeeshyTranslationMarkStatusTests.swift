import Testing
import Foundation
import SwiftUI
@testable import MeeshyUI

/// K51 — ce qui arrive à la version que le geste promet (#26426) : un glyphe et une encre par état, jamais un
/// demi-effacement, et un toucher sans effet tant que la demande court ou attend le réseau.
@Suite("MeeshyTranslationMark : les états")
struct MeeshyTranslationMarkStatusTests {

    private static let file = "K51-MeeshyTranslationMark"

    @Test("chaque état a son glyphe, ses encres et son toucher")
    func status_followsTheVectors() throws {
        let rows = try KitAtomVectors.rows(Self.file, "etats")
        #expect(rows.count == 5)
        for row in rows {
            let recipe = Self.recipe(try Self.status(try #require(row["etat"] as? String)))
            #expect(recipe.glyph.rawValue == row["glyphe"] as? String, "\(row)")
            #expect(recipe.glyphInk.rawValue == row["encreGlyphe"] as? String, "\(row)")
            #expect(recipe.toggleInk.rawValue == row["encreVerbe"] as? String, "\(row)")
            #expect(recipe.acceptsToggle == row["toucher"] as? Bool, "\(row)")
        }
    }

    @Test("sans mesure l'anneau tourne ; avec, il se remplit")
    func ring_fillsWhenTheEngineMeasures() {
        #expect(Self.recipe(.pending(progress: nil)).ringFraction == nil)
        #expect(Self.ring(Self.recipe(.pending(progress: nil)), reduceMotion: false).spins)
        let measured = Self.recipe(.pending(progress: 0.4))
        #expect(measured.ringFraction == 0.4)
        #expect(!Self.ring(measured, reduceMotion: false).spins)
    }

    @Test("sous mouvement réduit, celui du système comme celui de l'app, l'anneau ne tourne pas")
    func ring_neverSpinsUnderReducedMotion() {
        let still = Self.recipe(.pending(progress: nil), reduceMotion: true)
        #expect(!Self.ring(still, reduceMotion: false).spins)
        #expect(Self.ring(still, reduceMotion: false).arcFraction == MeeshyProgressRingRecipe.sweepFraction)
        #expect(Self.recipe(.pending(progress: 0.4), reduceMotion: true).ringFraction == 0.4)
    }

    @Test("un état n'a d'anneau que pendant que la demande court")
    func ring_onlyWhilePending() {
        for status in [MeeshyTranslationMarkStatus.ready, .waiting, .failed, .unavailable] {
            #expect(Self.recipe(status, reduceMotion: true).ringFraction == nil, "\(status)")
            #expect(Self.recipe(status).glyph.systemImage != nil, "\(status)")
        }
        #expect(Self.recipe(.pending(progress: nil)).glyph.systemImage == nil)
    }

    @Test("aux tailles d'accessibilité, le verbe prend deux lignes ; ailleurs, une")
    @MainActor
    func verb_wrapsOnlyAtAccessibilitySizes() {
        #expect(MeeshyTranslationMark.actionLineLimit(at: .large) == 1)
        #expect(MeeshyTranslationMark.actionLineLimit(at: .xxxLarge) == 1)
        #expect(MeeshyTranslationMark.actionLineLimit(at: .accessibility1) == 2)
        #expect(MeeshyTranslationMark.actionLineLimit(at: .accessibility5) == 2)
    }

    // MARK: - Le drapeau à la place du verbe (#26779)

    @Test("contre un drapeau, chaque état a son petit signe ; au repos, le drapeau suffit")
    func flag_followsTheVectors() throws {
        let rows = try KitAtomVectors.rows(Self.file, "drapeau")
        #expect(rows.count == 5)
        for row in rows {
            let recipe = Self.recipe(try Self.status(try #require(row["etat"] as? String)))
            #expect(recipe.flagSign?.rawValue == row["signe"] as? String, "\(row)")
            #expect(recipe.flagSign == .ring || recipe.flagSign == nil || recipe.flagSign?.systemImage != nil, "\(row)")
        }
    }

    @Test("le drapeau et son signe ont les mesures des vecteurs, et la cible fait 44 pt sans les prendre à la rangée")
    func flag_measuresAndTarget() throws {
        let measures = try #require(try KitAtomVectors.load(Self.file)["mesures"] as? [String: Double])
        #expect(MeeshyTranslationMarkRecipe.flagSize == measures["drapeau"])
        #expect(MeeshyTranslationMarkRecipe.flagSignSize == measures["signeDrapeau"])
        let side = Self.recipe(.ready).tapTarget - 2 * MeeshyTranslationMarkRecipe.actionOverflow
        #expect(side == MeeshyTranslationMarkRecipe.flagSize, "un drapeau occupe sa place, le reste de la cible déborde")
    }

    @Test("« Explorer les langues » vient du kit")
    @MainActor
    func explore_isTheWordOfTheNamedAction() throws {
        let fr = try KitAtomVectors.lproj("fr", bundle: .module)
        #expect(MeeshyTranslationMarkWords.explore(bundle: fr, locale: Locale(identifier: "fr")) == "Explorer les langues")
    }

    @Test("les mots du document, au caractère près")
    @MainActor
    func words_areThoseOfTheDocument() throws {
        let fr = try KitAtomVectors.lproj("fr", bundle: .module)
        let locale = Locale(identifier: "fr")
        #expect(MeeshyTranslationMarkWords.pending(bundle: fr, locale: locale) == "Traduction en cours…")
        #expect(MeeshyTranslationMarkWords.transcribing(bundle: fr, locale: locale) == "Transcription…")
        #expect(MeeshyTranslationMarkWords.voicing(bundle: fr, locale: locale) == "Traduction de la voix…")
        #expect(MeeshyTranslationMarkWords.waiting(bundle: fr, locale: locale) == "En attente du réseau")
        #expect(MeeshyTranslationMarkWords.retry(bundle: fr, locale: locale) == "Réessayer")
        #expect(MeeshyTranslationMarkWords.unavailable(in: "fr", bundle: fr, locale: locale) == "Indisponible en français")
    }

    @Test("les mots des états existent dans les sept langues du catalogue", arguments: ["ar", "de", "en", "es", "it", "pt-BR"])
    @MainActor
    func words_existInEveryLanguage(code: String) throws {
        let fr = try KitAtomVectors.lproj("fr", bundle: .module)
        let other = try KitAtomVectors.lproj(code, bundle: .module)
        let locale = Locale(identifier: code)
        #expect(MeeshyTranslationMarkWords.waiting(bundle: other, locale: locale) != MeeshyTranslationMarkWords.waiting(bundle: fr, locale: locale))
        #expect(MeeshyTranslationMarkWords.retry(bundle: other, locale: locale) != MeeshyTranslationMarkWords.retry(bundle: fr, locale: locale))
        #expect(MeeshyTranslationMarkWords.voicing(bundle: other, locale: locale) != MeeshyTranslationMarkWords.voicing(bundle: fr, locale: locale))
        #expect(MeeshyTranslationMarkWords.transcribing(bundle: other, locale: locale) != MeeshyTranslationMarkWords.transcribing(bundle: fr, locale: locale))
        #expect(MeeshyTranslationMarkWords.unavailable(in: "ja", bundle: other, locale: locale)
                != MeeshyTranslationMarkWords.unavailable(in: "ja", bundle: fr, locale: locale))
    }

    private static func status(_ name: String) throws -> MeeshyTranslationMarkStatus {
        let known: [String: MeeshyTranslationMarkStatus] = [
            "ready": .ready, "pending": .pending(progress: nil), "waiting": .waiting, "failed": .failed, "unavailable": .unavailable
        ]
        return try #require(known[name])
    }

    private static func recipe(_ status: MeeshyTranslationMarkStatus, reduceMotion: Bool = false) -> MeeshyTranslationMarkRecipe {
        MeeshyTranslationMarkRecipe.resolve(density: .action, mode: .original, hasToggle: true, isPressed: false,
                                            status: status, width: 390, reduceMotion: reduceMotion)
    }

    /// L'anneau que K09 dessine de cette recette. `reduceMotion` : ce que K09 lit lui-même du système.
    private static func ring(_ recipe: MeeshyTranslationMarkRecipe, reduceMotion: Bool) -> MeeshyProgressRingRecipe {
        MeeshyProgressRingRecipe.resolve(progress: recipe.ringFraction, diameter: recipe.glyphSize, sweeps: false, showsPercent: false,
                                         hasCenter: false, tone: nil, reduceMotion: reduceMotion, increasedContrast: false)
    }
}
