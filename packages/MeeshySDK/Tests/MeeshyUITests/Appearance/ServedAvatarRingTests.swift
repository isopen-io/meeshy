import XCTest
import MeeshySDK
@testable import MeeshyUI

/// #24678 — un avatar recyclé garde son état : le contour résolu pour Awa ne se pose que tant que
/// l'avatar porte encore le décor d'Awa, jamais sur Bob ni sur « Moi ».
final class ServedAvatarRingTests: XCTestCase {

    private func decor(item: String, contract: String) -> ServedProfileDecorItem {
        ServedProfileDecorItem(pack: "contours-vendus", item: item, origin: .official, contract: contract)
    }

    private func slot(for item: ServedProfileDecorItem) throws -> ServedAvatarRing {
        let design = try XCTUnwrap(AvatarRingCatalog.shared.ring(pack: "contours-essentiels", item: "filet"))
        return ServedAvatarRing(item: item, design: design)
    }

    func test_design_sameDecor_returnsResolvedRing() throws {
        let awa = decor(item: "aurore", contract: "aaaa.json")
        XCTAssertNotNil(try slot(for: awa).design(for: awa))
    }

    func test_design_avatarNowWithoutDecor_returnsNil() throws {
        let awa = decor(item: "aurore", contract: "aaaa.json")
        XCTAssertNil(try slot(for: awa).design(for: nil), "« Moi » ne porte aucun contour : celui d'Awa ne s'y pose pas")
    }

    func test_design_avatarNowWithAnotherDecor_returnsNil() throws {
        let awa = decor(item: "aurore", contract: "aaaa.json")
        let bob = decor(item: "braise", contract: "bbbb.json")
        XCTAssertNil(try slot(for: awa).design(for: bob))
    }
}
