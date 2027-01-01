import CryptoKit
import Foundation
import os
import Testing
@testable import MeeshySDK
import MeeshyE2EE

/// L'ajout d'un élément, de sa première ligne à sa validation, et ce que devient chaque échec.
struct KernelDepositSenderTests {
    private let route = FakeDepositRoute()

    private func job(_ clientItemId: String = "c", parts: Int = 2) throws -> KernelDepositSender.Job {
        var pin = KernelDepositPin()
        pin.pin(KernelDepositStage.box.generateKeyPair().publicKey.base64URLEncodedKernel(), of: "IMAGE", in: try KernelDepositStage.vault())
        let dek = KernelCrypto.randomKey()
        let seal = try pin.seal(dek, clientItemId: clientItemId, folder: "IMAGE", box: KernelDepositStage.box)
        let size = (parts - 1) * KernelCrypto.segmentSize * KernelCrypto.segmentsPerPart + 5
        return KernelDepositSender.Job(KernelDepositRequest(clientItemId: clientItemId, seal: seal, encryptedManifest: "m", plainSize: size)) {
            Data([UInt8($0)])
        }
    }

    private func send(_ job: KernelDepositSender.Job, _ steps: KernelDepositSender.Steps = .init()) async throws -> KernelDepositSender.Outcome {
        try await KernelDepositSender(service: route, replayPause: { _ in }).send(job, steps)
    }

    @Test func oneItem_goesFromItsRowToItsValidation() async throws {
        #expect(try await send(job()) == .kept(id: "d0"))
        #expect(await route.callsWithPartsInOrder == [.start, .part(0), .part(1), .commit])
        #expect(await route.kept.first?.parts == [0: Data([0]), 1: Data([1])])
        let request = try #require(await route.requests.first)
        #expect(request.partCount == 2 && request.folder == "IMAGE" && request.epoch == 1)
        #expect(request.cipherSize == KernelCrypto.cipherSize(plainSize: KernelCrypto.segmentSize * KernelCrypto.segmentsPerPart + 5))
    }

    @Test func aLostAnswer_isRetriedWithTheSameSeal_withoutADouble() async throws {
        let job = try job()
        await route.fail(.commit, with: URLError(.networkConnectionLost), isDone: true)
        await #expect(throws: URLError.self) { try await send(job) }
        #expect(try await send(job) == .kept(id: "d0"))
        #expect(await route.rows.count == 1)
        #expect(await route.callsWithPartsInOrder == [.start, .part(0), .part(1), .commit, .start])
    }

    @Test func aLostToken_isAskedAgainOnce_andTheItemIsKeptOnce() async throws {
        await route.fail(.part(1), with: KernelServiceError.depositTokenInvalid)
        #expect(try await send(job()) == .kept(id: "d0"))
        #expect(await route.calls.filter { $0 == .start }.count == 2)
        #expect(await route.kept.count == 1)
    }

    /// La validation a réussi, sa réponse s'est perdue en route et le jeton est mort avec elle.
    @Test func aTokenInvalidAfterAKeptItem_readsAsKept() async throws {
        await route.fail(.commit, with: KernelServiceError.depositTokenInvalid, isDone: true)
        #expect(try await send(job()) == .kept(id: "d0"))
        #expect(await route.calls.last == .start)
    }

    @Test func aSecondLostToken_goesToTheCode() async throws {
        await route.fail(.part(0), with: KernelServiceError.depositTokenInvalid, times: 2)
        let error = await #expect(throws: KernelServiceError.self) { try await send(job()) }
        #expect(error.map { KernelDepositObstacle($0) } == .needsCode)
        #expect(await route.calls.filter { $0 == .start }.count == 2)
    }

    @Test func whatIsWithheldBeforeTheValidation_leavesNothing() async throws {
        #expect(try await send(job(), .init(mayCommit: { false })) == .withheld)
        #expect(await route.callsWithPartsInOrder == [.start, .part(0), .part(1), .abandon])
        #expect(await route.rows.isEmpty)
    }

    /// Chaque part reçue se dit une fois, avec les octets que la passerelle tient (#26933).
    @Test func everySentPart_isToldWithItsSealedBytes() async throws {
        let told = OSAllocatedUnfairLock(initialState: [Int: Data]())
        let steps = KernelDepositSender.Steps(uploaded: { _, part, sealed in told.withLock { $0[part] = sealed } })
        _ = try await send(job(parts: 5), steps)
        #expect(told.withLock { $0 } == (0..<5).reduce(into: [:]) { $0[$1] = Data([UInt8($1)]) })
        #expect(await route.kept.first?.parts.count == 5)
    }

    /// Un réseau qui coupe une part ne fait pas recommencer tout l'ajout (#26933).
    @Test func aCutPart_isSentAgain_withoutStartingOver() async throws {
        await route.fail(.part(1), with: URLError(.timedOut), times: 2)
        #expect(try await send(job()) == .kept(id: "d0"))
        let calls = await route.calls
        #expect(calls.filter { $0 == .start }.count == 1 && calls.filter { $0 == .part(0) }.count == 1)
        #expect(calls.filter { $0 == .part(1) }.count == 3)
        #expect(await route.kept.first?.parts.count == 2)
    }

    @Test func aPartCutEveryTime_givesUp() async throws {
        await route.fail(.part(1), with: URLError(.timedOut), times: 3)
        await #expect(throws: URLError.self) { try await send(job()) }
        #expect(await route.kept.isEmpty)
    }

    /// Le compte a changé pendant l'envoi : plus un octet ne part, sous aucun compte.
    @Test func whatIsNoLongerToSend_stopsWithoutAnotherCall() async throws {
        let left = OSAllocatedUnfairLock(initialState: 2)
        let steps = KernelDepositSender.Steps(goOn: {
            let mayGo = left.withLock { left -> Bool in
                left -= 1
                return left >= 0
            }
            if !mayGo { throw CancellationError() }
        })
        await #expect(throws: CancellationError.self) { try await send(job(), steps) }
        let calls = await route.calls
        #expect(calls.first == .start && calls.count <= 3 && !calls.contains(.commit))
    }

    @Test func aCancelledSend_abandonsWhatItStarted() async throws {
        let job = try job()
        let task = Task { try await send(job) }
        await route.whenStarting { task.cancel() }
        await #expect(throws: CancellationError.self) { try await task.value }
        #expect(await route.rows.isEmpty)
    }

    // MARK: - La suite d'un échec

    @Test func everyRefusal_hasAWayOut() {
        let refusals: [any Error] = [
            KernelServiceError.invalid(code: "X"), KernelServiceError.server(status: 409), KernelServiceError.server(status: 410),
            KernelServiceError.server(status: 429), KernelServiceError.server(status: 500), KernelServiceError.unavailable,
            KernelServiceError.depositTokenInvalid, KernelCrypto.Failure.malformed,
        ]
        for refusal in refusals { #expect(KernelDepositObstacle(refusal) == .needsCode, "\(refusal)") }
        #expect(KernelDepositObstacle(KernelServiceError.depositCodeRequired) == .codeRequired)
        #expect(KernelDepositObstacle(KernelServiceError.quotaExceeded) == .vaultFull)
        #expect(KernelDepositObstacle(KernelServiceError.accountSessionExpired) == .accountSessionExpired)
        #expect(KernelDepositObstacle(URLError(.timedOut)) == .unanswered)
        #expect(KernelDepositObstacle(CancellationError()) == .unanswered)
    }

    @Test func onlyWhatTheGatewayDidNotAnswer_leavesADoubt() {
        #expect(KernelDepositObstacle.leavesADoubt(URLError(.timedOut)))
        #expect(KernelDepositObstacle.leavesADoubt(KernelServiceError.server(status: 502)))
        #expect(!KernelDepositObstacle.leavesADoubt(KernelServiceError.server(status: 409)))
        #expect(!KernelDepositObstacle.leavesADoubt(KernelServiceError.quotaExceeded))
    }
}
