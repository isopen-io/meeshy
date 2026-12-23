import Foundation
import Testing
@testable import MeeshySDK

/// L'époque d'une création (#26093) : rendue au début, renvoyée telle quelle à la fin, jamais en `null`.
struct KernelSetupEpochTests {
    private func sent(_ epoch: Int?) throws -> [String: Any] {
        let body = KernelService.SetupFinishBody(registrationRecord: "r", wrappedMasterKey: "m", categories: [], origin: nil, epoch: epoch)
        return try #require(JSONSerialization.jsonObject(with: MeeshyCoders.encoder(.api).encode(body)) as? [String: Any])
    }

    @Test("l'époque rendue repart telle quelle")
    func roundTrip() throws {
        let started = try KernelService().decode(KernelSetupStarted.self, Data(#"{"success":true,"data":{"registrationResponse":"r","epoch":4}}"#.utf8))
        #expect(started == KernelSetupStarted(registrationResponse: "r", epoch: 4))
        #expect(try sent(started.epoch)["epoch"] as? Int == 4)
        #expect(try sent(0)["epoch"] as? Int == 0)
    }

    @Test("une passerelle qui ne la dit pas ne reçoit rien, pas même null")
    func absent() throws {
        let started = try KernelService().decode(KernelSetupStarted.self, Data(#"{"success":true,"data":{"registrationResponse":"r"}}"#.utf8))
        #expect(started.epoch == nil)
        #expect(try sent(nil).keys.contains("epoch") == false)
    }
}
