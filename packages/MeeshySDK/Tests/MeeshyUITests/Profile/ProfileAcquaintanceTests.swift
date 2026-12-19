import Testing
import Foundation
import MeeshySDK
@testable import MeeshyUI

/// « Faire connaissance » sur la fiche d'un inconnu (#19456, planche `Autre-Inconnu`) : la fiche ne pose rien sans le
/// verdict de l'app. Écrire se fait dans la zone d'écriture de l'app (#21940), testée côté app.
@MainActor
@Suite("Le verdict « écrire part en demande » passe par l'app")
struct ProfileAcquaintanceModelTests {

    @Test("l'app dit que écrire part en demande : la carte se pose")
    func resolve_requestVerdict_showsTheCard() async {
        let host = AcquaintanceHostDouble(verdict: true)
        let model = ProfileAcquaintanceModel()
        await model.resolve(userId: "rui", host: host)
        #expect(model.writesARequest)
    }

    @Test("sans app, sans verdict ou sans personne, la fiche reste celle d'avant")
    func resolve_withoutVerdict_changesNothing() async {
        let model = ProfileAcquaintanceModel()
        await model.resolve(userId: "rui", host: nil)
        await model.resolve(userId: "rui", host: AcquaintanceHostDouble(verdict: nil))
        await model.resolve(userId: nil, host: AcquaintanceHostDouble(verdict: true))
        #expect(!model.writesARequest)
    }

    @Test("le verdict se lit une fois par personne")
    func resolve_oncePerPerson() async {
        let host = AcquaintanceHostDouble(verdict: true)
        let model = ProfileAcquaintanceModel()
        await model.resolve(userId: "rui", host: host)
        await model.resolve(userId: "rui", host: host)
        #expect(host.verdictCalls == 1)
    }
}

@MainActor
final class AcquaintanceHostDouble: ProfileAcquaintanceProviding {
    nonisolated deinit {}

    let verdict: Bool?
    private(set) var verdictCalls = 0

    init(verdict: Bool?) {
        self.verdict = verdict
    }

    func writesARequest(to userId: String) async -> Bool? {
        verdictCalls += 1
        return verdict
    }
}
