import XCTest
@testable import Meeshy

/// Vecteurs partagés du rythme vertical de la rangée plate (#25144, décision
/// porteur du 2026-12-20 : « Script = lecture dense, Focal = lecture aérée »).
///
/// Le MÊME fichier que la loi `packages/shared/utils/row-rhythm.ts` et que les
/// rejeux web et Android — `packages/shared/fixtures/reading-modes/row-rhythm.vectors.json`,
/// ressource de bundle déjà câblée par `project.yml` (`MeeshyTests.resources`,
/// `../../packages/shared/fixtures`, `type: folder`). Le fichier est un OBJET
/// (`{ "$format": …, "vectors": […] }`), pas un tableau à la racine.
///
/// Ce que le rejeu prouve : `FocalMetrics.Rhythm.of(_:)` — la seule lecture de
/// la densité par la rangée (`FocalRow`) et par la géométrie d'élection du Focal
/// — rend, pour chaque densité, les trois cotes écrites à la main dans le
/// vecteur. Les gardes qui suivent tiennent ce que les vecteurs ne disent pas :
/// la contrainte de la loi (`flagLineTuck` ne dépasse jamais `paddingVertical`),
/// l'identité de Script avec le fil resserré (`FocalMetrics.Row`, jamais
/// modifié), et la place du verre de l'élu (`focusCardInnerMargin`) sous les
/// DEUX marges.
///
/// **Isolation** — `@MainActor` : `FocalRowInput.Density` suit l'isolation par
/// défaut de l'app (le module compile en `MainActor`, la cible de tests en
/// `nonisolated`), et le projeter depuis le JSON passe par ses cas, jamais par
/// `init(rawValue:)`.
@MainActor
final class FocalRowRhythmVectorTests: XCTestCase {

    // MARK: - Enveloppe et formes JSON

    private struct VectorFileJSON: Decodable {
        let vectors: [VectorCase]
    }

    private struct InputJSON: Decodable {
        let density: String
    }

    private struct ExpectedJSON: Decodable {
        let paddingVertical: Double
        let groupTopPadding: Double
        let flagLineTuck: Double
    }

    private struct VectorCase: Decodable {
        let _label: String
        let input: InputJSON
        let expected: ExpectedJSON
    }

    // MARK: - Chargement (bundle de tests)

    private static let resourceBaseName = "row-rhythm.vectors"

    /// Fichier introuvable, JSON invalide ou tableau vide ⇒ `XCTFail`
    /// explicite et tableau vide — jamais de vert silencieux à zéro cas
    /// exécuté (leçon 257).
    private static func loadVectors() -> [VectorCase] {
        guard let url = Bundle(for: FocalRowRhythmVectorTests.self).url(
            forResource: resourceBaseName,
            withExtension: "json",
            subdirectory: "fixtures/reading-modes"
        ) else {
            XCTFail("""
                \(resourceBaseName).json introuvable dans le bundle de tests sous \
                fixtures/reading-modes/. Vérifier la ressource \
                `../../packages/shared/fixtures` (type: folder) dans project.yml, \
                puis `xcodegen generate`.
                """)
            return []
        }

        do {
            let file = try JSONDecoder().decode(VectorFileJSON.self, from: Data(contentsOf: url))
            guard !file.vectors.isEmpty else {
                XCTFail("\(resourceBaseName).json contient ZÉRO cas — jamais de vert silencieux (leçon 257)")
                return []
            }
            return file.vectors
        } catch {
            XCTFail("\(resourceBaseName).json présent mais illisible ou mal formé : \(error)")
            return []
        }
    }

    /// La densité nommée par un vecteur. Un nom inconnu — une troisième densité
    /// ajoutée au fichier avant d'exister dans l'app — rougit au lieu de
    /// disparaître du rejeu.
    private static func density(named name: String) -> FocalRowInput.Density? {
        switch name {
        case "script": return .script
        case "focal": return .focal
        default: return nil
        }
    }

    // MARK: - Garde de harnais (leçon 257)

    /// Deux densités, deux vecteurs, ni plus ni moins : l'égalité, jamais `>=`,
    /// car un jeu amputé d'une densité resterait vert en ne prouvant plus rien.
    func test_vectors_fileHoldsExactlyTheTwoDensities() {
        let densities = Self.loadVectors().map(\.input.density)

        XCTAssertEqual(densities.sorted(), ["focal", "script"], "row-rhythm.vectors.json ne porte plus exactement script et focal — investiguer avant d'ajuster.")
    }

    // MARK: - Rejeu

    func test_rhythmOfDensity_matchesTheSharedVectors() throws {
        let cases = Self.loadVectors()
        XCTAssertFalse(cases.isEmpty, "aucun vecteur chargé — voir test_vectors_fileHoldsExactlyTheTwoDensities")

        for testCase in cases {
            let density = try XCTUnwrap(Self.density(named: testCase.input.density), "[\(testCase._label)] densité « \(testCase.input.density) » inconnue de l'app")
            let rhythm = FocalMetrics.Rhythm.of(density)

            XCTAssertEqual(Double(rhythm.paddingVertical), testCase.expected.paddingVertical, "[\(testCase._label)] paddingVertical")
            XCTAssertEqual(Double(rhythm.groupTopPadding), testCase.expected.groupTopPadding, "[\(testCase._label)] groupTopPadding")
            XCTAssertEqual(Double(rhythm.flagLineTuck), testCase.expected.flagLineTuck, "[\(testCase._label)] flagLineTuck")
        }
    }

    // MARK: - Ce que la loi tient en plus des vecteurs

    /// « `flagLineTuck` ne dépasse jamais `paddingVertical` » (`row-rhythm.ts`) :
    /// la cible tactile de la ligne de drapeaux déborde dans les marges
    /// verticales de la rangée, jamais au-delà.
    func test_flagLineTuck_neverExceedsThePaddingVertical_inEitherDensity() {
        for density in [FocalRowInput.Density.script, .focal] {
            let rhythm = FocalMetrics.Rhythm.of(density)

            XCTAssertLessThanOrEqual(rhythm.flagLineTuck, rhythm.paddingVertical, "\(density)")
        }
    }

    /// La respiration d'une TÊTE de suite reste au-dessus de la marge qui sépare
    /// deux rangées d'une suite, dans les deux lectures : c'est elle qui détache
    /// les suites entre elles quand on resserre leur intérieur.
    func test_groupTopPadding_staysAboveThePaddingVertical_inEitherDensity() {
        for density in [FocalRowInput.Density.script, .focal] {
            let rhythm = FocalMetrics.Rhythm.of(density)

            XCTAssertGreaterThan(rhythm.groupTopPadding, rhythm.paddingVertical, "\(density)")
        }
    }

    /// Script est le fil resserré, INCHANGÉ : ses cotes sont celles de
    /// `FocalMetrics.Row`, que les jetons `thread.row.*` et le web gardent.
    func test_scriptRhythm_isTheDenseRowCotes_unchanged() {
        let script = FocalMetrics.Rhythm.of(.script)

        XCTAssertEqual(script.paddingVertical, FocalMetrics.Row.paddingVertical)
        XCTAssertEqual(script.groupTopPadding, FocalMetrics.Row.groupTopPadding)
        XCTAssertEqual(script, FocalMetrics.Rhythm.script)
    }

    /// Focal est la lecture AÉRÉE : les cotes de `FocalMetrics.AiredRow`, que le
    /// web compare à ses propres littéraux (`check-curve.mjs`).
    func test_focalRhythm_isTheAiredRowCotes() {
        let focal = FocalMetrics.Rhythm.of(.focal)

        XCTAssertEqual(focal.paddingVertical, FocalMetrics.AiredRow.paddingVertical)
        XCTAssertEqual(focal.groupTopPadding, FocalMetrics.AiredRow.groupTopPadding)
        XCTAssertEqual(focal.flagLineTuck, FocalMetrics.AiredRow.flagLineTuck)
        XCTAssertEqual(focal, FocalMetrics.Rhythm.focal)
    }

    /// « Aérée » veut dire plus d'air que « dense », sur les trois cotes :
    /// une inversion ou une égalité rendrait la décision muette.
    func test_focalRhythm_isAirierThanTheScriptRhythm_onEveryCote() {
        let script = FocalMetrics.Rhythm.of(.script)
        let focal = FocalMetrics.Rhythm.of(.focal)

        XCTAssertGreaterThan(focal.paddingVertical, script.paddingVertical)
        XCTAssertGreaterThan(focal.groupTopPadding, script.groupTopPadding)
        XCTAssertGreaterThan(focal.flagLineTuck, script.flagLineTuck)
    }

    /// Le verre de l'élu (`focusCardInnerMargin`, 2 pt, miroir de
    /// `glassVerticalInset`) se pose DANS la marge de la rangée : il tient sous
    /// les deux rythmes, sans quoi `focusCardInsets` produirait des valeurs
    /// négatives que le `max(0, …)` masque sans les rendre justes.
    func test_glassInset_fitsInsideTheVerticalPaddingOfBothRhythms() {
        let inset = FocalScrollPerspective.focusCardInnerMargin

        XCTAssertLessThanOrEqual(inset, FocalMetrics.Rhythm.script.paddingVertical)
        XCTAssertLessThanOrEqual(inset, FocalMetrics.Rhythm.focal.paddingVertical)
    }
}
