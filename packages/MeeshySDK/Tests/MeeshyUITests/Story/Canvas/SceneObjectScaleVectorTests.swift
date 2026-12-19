import XCTest
@testable import MeeshyUI

/// **La loi de taille d'un objet posé rejoue le fichier de vecteurs COMMUN
/// (#23045)** — `packages/shared/fixtures/scene-object-scale/scene-object-scale.vectors.json`,
/// écrit par la loi TypeScript et rejoué tel quel par le web et Android. Les
/// valeurs illisibles y sont écrites `"NaN"`, `"Infinity"` et `"-Infinity"` :
/// le décodeur les lit comme JavaScript, sans quoi les cas dégénérés, les seuls
/// où trois implémentations divergent en pratique, ne seraient pas rejoués.
final class SceneObjectScaleVectorTests: XCTestCase {

    private struct Case<Input: Decodable>: Decodable {
        let label: String
        let input: Input
        let expected: Double

        enum CodingKeys: String, CodingKey {
            case label = "_label"
            case input, expected
        }
    }

    private struct FloorInput: Decodable { let unitSide: Double }
    private struct SettledInput: Decodable { let base: Double; let gestureScale: Double; let unitSide: Double }
    private struct EnteredInput: Decodable { let requested: Double; let current: Double; let unitSide: Double }
    private struct BackgroundInput: Decodable { let base: Double; let gestureScale: Double }
    private struct SanitizedInput: Decodable { let scale: Double }

    private struct Bounds: Decodable { let lowerBound: Double; let upperBound: Double }
    private struct Constants: Decodable { let minimumRenderedSide: Double; let backgroundRange: Bounds }

    private struct File: Decodable {
        let constants: Constants
        let floor: [Case<FloorInput>]
        let settled: [Case<SettledInput>]
        let entered: [Case<EnteredInput>]
        let settledBackground: [Case<BackgroundInput>]
        let sanitized: [Case<SanitizedInput>]
    }

    private static let fileURL: URL = {
        var url = URL(fileURLWithPath: #filePath)
        for _ in 0..<7 { url.deleteLastPathComponent() }
        return url.appendingPathComponent("packages/shared/fixtures/scene-object-scale/scene-object-scale.vectors.json")
    }()

    private func file() throws -> File {
        let decoder = JSONDecoder()
        decoder.nonConformingFloatDecodingStrategy = .convertFromString(
            positiveInfinity: "Infinity",
            negativeInfinity: "-Infinity",
            nan: "NaN"
        )
        return try decoder.decode(File.self, from: Data(contentsOf: Self.fileURL))
    }

    private func replay<Input>(
        _ cases: [Case<Input>],
        through law: (Input) -> Double,
        file: StaticString = #filePath,
        line: UInt = #line
    ) {
        for vector in cases {
            let tolerance = 1e-12 * max(1, abs(vector.expected))
            XCTAssertEqual(law(vector.input), vector.expected, accuracy: tolerance, vector.label, file: file, line: line)
        }
    }

    func test_leFichierPartage_estLu_etCouvreLesValeursIllisibles() throws {
        let vectors = try file()
        XCTAssertGreaterThanOrEqual(vectors.floor.count, 5)
        XCTAssertGreaterThanOrEqual(vectors.settled.count, 21)
        XCTAssertGreaterThanOrEqual(vectors.entered.count, 14)
        XCTAssertGreaterThanOrEqual(vectors.settledBackground.count, 8)
        XCTAssertGreaterThanOrEqual(vectors.sanitized.count, 9)
        XCTAssertTrue(vectors.settled.contains { $0.input.gestureScale.isNaN }, "un geste NaN est rejoué")
        XCTAssertTrue(vectors.settled.contains { $0.input.base.isNaN }, "une échelle de départ NaN est rejouée")
        XCTAssertTrue(vectors.entered.contains { $0.input.requested == -.infinity }, "une saisie −∞ est rejouée")
        XCTAssertTrue(vectors.sanitized.contains { $0.input.scale == .infinity }, "une échelle écrite +∞ est rejouée")
    }

    func test_lesConstantes_sontCellesDuFichier() throws {
        let constants = try file().constants
        XCTAssertEqual(SceneObjectScalePolicy.minimumRenderedSide, constants.minimumRenderedSide)
        XCTAssertEqual(SceneObjectScalePolicy.backgroundRange.lowerBound, constants.backgroundRange.lowerBound)
        XCTAssertEqual(SceneObjectScalePolicy.backgroundRange.upperBound, constants.backgroundRange.upperBound)
    }

    func test_lePlancher_rejoueLesVecteurs() throws {
        replay(try file().floor) { SceneObjectScalePolicy.floor(unitSide: $0.unitSide) }
    }

    func test_leGeste_rejoueLesVecteurs() throws {
        replay(try file().settled) {
            SceneObjectScalePolicy.settled(base: $0.base, gestureScale: $0.gestureScale, unitSide: $0.unitSide)
        }
    }

    func test_laSaisie_rejoueLesVecteurs() throws {
        replay(try file().entered) {
            SceneObjectScalePolicy.entered($0.requested, current: $0.current, unitSide: $0.unitSide)
        }
    }

    func test_leCadrageDuFond_rejoueLesVecteurs() throws {
        replay(try file().settledBackground) {
            SceneObjectScalePolicy.settledBackground(base: $0.base, gestureScale: $0.gestureScale)
        }
    }

    func test_laLectureDUneEchelleEcrite_rejoueLesVecteurs() throws {
        replay(try file().sanitized) { SceneObjectScalePolicy.sanitized($0.scale) }
    }
}
