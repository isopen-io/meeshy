import XCTest
import Foundation
@testable import MeeshyUI

/// La section des scènes de Mee et de Meo s'appelle « Moments » (#24042) — le mot des packs « Moments de Mee »
/// et « Moments de Meo » (#24015), jamais celui de la sorte instant (#23999), qui garde le sien.
/// Le catalogue du SDK est aussi la source des chaînes Android (`xcstrings_to_android.py`).
final class StickerMomentsSectionCopyTests: XCTestCase {

    private static let moments = [
        "fr": "Moments", "en": "Moments", "es": "Momentos", "pt-BR": "Momentos",
        "it": "Momenti", "de": "Momente", "ar": "لحظات",
    ]

    private func value(_ key: String, in code: String) throws -> String {
        let path = try XCTUnwrap(Bundle.module.path(forResource: code, ofType: "lproj"), code)
        let bundle = try XCTUnwrap(Bundle(path: path))
        return bundle.localizedString(forKey: key, value: "∅", table: nil)
    }

    func test_scenesSectionTitle_saysMoments_inTheSevenLanguages() throws {
        for (code, word) in Self.moments {
            XCTAssertEqual(try value("sticker.sheet.instants.title", in: code), word, code)
        }
    }

    func test_timeOfDayRubric_neverRepeatsTheSectionTitle() throws {
        for (code, word) in Self.moments {
            let rubric = try value("sticker.sheet.instants.moment", in: code)
            XCTAssertNotEqual(rubric, "∅", code)
            XCTAssertNotEqual(rubric, word, code)
        }
    }

    func test_instantKind_keepsItsWord() throws {
        XCTAssertEqual(try value("sticker.flat.chip.instant", in: "fr"), "Instant")
        XCTAssertEqual(try value("sticker.flat.chip.instant", in: "en"), "Instant")
    }
}
