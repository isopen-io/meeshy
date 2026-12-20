import XCTest
import MeeshySDK
@testable import Meeshy

/// #25125 — les mots du bloc « Mode fantôme » de Confidentialité : l'interrupteur unique pose les six traces et la
/// position. Les traces passent quand même dans le Sang (#25217) : l'orientation le dit. La position est coupée
/// pour tous, Sang compris, tant que l'accord au palier n'est recueilli par aucun client (#20362, #25222).
@MainActor
final class GhostModeCopyTests: XCTestCase {

    private static let languages = ["fr", "en", "es", "it", "de", "pt-BR", "ar"]

    private func bundle(_ code: String) throws -> Bundle {
        let path = try XCTUnwrap(Bundle.main.path(forResource: code, ofType: "lproj"), "localisation « \(code) » absente")
        return try XCTUnwrap(Bundle(path: path))
    }

    // MARK: - Le libellé d'état

    func test_stateSummary_saysThePartialCount_inEachLanguage() throws {
        for code in Self.languages {
            let table = try bundle(code)
            let three = GhostModeCopy.stateSummary(.partial, retained: 3, bundle: table)
            let four = GhostModeCopy.stateSummary(.partial, retained: 4, bundle: table)
            XCTAssertNotEqual(three, four, "« \(code) » : le compte ne se lit pas dans la phrase")
            XCTAssertFalse(three.contains("%"), "« \(code) » : \(three)")
        }
    }

    func test_stateSummary_isDistinctPerState() throws {
        let french = try bundle("fr")
        let served = [TraceGhostState.on, .off, .partial].map { GhostModeCopy.stateSummary($0, retained: 2, bundle: french) }
        XCTAssertEqual(Set(served).count, 3)
    }

    // MARK: - Le Sang n'est pas concerné

    func test_positionRow_saysNobodySeesIt_bloodCircleIncluded_inEachLanguage() throws {
        for code in Self.languages {
            let table = try bundle(code)
            let blood = String(localized: "circles.level.blood", defaultValue: "Sang", bundle: table)
            XCTAssertTrue(
                GhostModeCopy.locationSummary(bundle: table).contains(blood),
                "« \(code) » : la rangée de la position ne nomme pas le \(blood)"
            )
        }
        let french = GhostModeCopy.locationSummary(bundle: try bundle("fr"))
        XCTAssertTrue(french.contains("personne") && french.contains("compris"), french)
        XCTAssertFalse(french.contains("encore"), "la rangée promet que le Sang voit encore la position : \(french)")
    }

    func test_stateOn_saysThePositionIsMasked_notOnlyTheTraces() throws {
        let french = try bundle("fr")
        XCTAssertTrue(GhostModeCopy.stateSummary(.on, retained: GhostModeSwitch.settingsCount, bundle: french).contains("position"))
    }

    func test_partialSummary_countsOutOfSevenSettings() throws {
        let french = try bundle("fr")
        XCTAssertTrue(GhostModeCopy.stateSummary(.partial, retained: 3, bundle: french).contains("\(GhostModeSwitch.settingsCount)"))
    }

    func test_orientation_namesTheBloodCircle_inEachLanguage() throws {
        for code in Self.languages {
            let table = try bundle(code)
            let blood = String(localized: "circles.level.blood", defaultValue: "Sang", bundle: table)
            XCTAssertFalse(blood.isEmpty, code)
            XCTAssertTrue(
                GhostModeCopy.orientation(bundle: table).contains(blood),
                "« \(code) » : l'orientation ne dit pas que les traces passent dans le \(blood)"
            )
        }
    }

    // MARK: - Les rangées, sept langues

    func test_everyTrace_hasADistinctTitle() throws {
        let french = try bundle("fr")
        XCTAssertEqual(Set(TraceKind.allCases.map { GhostModeCopy.title(for: $0, bundle: french) }).count, TraceKind.allCases.count)
    }

    func test_newWords_areServedInEachLanguage_notInFrench() throws {
        let french = try bundle("fr")
        let compose: [(Bundle) -> String] = [
            { GhostModeCopy.orientation(bundle: $0) },
            { GhostModeCopy.stateSummary(.on, retained: 7, bundle: $0) },
            { GhostModeCopy.stateSummary(.off, retained: 0, bundle: $0) },
            { GhostModeCopy.stateSummary(.partial, retained: 3, bundle: $0) },
            { GhostModeCopy.locationTitle(bundle: $0) },
            { GhostModeCopy.locationSummary(bundle: $0) },
        ] + TraceKind.allCases.map { kind in { GhostModeCopy.title(for: kind, bundle: $0) } }
          + TraceKind.allCases.map { kind in { GhostModeCopy.summary(for: kind, bundle: $0) ?? "" } }
        for code in Self.languages where code != "fr" {
            let table = try bundle(code)
            for label in compose where !label(french).isEmpty {
                XCTAssertFalse(label(table).isEmpty)
                XCTAssertNotEqual(label(table), label(french), "« \(code) » sert le français : \(label(french))")
            }
        }
    }

    func test_title_isServedInEachLanguage() throws {
        for code in Self.languages {
            XCTAssertFalse(GhostModeCopy.title(bundle: try bundle(code)).isEmpty, code)
        }
    }
}
