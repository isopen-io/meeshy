import XCTest
import MeeshySDK
@testable import Meeshy

/// Où la tuile « Sondage » existe (#12640) : jamais en conversation chiffrée
/// de bout en bout — la question partirait en clair avant le refus de la
/// passerelle —, jamais pour un invité dont le lien restreint les pièces.
final class PollComposeDoorTests: XCTestCase {

    private func isOffered(
        allowance: GuestAttachmentAllowance = .unrestricted,
        endToEndRefusal: EndToEndSendRefusal? = nil
    ) -> Bool {
        PollComposeDoor.isOffered(allowance: allowance, endToEndRefusal: endToEndRefusal)
    }

    func test_isOffered_accountInPlaintextConversation_isTrue() {
        XCTAssertTrue(isOffered())
    }

    func test_isOffered_anyEndToEndRefusal_isFalse() {
        for refusal in EndToEndSendRefusal.allCases {
            XCTAssertFalse(isOffered(endToEndRefusal: refusal), "\(refusal) laisse la tuile ouverte")
        }
    }

    func test_isOffered_guestWithRestrictedLink_isFalse() {
        XCTAssertFalse(isOffered(allowance: GuestAttachmentAllowance(kinds: [.text, .audio])))
    }

    func test_isOffered_closedAllowance_isFalse() {
        XCTAssertFalse(isOffered(allowance: .closed))
    }

    /// L'allocation que l'hôte remet est déjà scellée par le bout en bout :
    /// elle ferme la porte à elle seule.
    func test_isOffered_allowanceSealedByEndToEnd_isFalse() {
        XCTAssertFalse(isOffered(allowance: GuestAttachmentAllowance.unrestricted.sealing(.contentUnsealable)))
    }

    func test_isOffered_guestWithUnrestrictedLink_isTrue() {
        XCTAssertTrue(isOffered(allowance: GuestAttachmentAllowance(kinds: nil)))
    }
}
