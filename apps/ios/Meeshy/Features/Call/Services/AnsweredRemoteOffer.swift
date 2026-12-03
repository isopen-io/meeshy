import Foundation
import AVFoundation
import os
import MeeshySDK

/// Une offre distante et la réponse qu'on lui a donnée. Une offre identique à
/// l'octet près est un REJEU (la passerelle à la jonction, l'appelant dont
/// l'accusé tarde) : une nouvelle négociation porte toujours une nouvelle
/// version de session (`o=`), donc un autre texte.
struct AnsweredRemoteOffer {
    private let offerSDP: String?
    private let answer: SessionDescription?

    init(offerSDP: String? = nil, answer: SessionDescription? = nil) {
        self.offerSDP = offerSDP
        self.answer = answer
    }

    func answer(replaying offer: SessionDescription) -> SessionDescription? {
        guard let offerSDP, offer.sdp == offerSDP else { return nil }
        return answer
    }
}
