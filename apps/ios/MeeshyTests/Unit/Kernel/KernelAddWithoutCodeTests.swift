import UIKit
import XCTest
@testable import Meeshy
@testable import MeeshySDK

/// #25158 — ajouter au Kernel SANS code, de bout en bout sur une passerelle en mémoire : l'ajout part, et se relit avec le code.
/// Aucun refus n'est sans sortie : ce que l'ajout sans code ne sait pas finir se garde avec le code, et se relit égal.
@MainActor
final class KernelAddWithoutCodeTests: XCTestCase {
    private static let start = "POST /me/kernel/deposits"
    private static let part = "PUT /me/kernel/deposits/:id/parts/:n"
    private static let commit = "POST /me/kernel/deposits/:id/commit"

    /// L'auteur d'un rendu, qui change d'avis pendant le témoin.
    @MainActor
    private final class Author {
        nonisolated deinit {}
        var answer: KernelKeepPermit
        init(_ answer: KernelKeepPermit) { self.answer = answer }
    }

    private func readyPhone(_ gateway: KernelGatewayDouble = KernelGatewayDouble()) async throws -> KernelPhone {
        let phone = KernelPhone(gateway)
        try await phone.openOnce()
        return phone
    }

    /// Le pavé s'est ouvert sur `items` ; le code les garde, sans toucher à un ajout sans code ; un autre téléphone les relit.
    private func assertTheCodeKeeps(_ items: [KernelIncoming], on phone: KernelPhone, _ what: String, file: StaticString = #filePath,
                                    line: UInt = #line) async throws {
        XCTAssertEqual(phone.asked.last?.items.map(\.clientItemId), items.map(\.clientItemId), what, file: file, line: line)
        let gateway = phone.gateway
        gateway.forgetTape()
        try await phone.answerWithTheCode(file: file, line: line)
        XCTAssertEqual(gateway.depositCalls, [], what, file: file, line: line)
        for item in items {
            XCTAssertEqual(gateway.items.filter { $0.clientItemId == item.clientItemId }.map(\.state), ["COMMITTED"], what, file: file, line: line)
        }
        let read = try await KernelPhone(gateway).contents()
        for item in items { XCTAssertEqual(read[item.name], item.data, what, file: file, line: line) }
    }

    // MARK: - Le chemin nominal

    func test_add_onceTheKernelWasOpenedHere_sendsWithoutTheCode_andReadsBackWithIt() async throws {
        let phone = try await readyPhone()
        let photo = KernelIncoming.photo("plage.jpg", size: KernelCrypto.segmentSize * KernelCrypto.segmentsPerPart)

        await phone.add([photo])

        XCTAssertEqual(phone.asked.count, 0)
        XCTAssertEqual(phone.gateway.tape, ["GET /me/kernel", "POST /me/kernel/deposits", "PUT /me/kernel/deposits/i1/parts/0",
                                            "PUT /me/kernel/deposits/i1/parts/1", "POST /me/kernel/deposits/i1/commit"])
        XCTAssertEqual(phone.said.kept.count, 1)
        XCTAssertEqual(phone.gateway.items.map(\.state), ["DEPOSITED"])
        let read = try await KernelPhone(phone.gateway).contents()
        XCTAssertEqual(read, ["plage.jpg": photo.data])
    }

    func test_addSeveral_saysOnceThatAllAreKept() async throws {
        let phone = try await readyPhone()

        await phone.add([.photo("un.jpg"), .photo("film.mp4", in: .video), .photo("son.m4a", in: .audio)])

        XCTAssertEqual(phone.said.kept.map(\.message), [KernelKeepCopy.keptToast(count: 3).message])
        XCTAssertEqual(phone.gateway.items.map(\.folder), ["IMAGE", "VIDEO", "AUDIO"])
        XCTAssertEqual(Set(phone.gateway.items.map(\.state)), ["DEPOSITED"])
    }

    func test_addRightAfterCreating_beforeAnyStatusIsRead_isReadableOnASecondPhone() async throws {
        let gateway = KernelGatewayDouble(isCreated: false)
        let phone = KernelPhone(gateway)
        let model = phone.model()
        await model.refresh()
        gateway.cut("GET /me/kernel")
        let created = await model.create(code: KernelGatewayDouble.code)
        XCTAssertEqual(created, .created)
        await model.deposits.settle()
        await model.leave().value

        let photo = KernelIncoming.photo("neuf.jpg")
        await phone.add([photo])

        XCTAssertEqual(phone.asked.count, 0)
        let read = try await KernelPhone(gateway).contents()
        XCTAssertEqual(read, ["neuf.jpg": photo.data])
    }

    func test_anotherKernelAtTheSameAddress_asksForTheCodeOnce_thenSealsForTheNewOne() async throws {
        let phone = try await readyPhone()
        phone.gateway.recreate()
        let first = KernelIncoming.photo("un.jpg"), second = KernelIncoming.photo("deux.jpg")

        await phone.add([first])
        XCTAssertEqual(phone.pin?.keys, [:], "les clés de l'ancien Kernel s'effacent")
        try await assertTheCodeKeeps([first], on: phone, "recréé")

        phone.gateway.forgetTape()
        await phone.add([second])
        XCTAssertEqual(phone.asked.count, 1, "le code n'est demandé qu'une fois")
        XCTAssertEqual(phone.gateway.items.map(\.state), ["COMMITTED", "DEPOSITED"])
        let read = try await KernelPhone(phone.gateway).contents()
        XCTAssertEqual(read, ["un.jpg": first.data, "deux.jpg": second.data])
    }

    // MARK: - Ce que le code a commencé finit avec le code

    func test_theFirstAdd_cutThenRetried_goesBackThroughTheCode_evenWithAKeyPinnedSince() async throws {
        let phone = KernelPhone(KernelGatewayDouble())
        let photo = KernelIncoming.photo("plage.jpg")
        await phone.add([photo])
        XCTAssertEqual(phone.asked.count, 1, "ce téléphone n'a jamais ouvert le Kernel")
        phone.gateway.cut("PUT /me/kernel/items/:id/parts/:n")
        try await phone.answerWithTheCode()
        XCTAssertNotNil(phone.pin?.keys["IMAGE"])

        try await phone.retry()

        XCTAssertEqual(phone.asked.count, 2)
        XCTAssertEqual(phone.gateway.depositCalls, [])
        try await assertTheCodeKeeps([photo], on: phone, "reprise")
    }

    // MARK: - Un ajout coupé

    func test_aCutAdd_isRetriedWithTheSameSeal() async throws {
        let phone = try await readyPhone()
        let photo = KernelIncoming.photo("plage.jpg")
        phone.gateway.cut(Self.part)
        await phone.add([photo])
        XCTAssertEqual(phone.asked.count, 0, "une panne de réseau n'est pas un refus")
        XCTAssertEqual(phone.said.stops.count, 1)
        let seal = phone.gateway.items.first?.depositSeal

        try await phone.retry()

        XCTAssertEqual(phone.gateway.items.map(\.depositSeal), [seal])
        XCTAssertEqual(phone.gateway.items.map(\.state), ["DEPOSITED"])
        let read = try await KernelPhone(phone.gateway).contents()
        XCTAssertEqual(read, ["plage.jpg": photo.data])
    }

    func test_aCutAdd_thatCanNoLongerGoWithoutTheCode_isFinishedByTheCode() async throws {
        let obstacles: [(String, @MainActor (KernelPhone) throws -> Void)] = [
            ("réglage activé", { try $0.gateway.requireCode() }),
            ("clé d'un autre moment", { $0.gateway.refuse(Self.start, 409, "KERNEL_DEPOSIT_KEY_MISMATCH") }),
            ("boîte pleine", { $0.gateway.refuse(Self.start, 409, "KERNEL_DEPOSIT_INBOX_FULL") }),
            ("Kernel en pause", { $0.gateway.refuse(Self.start, 423, "KERNEL_LOCKED") }),
            ("épingle effacée", { $0.pins.erase(for: KernelKeptVaultTests.account) }),
            ("fonction coupée", { $0.gateway.turnOff() }),
        ]
        for (what, obstacle) in obstacles {
            let phone = try await readyPhone()
            let photo = KernelIncoming.photo("plage.jpg")
            phone.gateway.cut(Self.part)
            await phone.add([photo])
            try obstacle(phone)

            try await phone.retry()

            XCTAssertEqual(phone.said.stops.count, 1, "\(what) : aucun message d'erreur")
            try await assertTheCodeKeeps([photo], on: phone, what)
        }
    }

    func test_aLostValidation_isFoundAlreadyKept_andNothingIsSentAgain() async throws {
        let phone = try await readyPhone()
        phone.gateway.cut(Self.commit, afterActing: true)
        await phone.add([.photo("plage.jpg")])
        XCTAssertEqual(phone.said.stops.count, 1)
        XCTAssertTrue(phone.said.stops.first?.contains(KernelKeepCopy.maybeKept) == true)
        phone.gateway.forgetTape()

        try await phone.retry()

        XCTAssertEqual(phone.gateway.depositCalls, ["POST /me/kernel/deposits"])
        XCTAssertEqual(phone.said.kept.count, 1)
        XCTAssertEqual(phone.gateway.items.map(\.state), ["DEPOSITED"])
    }

    func test_aLostValidation_finishedByTheCode_isFoundAlreadyKept_too() async throws {
        let phone = try await readyPhone()
        phone.gateway.cut(Self.commit, afterActing: true)
        let photo = KernelIncoming.photo("plage.jpg")
        await phone.add([photo])
        try phone.gateway.requireCode()
        try await phone.retry()
        phone.gateway.forgetTape()

        try await phone.answerWithTheCode()

        XCTAssertFalse(phone.gateway.tape.contains { $0.hasPrefix("PUT") })
        XCTAssertEqual(phone.gateway.items.map(\.state), ["DEPOSITED"])
        XCTAssertEqual(phone.said.kept.count, 1)
        let read = try await KernelPhone(phone.gateway).contents()
        XCTAssertEqual(read, ["plage.jpg": photo.data])
    }

    // MARK: - Aucun refus sans sortie

    func test_everyRefusal_opensTheCodePad_onWhatIsNotKept() async throws {
        let refusals: [(Int, String)] = [
            (400, "KERNEL_INVALID_INPUT"), (409, "KERNEL_DEPOSIT_KEY_MISMATCH"), (409, "KERNEL_DEPOSIT_NOT_READY"),
            (409, "KERNEL_DEPOSIT_INBOX_FULL"), (409, "KERNEL_DEPOSIT_IN_PROGRESS"), (410, "KERNEL_VAULT_DESTROYED"), (423, "KERNEL_LOCKED"),
            (429, "KERNEL_DEPOSIT_BUDGET_EXCEEDED"), (500, "INTERNAL_ERROR"), (503, "KERNEL_UNAVAILABLE"), (418, "UN_CODE_INCONNU"),
        ]
        for (status, code) in refusals {
            for call in [Self.start, Self.part, Self.commit] {
                let phone = try await readyPhone()
                let kept = KernelIncoming.photo("un.jpg"), refused = KernelIncoming.photo("deux.jpg")
                phone.gateway.refuse(call, status, code, after: 1)

                await phone.add([kept, refused])

                let what = "\(status) \(code) sur \(call)"
                XCTAssertEqual(phone.said.stops + phone.said.refusals, [], what)
                try await assertTheCodeKeeps([refused], on: phone, what)
            }
        }
    }

    /// #22821 — sans code comme avec lui, la permission d'un rendu se relit quand l'ajout part.
    func test_aPermissionWithdrawnWhenTheAddLeaves_sendsNothing_andSaysSo() async throws {
        let phone = try await readyPhone()
        var rendered = KernelIncoming.photo("oeuvre.jpg")
        rendered.permits = { .withdrawn }

        await phone.add([rendered, .photo("plage.jpg")])

        XCTAssertEqual(phone.gateway.depositCalls.filter { $0 == Self.start }.count, 1)
        XCTAssertEqual(phone.gateway.items.map(\.state), ["DEPOSITED"])
        let refusal = MediaSaveError.sourceUnavailable.errorDescription ?? ""
        XCTAssertEqual(phone.said.kept.map(\.message), [refusal + "\n" + KernelKeepCopy.kept(in: .image)], "un seul message pour le lot")
        XCTAssertEqual(phone.said.refusals, [])
        XCTAssertTrue(phone.asked.isEmpty)
    }

    func test_aPermissionTheNetworkHides_sendsNothing_andTheRetryKeepsTheRendering() async throws {
        let phone = try await readyPhone()
        let author = Author(.unread)
        var rendered = KernelIncoming.photo("oeuvre.jpg")
        rendered.permits = { author.answer }

        await phone.add([rendered])
        XCTAssertEqual(phone.gateway.depositCalls, [])
        XCTAssertEqual(phone.said.refusals, [])
        XCTAssertEqual(phone.said.stops.count, 1)
        XCTAssertTrue(phone.asked.isEmpty, "une panne de réseau ne mène pas au code")

        author.answer = .granted
        try await phone.retry()

        XCTAssertEqual(phone.gateway.items.map(\.state), ["DEPOSITED"])
    }

    /// La validation a pu partir, puis l'auteur a retiré sa permission : ce qui est resté en plan sur la passerelle se retire.
    func test_aRenderingMaybeKept_thenRefused_isWithdrawn() async throws {
        let phone = try await readyPhone()
        let author = Author(.granted)
        var rendered = KernelIncoming.photo("oeuvre.jpg")
        rendered.permits = { author.answer }
        phone.gateway.cut(Self.commit)
        await phone.add([rendered])
        XCTAssertEqual(phone.said.stops, [KernelKeepCopy.maybeKept])

        author.answer = .withdrawn
        try await phone.retry()

        XCTAssertEqual(phone.gateway.items.count, 0)
        XCTAssertEqual(phone.said.refusals, [MediaSaveError.sourceUnavailable.errorDescription ?? ""], "retiré, il n'est plus en doute")
    }

    /// Le retrait lui-même se perd : le doute reste, et se dit.
    func test_aRenderingMaybeKept_whoseWithdrawalIsLost_staysInDoubt() async throws {
        let phone = try await readyPhone()
        let author = Author(.granted)
        var rendered = KernelIncoming.photo("oeuvre.jpg")
        rendered.permits = { author.answer }
        phone.gateway.cut(Self.commit)
        await phone.add([rendered])
        phone.gateway.cut("DELETE /me/kernel/deposits/:id")

        author.answer = .withdrawn
        try await phone.retry()

        XCTAssertEqual(phone.said.refusals, [KernelKeepCopy.unconfirmed])
    }

    func test_aSpentBudget_atTheThirdOfFive_sendsTheLastThreeThroughTheCode() async throws {
        let phone = try await readyPhone()
        let photos = (1...5).map { KernelIncoming.photo("\($0).jpg") }
        phone.gateway.refuse(Self.start, 429, "KERNEL_DEPOSIT_BUDGET_EXCEEDED", after: 2)

        await phone.add(photos)

        XCTAssertEqual(phone.gateway.depositCalls.filter { $0 == Self.start }.count, 3)
        XCTAssertEqual(phone.gateway.items.map(\.state), ["DEPOSITED", "DEPOSITED"])
        try await assertTheCodeKeeps(Array(photos.suffix(3)), on: phone, "budget")
    }

    func test_aLostToken_isAskedAgainOnce_thenTheCodeFinishes() async throws {
        for (losses, needsTheCode) in [(1, false), (2, true)] {
            let phone = try await readyPhone()
            let photo = KernelIncoming.photo("plage.jpg")
            phone.gateway.refuse(Self.part, 403, "KERNEL_DEPOSIT_TOKEN_INVALID", times: losses)

            await phone.add([photo])

            XCTAssertEqual(phone.gateway.depositCalls.filter { $0 == Self.start }.count, 2)
            guard needsTheCode else {
                XCTAssertEqual(phone.asked.count, 0)
                XCTAssertEqual(phone.gateway.items.map(\.state), ["DEPOSITED"])
                continue
            }
            try await assertTheCodeKeeps([photo], on: phone, "second jeton perdu")
        }
    }

    func test_theCodeNowRequired_isRemembered_withoutReadingTheStatusAgain() async throws {
        let phone = try await readyPhone()
        let photo = KernelIncoming.photo("plage.jpg")
        phone.gateway.refuse(Self.start, 403, "KERNEL_DEPOSIT_CODE_REQUIRED")
        await phone.add([photo])
        XCTAssertEqual(phone.asked.count, 1)
        XCTAssertEqual(phone.pin?.setting?.requiresCode, true)
        phone.gateway.forgetTape()

        await phone.add([.photo("suivant.jpg")])

        XCTAssertEqual(phone.asked.count, 2)
        XCTAssertEqual(phone.gateway.tape, [])
    }

    func test_aFullKernel_saysSo_andDoesNotAskForTheCode() async throws {
        let phone = try await readyPhone()
        phone.gateway.refuse(Self.start, 409, "KERNEL_QUOTA_EXCEEDED")

        await phone.add([.photo("plage.jpg")])

        XCTAssertEqual(phone.asked.count, 0)
        XCTAssertEqual(phone.said.stops.count, 1)
        XCTAssertTrue(phone.said.stops.first?.contains(KernelVaultModel.message(for: KernelServiceError.quotaExceeded)) == true)
    }

    func test_aFullKernel_saysSo_withTheCodeToo() async throws {
        let phone = KernelPhone(KernelGatewayDouble())
        await phone.add([.photo("plage.jpg")])
        phone.gateway.refuse("POST /me/kernel/items", 409, "KERNEL_QUOTA_EXCEEDED")

        try await phone.answerWithTheCode()

        XCTAssertTrue(phone.said.stops.first?.contains(KernelVaultModel.message(for: KernelServiceError.quotaExceeded)) == true)
    }

    // MARK: - La sortie, l'arrière-plan

    func test_theAccountLeaves_theAddStops_withoutAWord() async throws {
        let phone = try await readyPhone()
        phone.gateway.during(Self.part) { DispatchQueue.main.sync { MainActor.assumeIsolated { phone.around.account = "compte-b" } } }

        await phone.add([.photo("plage.jpg")])

        XCTAssertFalse(phone.gateway.depositCalls.contains { $0.hasSuffix("/commit") || $0.hasPrefix("DELETE") }, "rien ne part sous l'autre compte")
        XCTAssertEqual(phone.said.stops + phone.said.refusals + phone.said.kept.map(\.message), [])
        XCTAssertEqual(phone.asked.count, 0)
    }

    func test_signingOut_erasesTheUnfinishedAdd() async throws {
        let phone = try await readyPhone()
        phone.gateway.during(Self.part) {
            DispatchQueue.main.async { MainActor.assumeIsolated { _ = phone.keeper.stopDeposits() } }
        }

        let isTaken = await phone.keeper.takes(KernelKeepBatch(items: [.photo("plage.jpg")], owner: KernelKeptVaultTests.account))
        let runs = phone.keeper.depositRuns.values.compactMap(\.task)
        for run in runs { await run.value }

        XCTAssertTrue(isTaken)
        XCTAssertEqual(phone.gateway.items.count, 0)
        XCTAssertEqual(phone.said.stops, [])
    }

    func test_thePhoneLocks_theAddStops_andResumes() async throws {
        let phone = try await readyPhone()
        phone.gateway.during(Self.start) { DispatchQueue.main.sync { MainActor.assumeIsolated { phone.around.isUnlocked = false } } }
        await phone.add([.photo("plage.jpg")])
        XCTAssertFalse(phone.gateway.depositCalls.contains { $0.hasPrefix("PUT") }, "les octets d'un téléphone verrouillé ne se lisent pas")
        XCTAssertEqual(phone.said.stops.count, 1)

        phone.around.isUnlocked = true
        try await phone.retry()

        XCTAssertEqual(phone.gateway.items.map(\.state), ["DEPOSITED"])
    }

    func test_anAddFinishedAway_isSaidOnReturn_andHoldsNoLease() async throws {
        let phone = try await readyPhone()
        let ended = phone.tasks.ended.count
        phone.around.isAway = true
        let isTaken = await phone.keeper.takes(KernelKeepBatch(items: [.photo("plage.jpg")], owner: KernelKeptVaultTests.account))
        XCTAssertTrue(isTaken)
        for _ in 0..<400 where phone.tasks.ended.count == ended { try await Task.sleep(for: .milliseconds(5)) }
        XCTAssertEqual(phone.gateway.items.map(\.state), ["DEPOSITED"])
        XCTAssertEqual(phone.said.kept.count, 0)

        for _ in 0..<400 where phone.said.kept.isEmpty {
            phone.center.post(name: UIApplication.didBecomeActiveNotification, object: nil)
            try await Task.sleep(for: .milliseconds(5))
        }

        XCTAssertEqual(phone.said.kept.count, 1)
    }
}
