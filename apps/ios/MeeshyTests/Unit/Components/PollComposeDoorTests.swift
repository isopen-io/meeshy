import XCTest
import MeeshySDK
@testable import Meeshy

/// Où l'onglet « Sondage » existe (#12640) : jamais en conversation chiffrée
/// de bout en bout — la question partirait en clair avant le refus de la
/// passerelle —, jamais pour un invité (planche `panneau-d-ajout-vue-finale`,
/// loi 3, #22444), que son lien restreigne ou non les pièces.
final class PollComposeDoorTests: XCTestCase {

    private func isOffered(
        allowance: GuestAttachmentAllowance = .unrestricted,
        endToEndRefusal: EndToEndSendRefusal? = nil,
        isGuest: Bool = false
    ) -> Bool {
        PollComposeDoor.isOffered(allowance: allowance, endToEndRefusal: endToEndRefusal, isGuest: isGuest)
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
        XCTAssertFalse(isOffered(allowance: GuestAttachmentAllowance(kinds: [.text, .audio]), isGuest: true))
    }

    func test_isOffered_closedAllowance_isFalse() {
        XCTAssertFalse(isOffered(allowance: .closed))
    }

    /// L'allocation que l'hôte remet est déjà scellée par le bout en bout :
    /// elle ferme la porte à elle seule.
    func test_isOffered_allowanceSealedByEndToEnd_isFalse() {
        XCTAssertFalse(isOffered(allowance: GuestAttachmentAllowance.unrestricted.sealing(.contentUnsealable)))
    }

    /// Planche `panneau-d-ajout-vue-finale`, loi 3 : « pour un invité, pas de
    /// Sondage » — un lien sans restriction n'en fait pas un compte.
    func test_isOffered_guestWithUnrestrictedLink_isFalse() {
        XCTAssertFalse(isOffered(allowance: GuestAttachmentAllowance(kinds: nil), isGuest: true))
    }
}
