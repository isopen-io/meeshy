import CryptoKit
import Foundation
import os
import Testing
@testable import MeeshySDK
import MeeshyE2EE

/// Un message gardé SANS ouvrir le Kernel, et ce que son portillon peut encore empêcher.
struct KernelKeptDepositorTests {
    private let route = FakeDepositRoute()
    private let pair = KernelDepositStage.box.generateKeyPair()
    private let owed = OSAllocatedUnfairLock<[String]>(initialState: [])

    private func depositor(account: String = "me") throws -> KernelKeptDepositor {
        var pin = KernelDepositPin()
        pin.pin(pair.publicKey.base64URLEncodedKernel(), of: "KEPT", in: try KernelDepositStage.vault())
        return KernelKeptDepositor(account: account, pin: pin, sender: KernelDepositSender(service: route), box: KernelDepositStage.box)
    }

    private func keep(_ draft: KernelKeptDraft, refusing: [KernelKeptRefusal?] = [nil]) async throws -> KernelKeptOutcome {
        let answers = OSAllocatedUnfairLock(initialState: refusing)
        return try await depositor().keep(draft, recheck: { answers.withLock { $0.count > 1 ? $0.removeFirst() : $0[0] } },
                                          owes: { [owed] id in owed.withLock { $0.append(id) } })
    }

    @Test func aMessage_isKept_andOnlyItsDepositKeyReadsIt() async throws {
        let message = KeptSample.message("Rendez-vous à 8 h")
        let draft = try KeptSample.draft(message)
        #expect(try await keep(draft) == .kept(id: "d0"))
        let row = try #require(await route.kept.first)
        #expect(row.request.folder == "KEPT")
        let aad = try KernelCrypto.depositSealAAD(KernelDepositStage.vault(), folder: "KEPT", clientItemId: draft.clientItemId, keyId: row.request.keyId)
        let dek = try KernelDepositStage.box.open(KernelCrypto.decode(row.request.depositSeal), with: pair.privateKey, aad: aad)
        guard case .message(let read, _) = KernelKept.read(try KernelCrypto.openManifestJSON(row.request.encryptedManifest, dek: dek),
                                                           partCount: row.request.partCount) else { throw KernelCrypto.Failure.malformed }
        #expect(read == message)
        #expect(draft.body == nil)
        #expect(try await keep(draft) == .kept(id: "d0"))
        #expect(await route.calls.filter { $0 == .start }.count == 1)
    }

    @Test func aMessageDeletedMeanwhile_isNotValidated() async throws {
        #expect(try await keep(KeptSample.draft(), refusing: [.gone]) == .refused(.gone))
        #expect(await route.rows.isEmpty)
        #expect(await !route.calls.contains(.commit))
        #expect(owed.withLock { $0 }.isEmpty)
    }

    /// La validation est faite, sa réponse perdue, et le message disparaît : seul le code peut encore le retirer.
    @Test func aMessageDeletedAfterAnUnreadValidation_owesItsWithdrawal() async throws {
        await route.fail(.commit, with: URLError(.networkConnectionLost), isDone: true)
        #expect(try await keep(KeptSample.draft(), refusing: [nil, .gone]) == .refused(.gone))
        #expect(owed.withLock { $0 } == ["d0"])
    }

    @Test func aRetryThatFindsItAlreadyKept_checksTheMessageAgain() async throws {
        let draft = try KeptSample.draft()
        await route.fail(.commit, with: URLError(.networkConnectionLost), isDone: true)
        await #expect(throws: URLError.self) { try await keep(draft) }
        #expect(draft.mayBeKept)
        #expect(try await keep(draft, refusing: [.gone]) == .refused(.gone))
        #expect(owed.withLock { $0 } == ["d0"])
    }

    /// Un refus écrit par la passerelle ne laisse aucun doute : le brouillon peut repartir avec le code.
    @Test func aRefusal_leavesTheDraftReadyForTheCode() async throws {
        let draft = try KeptSample.draft()
        await route.fail(.commit, with: KernelServiceError.server(status: 410))
        await #expect(throws: KernelServiceError.server(status: 410)) { try await keep(draft) }
        #expect(!draft.mayBeKept)
        #expect(draft.body != nil)
    }

    @Test func aNewRefusal_doesNotEraseAnOlderDoubt() async throws {
        let draft = try KeptSample.draft()
        await route.fail(.commit, with: URLError(.networkConnectionLost), isDone: true)
        await #expect(throws: URLError.self) { try await keep(draft) }
        await route.fail(.start, with: KernelServiceError.server(status: 429))
        await #expect(throws: KernelServiceError.self) { try await keep(draft) }
        #expect(draft.mayBeKept)
    }

    @Test func anotherAccount_keepsNothing() async throws {
        let outcome = try await depositor(account: "someone").keep(KeptSample.draft(), recheck: { nil }, owes: { _ in })
        #expect(outcome == .refused(.gone))
        #expect(await route.calls.isEmpty)
    }

    @Test func aDraftThrownAwayMeanwhile_isNotValidated() async throws {
        let draft = try KeptSample.draft()
        await route.whenStarting { draft.discard() }
        await #expect(throws: CancellationError.self) { try await keep(draft) }
        #expect(await route.calls == [.start, .abandon])
    }

    @Test func aDraftStartedWithTheCode_isNeverDeposited() async throws {
        let draft = try KeptSample.draft()
        draft.origin.startsWithCode()
        await #expect(throws: KernelDepositOrigin.StartedWithCode.self) { try await keep(draft) }
        #expect(await route.calls.isEmpty)
    }

    @Test func aDueWithdrawal_isRemembered_withoutTheKeys_andOnlyOnce() throws {
        var pin = KernelDepositPin()
        pin.owesWithdrawal(of: "a")
        pin.owesWithdrawal(of: "a")
        pin.owesWithdrawal(of: "b")
        pin.forgetKeys()
        let read = try JSONDecoder().decode(KernelDepositPin.self, from: JSONEncoder().encode(pin))
        #expect(read.dueWithdrawals == ["a", "b"])
        pin.withdrew(["a"])
        #expect(pin.dueWithdrawals == ["b"])
        #expect(try JSONDecoder().decode(KernelDepositPin.self, from: Data(#"{"keys":{}}"#.utf8)).dueWithdrawals.isEmpty)
    }
}
