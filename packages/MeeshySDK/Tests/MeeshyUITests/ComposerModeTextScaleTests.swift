import XCTest
@testable import MeeshyUI

/// Le geste de taille du texte s'offre au message et au commentaire (#24745),
/// jamais à ce qui se compose sur une scène ou en légende.
@MainActor
final class ComposerModeTextScaleTests: XCTestCase {

    func test_scalesText_messageAndComment_only() {
        XCTAssertTrue(ComposerMode.message.scalesText)
        XCTAssertTrue(ComposerMode.comment.scalesText)
        for mode in [ComposerMode.post, .status, .story, .caption] {
            XCTAssertFalse(mode.scalesText, "\(mode)")
        }
    }

    func test_comment_scalesText_withoutTheEffectsSheet() {
        XCTAssertFalse(ComposerMode.comment.showEffectsSheet)
    }
}
