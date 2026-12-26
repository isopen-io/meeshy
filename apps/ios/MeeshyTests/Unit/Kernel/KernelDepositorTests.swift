import CryptoKit
import Foundation
import XCTest
@testable import Meeshy
@testable import MeeshySDK

/// #25158 — la porte lit l'état du Kernel le moins possible, mais jamais un état périmé qui mènerait au code : un état en mémoire ne
/// sert que s'il laisse ajouter ; sinon il se relit une fois.
@MainActor
final class KernelDepositorTests: XCTestCase {
    private static let batch = KernelKeepBatch(items: [.photo("plage.jpg")], owner: KernelKeptVaultTests.account)
    private static let status = ["GET /me/kernel"]

    private func readyPhone() async throws -> KernelPhone {
        let phone = KernelPhone(KernelGatewayDouble())
        try await phone.openOnce()
        return phone
    }

    private func isDeposit(_ decision: KernelDepositGate.Decision) -> Bool {
        if case .deposit = decision { return true }
        return false
    }

    // MARK: - L'état en mémoire

    func test_aRecentStatus_servesTheNextAdd_untilThirtySeconds() async throws {
        let phone = try await readyPhone()
        let first = await phone.depositor.decide(Self.batch)
        XCTAssertTrue(isDeposit(first))
        XCTAssertEqual(phone.gateway.tape, Self.status)

        phone.around.now += 29
        let second = await phone.depositor.decide(Self.batch)
        XCTAssertTrue(isDeposit(second))
        XCTAssertEqual(phone.gateway.tape, Self.status)

        phone.around.now += 2
        _ = await phone.depositor.decide(Self.batch)
        XCTAssertEqual(phone.gateway.tape, Self.status + Self.status)
    }

    func test_aStateChangedElsewhere_isReadAgain() async throws {
        let phone = try await readyPhone()
        _ = await phone.depositor.decide(Self.batch)
        try phone.gateway.requireCode()
        phone.center.post(name: .kernelStateChanged, object: nil)

        let decision = await phone.depositor.decide(Self.batch)

        XCTAssertEqual(decision, .code(.codeRequired))
        XCTAssertEqual(phone.gateway.tape, Self.status + Self.status)
    }

    func test_aRecentStatusThatLeadsToTheCode_isReadAgainFirst() async throws {
        let phone = try await readyPhone()
        phone.gateway.turnOff()
        let off = await phone.depositor.decide(Self.batch)
        XCTAssertFalse(isDeposit(off))
        phone.gateway.turnOn()

        let on = await phone.depositor.decide(Self.batch)

        XCTAssertTrue(isDeposit(on), "la fonction rouverte sert aussitôt")
        XCTAssertEqual(phone.gateway.tape, Self.status + Self.status)
    }

    func test_anUnreadableStatus_fallsBackOnTheOneInMemory_howeverOld() async throws {
        let phone = try await readyPhone()
        _ = await phone.depositor.decide(Self.batch)
        phone.around.now += 3_600
        phone.gateway.cut("GET /me/kernel")

        let decision = await phone.depositor.decide(Self.batch)

        XCTAssertTrue(isDeposit(decision))
    }

    func test_anUnreadableStatus_withNoneInMemory_leadsToTheCode() async throws {
        let phone = try await readyPhone()
        phone.gateway.cut("GET /me/kernel")

        let decision = await phone.depositor.decide(Self.batch)

        XCTAssertEqual(decision, .code(.statusUnknown))
    }

    func test_aStatusReadUnderAnotherAccount_isNotServed() async throws {
        let phone = try await readyPhone()
        _ = await phone.depositor.decide(Self.batch)
        let pin = try XCTUnwrap(phone.pin)
        phone.around.account = "compte-b"
        try phone.pins.save(pin, for: "compte-b")
        phone.gateway.cut("GET /me/kernel")

        let decision = await phone.depositor.decide(Self.batch)

        XCTAssertEqual(decision, .code(.statusUnknown))
    }

    // MARK: - Ce qui se sait d'ici

    func test_aLocalReason_readsNoStatus() async throws {
        let ready = try await readyPhone()
        let startedWithTheCode = KernelIncoming.photo("plage.jpg")
        startedWithTheCode.origin.startsWithCode()
        let session = await ready.depositor.decide(KernelKeepBatch(items: [.photo("autre.jpg"), startedWithTheCode], owner: KernelKeptVaultTests.account))
        XCTAssertFalse(isDeposit(session), "ce que le code a commencé finit avec le code")

        let never = KernelPhone(KernelGatewayDouble())
        let neverOpened = await never.depositor.decide(Self.batch)
        XCTAssertEqual(neverOpened, .code(.neverOpenedHere))

        ready.pins.edit(KernelKeptVaultTests.account) { $0.harden() }
        let required = await ready.depositor.decide(Self.batch)
        XCTAssertEqual(required, .code(.codeRequired))

        XCTAssertEqual(ready.gateway.tape + never.gateway.tape, [])
    }

    /// Le trousseau refuse d'écrire : l'ancienne épingle ne sert plus, même avec un état récent, et rien de dû ne s'oublie.
    func test_aPinTheKeychainRefuses_leadsToTheCode_andKeepsWhatIsDue() async throws {
        let phone = try await readyPhone()
        let before = await phone.depositor.decide(Self.batch)
        XCTAssertTrue(isDeposit(before))
        phone.pins.edit(KernelKeptVaultTests.account) { $0.owesWithdrawal(of: "message-1") }

        phone.pins.keychain.refusesWrites = true
        phone.pins.edit(KernelKeptVaultTests.account) { $0.owesWithdrawal(of: "message-2") }
        let refused = await phone.depositor.decide(Self.batch)

        XCTAssertEqual(refused, .code(.codeRequired))
        XCTAssertEqual(phone.pin?.keys, [:])
        XCTAssertEqual(phone.pin?.dueWithdrawals, ["message-1", "message-2"])
        XCTAssertEqual(phone.gateway.tape, Self.status)
    }
}
