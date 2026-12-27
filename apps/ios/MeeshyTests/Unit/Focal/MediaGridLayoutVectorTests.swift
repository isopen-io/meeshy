import XCTest
@testable import Meeshy

/// Vecteurs partagés de la loi de la grille de médias (#25144, décision
/// porteur 2026-12-20 : « les grilles de médias suivent les ratios de leurs
/// pièces »).
///
/// Le MÊME fichier que la suite vitest de `packages/shared/utils/media-grid.ts`
/// et que les rejeux web et Android — `packages/shared/fixtures/reading-modes/media-grid.vectors.json`,
/// copié comme ressource de bundle (`project.yml`, `MeeshyTests.resources`,
/// `../../packages/shared/fixtures`, `type: folder`, déjà câblée : aucune
/// modification de `project.yml` n'est requise). Le fichier est un OBJET
/// (`{ "$format": …, "vectors": […] }`), pas un tableau à la racine — même
/// enveloppe que `MessageGroupingVectorTests` et `RiverLaneVectorTests`.
///
/// Ce que le rejeu prouve : `MediaGridLayout.make(width:ratios:spacing:)`, la
/// fonction que le Fil ET la bulle lisent pour poser leurs cases, rend pour
/// chaque entrée EXACTEMENT la hauteur et les quatre cotes (`x`, `y`, largeur,
/// hauteur) de chaque case écrites dans le vecteur, à 1e-3 près (le fichier
/// arrondit à six décimales), ou `nil` quand le vecteur attend `null` — une
/// seule pièce, aucune, une largeur nulle ou négative : le solo a ses propres lois.
///
/// **Les bornes de la loi sont chacune portée par un vecteur** — et leur
/// présence est elle-même vérifiée ci-dessous, sans quoi un fichier amputé de
/// l'un d'eux resterait vert en ne prouvant plus rien (leçon 257) :
/// le plancher d'une paire (0,3 × largeur), celui du héros (0,55 × largeur),
/// le plafond d'une rangée de quatre pièces (0,5 × largeur), le repli 4/3 d'un
/// rapport inconnu ou nul, le rapport borné à [0,6 ; 1,8], l'interstice
/// personnalisé ou nul et la coupe à quatre pièces.
///
/// `MeeshyTests` est `nonisolated` et `MediaGridLayout` l'est aussi (loi
/// pure, sans UI) : aucun `@MainActor` ici.
final class MediaGridLayoutVectorTests: XCTestCase {

    // MARK: - Enveloppe et formes JSON

    private struct VectorFileJSON: Decodable {
        let vectors: [VectorCase]
    }

    private struct InputJSON: Decodable {
        let width: Double
        /// OPTIONNEL, comme côté TS (`spacing?`) : absent vaut l'interstice de la loi.
        let spacing: Double?
        /// Largeur ÷ hauteur de chaque pièce ; `null` = inconnu.
        let ratios: [Double?]
    }

    private struct CellJSON: Decodable {
        let x: Double
        let y: Double
        let width: Double
        let height: Double
    }

    private struct ExpectedJSON: Decodable {
        let height: Double
        let cells: [CellJSON]
    }

    private struct VectorCase: Decodable {
        let _label: String
        let input: InputJSON
        /// `null` dans le fichier : « ce n'est pas une grille ».
        let expected: ExpectedJSON?
    }

    // MARK: - Chargement (bundle de tests)

    private static let resourceBaseName = "media-grid.vectors"

    /// Le fichier arrondit à six décimales ; la tolérance est celle du fichier.
    private static let tolerance: CGFloat = 1e-3

    /// Fichier introuvable, JSON invalide ou tableau vide ⇒ `XCTFail`
    /// explicite et tableau vide — jamais de vert silencieux à zéro cas
    /// exécuté (leçon 257).
    private static func loadVectors() -> [VectorCase] {
        guard let url = Bundle(for: MediaGridLayoutVectorTests.self).url(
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

    // MARK: - Projection d'un vecteur dans la loi réelle

    /// L'entrée d'un vecteur, projetée dans la loi réelle. L'interstice absent
    /// du vecteur n'est PAS recopié ici : c'est le défaut de la loi qui est
    /// éprouvé, celui que le Fil et la bulle lisent.
    private static func layout(for input: InputJSON) -> MediaGridLayout? {
        let ratios: [CGFloat?] = input.ratios.map { $0.map { CGFloat($0) } }
        guard let spacing = input.spacing else {
            return MediaGridLayout.make(width: CGFloat(input.width), ratios: ratios)
        }
        return MediaGridLayout.make(width: CGFloat(input.width), ratios: ratios, spacing: CGFloat(spacing))
    }

    private static func expectedGrids(in cases: [VectorCase]) -> [(input: InputJSON, expected: ExpectedJSON)] {
        cases.compactMap { testCase in
            testCase.expected.map { (input: testCase.input, expected: $0) }
        }
    }

    private static func isClose(_ value: Double, to target: Double) -> Bool {
        abs(value - target) < 1e-6
    }

    // MARK: - Garde de harnais (leçon 257)

    /// Re-preuve mécanique : 23 cas, ni plus ni moins (19 jusqu'à la relecture du
    /// lot #25144, qui a ajouté les deux rangées justifiées qui touchent le
    /// plancher, l'interstice nul et la largeur négative). Un changement de ce
    /// compte s'investigue AVANT d'ajuster ce nombre : l'égalité, jamais `>=`,
    /// car un jeu amputé resterait vert.
    func test_vectors_fileHoldsExactlyTwentyThreeCases() {
        XCTAssertEqual(
            Self.loadVectors().count, 23,
            "media-grid.vectors.json ne contient plus 23 cas — investiguer avant d'ajuster."
        )
    }

    /// Les vecteurs ATTEIGNENT-ils chaque borne de la loi ? Un jeu amputé du
    /// cas qui touche un plancher ou un plafond repasserait au vert sans plus
    /// rien garder de ce plancher ou de ce plafond.
    func test_vectors_reachEveryBoundOfTheLaw() {
        let cases = Self.loadVectors()
        let grids = Self.expectedGrids(in: cases)

        XCTAssertTrue(
            grids.contains { $0.input.ratios.count == 2 && Self.isClose($0.expected.height, to: 0.3 * $0.input.width) },
            "aucun vecteur n'atteint le plancher d'une paire (0,3 × largeur)."
        )
        XCTAssertTrue(
            grids.contains { $0.input.ratios.count == 3 && Self.isClose($0.expected.height, to: 0.55 * $0.input.width) },
            "aucun vecteur n'atteint le plancher du héros (0,55 × largeur)."
        )
        XCTAssertTrue(
            grids.contains { $0.input.ratios.count == 4 && Self.isClose($0.expected.cells[0].height, to: 0.5 * $0.input.width) },
            "aucun vecteur n'atteint le plafond d'une rangée de quatre pièces (0,5 × largeur)."
        )
        XCTAssertTrue(
            grids.contains { $0.input.ratios.count > 4 && $0.expected.cells.count == 4 },
            "aucun vecteur ne porte plus de quatre pièces : la coupe à quatre n'est plus gardée."
        )
    }

    /// Les vecteurs EXERCENT-ils les entrées que la loi doit absorber ? Rapport
    /// inconnu, nul ou négatif (4/3), rapport extrême (borné), interstice
    /// personnalisé, et les trois refus (une pièce, aucune, largeur nulle).
    func test_vectors_exerciseUnknownExtremeAndRefusedInputs() {
        let cases = Self.loadVectors()

        XCTAssertTrue(
            cases.contains { $0.input.ratios.contains { $0 == nil } },
            "aucun vecteur ne porte de rapport inconnu (null)."
        )
        XCTAssertTrue(
            cases.contains { $0.input.ratios.contains { ($0 ?? 1) <= 0 } },
            "aucun vecteur ne porte de rapport nul ou négatif."
        )
        XCTAssertTrue(
            cases.contains { $0.input.ratios.contains { ($0 ?? 1) > 0 && (($0 ?? 1) < 0.6 || ($0 ?? 1) > 1.8) } },
            "aucun vecteur ne porte de rapport extrême à borner dans [0,6 ; 1,8]."
        )
        XCTAssertTrue(
            cases.contains { $0.input.spacing != nil },
            "aucun vecteur ne porte d'interstice personnalisé."
        )
        XCTAssertTrue(
            cases.contains { $0.expected == nil && $0.input.ratios.count == 1 },
            "aucun vecteur ne refuse une pièce seule."
        )
        XCTAssertTrue(
            cases.contains { $0.expected == nil && $0.input.ratios.isEmpty },
            "aucun vecteur ne refuse l'absence de pièce."
        )
        XCTAssertTrue(
            cases.contains { $0.expected == nil && $0.input.width == 0 },
            "aucun vecteur ne refuse une largeur nulle."
        )
        XCTAssertTrue(
            cases.contains { $0.expected == nil && $0.input.width < 0 },
            "aucun vecteur ne refuse une largeur négative."
        )
        XCTAssertTrue(
            cases.contains { $0.input.spacing == 0 },
            "aucun vecteur ne pose un interstice nul (cases bord à bord)."
        )
    }

    /// Chaque vecteur attendu pose autant de cases que de pièces gardées (deux,
    /// trois ou quatre) : un fichier dont une ligne serait plus courte que ses
    /// pièces ferait rejouer `zip` sur un préfixe et passer pour vert.
    func test_vectors_everyExpectedGridHoldsOneCellPerKeptPiece() {
        for testCase in Self.loadVectors() {
            guard let expected = testCase.expected else { continue }
            let kept = min(testCase.input.ratios.count, MediaGridLayout.maxCells)
            XCTAssertEqual(expected.cells.count, kept, "[\(testCase._label)] cases attendues")
        }
    }

    // MARK: - Rejeu

    func test_make_matchesTheSharedVectors() {
        let cases = Self.loadVectors()
        XCTAssertFalse(cases.isEmpty, "aucun vecteur chargé — voir test_vectors_fileHoldsExactlyTwentyThreeCases")

        for testCase in cases {
            let actual = Self.layout(for: testCase.input)

            guard let expected = testCase.expected else {
                XCTAssertNil(actual, "[\(testCase._label)] une pièce seule, aucune ou une largeur nulle n'est pas une grille")
                continue
            }
            guard let actual else {
                XCTFail("[\(testCase._label)] la loi rend nil, le vecteur attend une grille de \(expected.cells.count) cases")
                continue
            }

            XCTAssertEqual(actual.height, CGFloat(expected.height), accuracy: Self.tolerance, "[\(testCase._label)] hauteur")
            XCTAssertEqual(actual.cells.count, expected.cells.count, "[\(testCase._label)] nombre de cases")

            for (index, pair) in zip(actual.cells, expected.cells).enumerated() {
                let (cell, wanted) = pair
                XCTAssertEqual(cell.x, CGFloat(wanted.x), accuracy: Self.tolerance, "[\(testCase._label)] case \(index) x")
                XCTAssertEqual(cell.y, CGFloat(wanted.y), accuracy: Self.tolerance, "[\(testCase._label)] case \(index) y")
                XCTAssertEqual(cell.width, CGFloat(wanted.width), accuracy: Self.tolerance, "[\(testCase._label)] case \(index) largeur")
                XCTAssertEqual(cell.height, CGFloat(wanted.height), accuracy: Self.tolerance, "[\(testCase._label)] case \(index) hauteur")
            }
        }
    }
}
