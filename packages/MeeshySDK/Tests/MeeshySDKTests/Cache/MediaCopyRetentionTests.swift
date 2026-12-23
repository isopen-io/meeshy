import XCTest
@testable import MeeshySDK

/// Une vue unique ou un éphémère a une fin : l'appareil n'en garde pas de copie
/// au-delà. Le flou cache sans finir : sa copie est ordinaire.
final class MediaCopyRetentionTests: XCTestCase {

    private func piece(viewOnce: Bool = false, flags: MessageEffectFlags? = nil) -> MeeshyMessageAttachment {
        MeeshyMessageAttachment(id: "p", mimeType: "video/mp4", isViewOnce: viewOnce, effectFlags: flags?.rawValue)
    }

    func test_keepsCopy_ordinaryOrBlurredSend_isTrue() {
        XCTAssertTrue(MediaCopyRetention.keepsCopy(sentUnder: MessageProtectionIntent()))
        XCTAssertTrue(MediaCopyRetention.keepsCopy(sentUnder: MessageProtectionIntent(isBlurred: true)))
    }

    func test_keepsCopy_vanishingSend_isFalse() {
        XCTAssertFalse(MediaCopyRetention.keepsCopy(sentUnder: MessageProtectionIntent(isViewOnce: true)))
        XCTAssertFalse(MediaCopyRetention.keepsCopy(sentUnder: MessageProtectionIntent(ephemeralAfterRead: true)))
        XCTAssertFalse(MediaCopyRetention.keepsCopy(sentUnder: MessageProtectionIntent(ephemeralDurationSeconds: 30)))
    }

    func test_keepsCopy_vanishingPieceOrMessage_isFalse() {
        XCTAssertTrue(MediaCopyRetention.keepsCopy(of: piece(), messageFlags: 0))
        XCTAssertTrue(MediaCopyRetention.keepsCopy(of: piece(flags: .blurred), messageFlags: MessageEffectFlags.blurred.rawValue))
        XCTAssertFalse(MediaCopyRetention.keepsCopy(of: piece(viewOnce: true), messageFlags: 0))
        XCTAssertFalse(MediaCopyRetention.keepsCopy(of: piece(flags: .viewOnce), messageFlags: 0))
        XCTAssertFalse(MediaCopyRetention.keepsCopy(of: piece(), messageFlags: MessageEffectFlags.ephemeral.rawValue))
        XCTAssertFalse(MediaCopyRetention.keepsCopy(of: piece(), messageFlags: MessageEffectFlags.ephemeralAfterRead.rawValue))
    }
}
