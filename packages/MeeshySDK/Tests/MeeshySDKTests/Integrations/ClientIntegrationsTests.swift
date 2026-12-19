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
}
