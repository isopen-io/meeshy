import Foundation
import Testing
@testable import MeeshySDK

@Suite("Les clés des services tiers servies par /integrations (#22989)")
struct ClientIntegrationsTests {

    private func decode(_ json: String) throws -> ClientIntegrations {
        try JSONDecoder().decode(ClientIntegrations.self, from: Data(json.utf8))
    }

    @Test("une clé KLIPY servie se lit")
    func servedKeyIsRead() throws {
        let integrations = try decode(#"{"klipy":{"key":"abcdefghijklmnop_0123"}}"#)
        #expect(integrations.klipy?.key == "abcdefghijklmnop_0123")
    }

    @Test("klipy à null : la fonction est absente")
    func nullKlipyMeansAbsent() throws {
        #expect(try decode(#"{"klipy":null}"#).klipy == nil)
    }

    @Test("un service inconnu ou absent ne casse pas la lecture")
    func unknownServicesAreIgnored() throws {
        #expect(try decode(#"{"autre":{"key":"zzzzzzzzzzzzzzzzzzzz"}}"#).klipy == nil)
    }

    @Test("une clé hors grammaire ne s'écrit pas dans une adresse : absente")
    func malformedKeyIsDropped() throws {
        #expect(try decode(#"{"klipy":{"key":"court"}}"#).klipy == nil)
        #expect(try decode(#"{"klipy":{"key":"abcdefghijklmnop/../x"}}"#).klipy == nil)
    }

    private actor Gateway {
        var calls = 0
        var failing: Bool
        init(failing: Bool) { self.failing = failing }
        func serve() throws -> ClientIntegrations {
            calls += 1
            if failing { throw URLError(.notConnectedToInternet) }
            return ClientIntegrations(klipy: .init(key: "abcdefghijklmnop_0123"))
        }
        func heal() { failing = false }
    }

    @Test("lue une fois par lancement, gardée en mémoire seulement")
    func readOncePerLaunch() async {
        let gateway = Gateway(failing: false)
        let service = ClientIntegrationsService { try await gateway.serve() }
        _ = await service.integrations()
        let second = await service.integrations()
        #expect(second.klipy?.key == "abcdefghijklmnop_0123")
        #expect(await gateway.calls == 1)
    }

    @Test("un échec rend la fonction absente et ne se mémorise pas")
    func failureIsAbsentAndRetried() async {
        let gateway = Gateway(failing: true)
        let service = ClientIntegrationsService { try await gateway.serve() }
        #expect(await service.integrations().klipy == nil)
        await gateway.heal()
        #expect(await service.integrations().klipy != nil)
        #expect(await gateway.calls == 2)
    }

    @Test("oublier (changement de compte) relit la passerelle")
    func forgetReloads() async {
        let gateway = Gateway(failing: false)
        let service = ClientIntegrationsService { try await gateway.serve() }
        _ = await service.integrations()
        await service.forget()
        _ = await service.integrations()
        #expect(await gateway.calls == 2)
    }

    /// Une passerelle dont la première réponse attend qu'on la libère.
    private actor SlowGateway {
        private(set) var calls = 0
        private var held: CheckedContinuation<Void, Never>?
        private var arrival: CheckedContinuation<Void, Never>?

        func serve() async -> ClientIntegrations {
            calls += 1
            guard calls == 1 else { return ClientIntegrations(klipy: .init(key: "bbbbbbbbbbbbbbbb_new")) }
            await withCheckedContinuation { continuation in
                held = continuation
                arrival?.resume()
                arrival = nil
            }
            return ClientIntegrations(klipy: .init(key: "aaaaaaaaaaaaaaaa_old"))
        }

        func firstCallArrived() async {
            guard held == nil else { return }
            await withCheckedContinuation { arrival = $0 }
        }

        func release() {
            held?.resume()
            held = nil
        }
    }

    @Test("une réponse partie avant l'oubli ne se mémorise pas après lui (#23139)")
    func answerInFlightDuringForgetIsNotKept() async {
        let gateway = SlowGateway()
        let service = ClientIntegrationsService { await gateway.serve() }
        let early = Task { await service.integrations() }
        await gateway.firstCallArrived()
        await service.forget()
        await gateway.release()
        _ = await early.value
        #expect(await service.integrations().klipy?.key == "bbbbbbbbbbbbbbbb_new")
        #expect(await gateway.calls == 2)
    }
}

/// La sortie d'un compte oublie ce que `/integrations` avait servi (#23139).
@MainActor
@Suite(.serialized)
struct ClientIntegrationsAccountExitTests {
    private actor Recorder: ClientIntegrationsProviding {
        private(set) var forgets = 0
        func integrations() async -> ClientIntegrations { .none }
        func forget() async { forgets += 1 }
    }

    @Test("quitter le compte oublie les clés servies")
    func leavingTheAccountForgets() async {
        let recorder = Recorder()
        let original = AuthManager.shared.clientIntegrations
        AuthManager.shared.clientIntegrations = recorder
        await AuthManager.shared.logout()
        AuthManager.shared.clientIntegrations = original
        #expect(await recorder.forgets >= 1)
    }
}
